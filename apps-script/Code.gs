/**
 * 中職生態系｜賽季引擎 v1 — 資料管線（Google Apps Script，綁定在存放逐場資料的 Google Sheet 上）
 *
 * 使用順序：setup() → debugOne(1) 確認解析正確 → startBackfill() → 回填完成後 reconcile() → installDailyTrigger()
 *
 * 驗證狀態（2026-11-14）：欄位對應已用真實回應核對（由 tools/import-live.js 共用）。
 *   但官網會擋 Apps Script 的請求（看板頁回 HTTP 404），所以這支腳本目前無法連線，
 *   資料改由 tools/browser-export.js 從瀏覽器匯出。官網若開放，這裡的抓取可直接恢復。
 *   團隊成績頁（對帳）的表格解析只對過一份打者樣本，投手頁尚未驗證。
 *
 * 使用守則（規格書）：只用於計算、不原樣轉貼官方表格、頁面標註來源、球季中每日一次。
 */

const CONFIG = {
  YEAR: 2026,
  KIND: 'A',                 // 例行賽
  BASE: 'https://www.cpbl.com.tw',
  FIRST_SNO: 1,
  LAST_SNO: 360,
  BATCH: 20,                 // 回填每批場數
  PAUSE_MS: 3000,            // 請求間隔
  DAILY_MAX: 12,             // 每日更新最多嘗試幾個尚未取得的場次
  // 團隊成績頁的隊代碼：請對照官網網址核對後再跑 reconcile()
  CLUBS: { '中信兄弟': 'ACN', '統一7-ELEVEn獅': 'ADD', '樂天桃猿': 'AJL', '富邦悍將': 'AEO', '味全龍': 'AAA', '台鋼雄鷹': 'AKP' },
};

const SHEETS = {
  games: ['sno', 'date', 'home', 'away', 'homeScore', 'awayScore', 'park', 'fetchedAt'],
  batting: ['sno', 'team', 'pid', 'name', 'order', 'AB', 'H', '2B', '3B', 'HR', 'BB', 'IBB', 'HBP', 'SO', 'SH', 'SF'],
  pitching: ['sno', 'team', 'pid', 'name', 'seq', 'BF', 'H', 'HR', 'BB', 'IBB', 'HBP', 'SO', 'OUTS'],
  log: ['time', 'level', 'message'],
};

/* ====================== 網站轉接（與官網有關的假設都在這裡） ====================== */

// 成績看板頁本身只是空殼：資料由頁面程式帶著驗證碼 POST 到 /box/getlive 取得（JSON）。
// 欄位名稱已用 2026-11-14 匯出的真實回應（場次 1–20）核對，並與存下的看板頁表格逐格比對。
// 每個欄位可列多個候選名稱，依序取第一個存在的；全都不存在就丟錯並列出實際欄位。
// 注意官方命名：打者的 HitCnt 是「打數」、HittingCnt 才是「安打」；Total 開頭的是球季累計，不是單場。
const FIELD = {
  detail: {
    status: ['GameStatus'],                       // 3 = 比賽結束
    date: ['GameDate', 'PreExeDate', 'GameDateTimeS'],
    home: ['HomeTeamName'], away: ['VisitingTeamName'],
    homeScore: ['HomeTotalScore', 'HomeScore'], awayScore: ['VisitingTotalScore', 'VisitingScore'],
    park: ['FieldAbbe', 'FieldName', 'Field'],
  },
  batting: {
    side: ['VisitingHomeType'], pid: ['HitterAcnt'], name: ['HitterName'], role: ['RoleType'],
    AB: ['HitCnt'], H: ['HittingCnt'], '2B': ['TwoBaseHitCnt'], '3B': ['ThreeBaseHitCnt'], HR: ['HomeRunCnt'],
    BB: ['BasesONBallsCnt'], IBB: ['IntentionalBasesONBallsCnt'], HBP: ['HitBYPitchCnt'], SO: ['StrikeOutCnt'],
    SH: ['SacrificeHitCnt'], SF: ['SacrificeFlyCnt'],
  },
  pitching: {
    side: ['VisitingHomeType'], pid: ['PitcherAcnt'], name: ['PitcherName'], role: ['RoleType'],
    IPwhole: ['InningPitchedCnt'], IPthirds: ['InningPitchedDiv3Cnt'], BF: ['PlateAppearances'],
    H: ['HittingCnt'], HR: ['HomeRunCnt'], BB: ['BasesONBallsCnt'], IBB: ['IntentionalBasesONBallsCnt'],
    HBP: ['HitBYPitchCnt'], SO: ['StrikeOutCnt'],
  },
  lineup: { side: ['VisitingHomeType'], pid: ['Acnt'], order: ['Lineup'] }, // FirstSnoJson：出賽球員與棒次（投手為 0）
};
const GAME_FINAL = 3;
const ROLE_STARTER = '先發';

function boxUrl_(sno) {
  return CONFIG.BASE + '/box/index?gameSno=' + sno + '&year=' + CONFIG.YEAR + '&kindCode=' + CONFIG.KIND;
}
// 先 GET 看板頁取驗證碼與 cookie，再 POST /box/getlive（表單欄位同頁面上的 MainForm）
function fetchLive_(sno) {
  const page = UrlFetchApp.fetch(boxUrl_(sno), { muteHttpExceptions: true });
  if (page.getResponseCode() !== 200) throw new Error('場次 ' + sno + '：看板頁 HTTP ' + page.getResponseCode());
  const token = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(page.getContentText('UTF-8'));
  if (!token) throw new Error('場次 ' + sno + '：看板頁找不到驗證碼');
  const res = UrlFetchApp.fetch(CONFIG.BASE + '/box/getlive', {
    method: 'post', muteHttpExceptions: true,
    headers: { Cookie: cookieOf_(page), 'X-Requested-With': 'XMLHttpRequest', Referer: boxUrl_(sno) },
    payload: { __RequestVerificationToken: token[1], GameSno: String(sno), KindCode: CONFIG.KIND, Year: String(CONFIG.YEAR), PrevOrNext: '', PresentStatus: '' },
  });
  if (res.getResponseCode() !== 200) throw new Error('場次 ' + sno + '：getlive HTTP ' + res.getResponseCode());
  const live = JSON.parse(res.getContentText('UTF-8'));
  if (!live.Success) throw new Error('場次 ' + sno + '：getlive 回報失敗');
  return live;
}
function cookieOf_(res) {
  return [].concat(res.getAllHeaders()['Set-Cookie'] || []).map(function (c) { return c.split(';')[0]; }).join('; ');
}

// 依候選名稱取值；required 且全都不存在時丟錯並列出實際欄位
function pick_(row, kind, f, required) {
  const names = FIELD[kind][f];
  for (let i = 0; i < names.length; i++) if (row[names[i]] !== undefined && row[names[i]] !== null) return row[names[i]];
  if (required) throw new Error(kind + ' 找不到欄位 ' + f + '（試過 ' + names.join('、') + '）；實際欄位：' + Object.keys(row).join(','));
  return null;
}
function parseJson_(s) { return s ? JSON.parse(s) || [] : []; }

/**
 * getlive 回應 → { status, game, batting[], pitching[] }
 * VisitingHomeType：1 客隊、2 主隊。四壞欄已含故四（由樣本驗證：對方投手面對打席 = 打數＋四壞＋死球＋犧打＋犧飛）。
 */
function mapLive_(live, sno) {
  const detail = JSON.parse(live.CurtGameDetailJson || 'null');
  if (!detail) return { status: 'noGame' };
  if (Number(pick_(detail, 'detail', 'status', true)) !== GAME_FINAL) return { status: 'notFinal' };
  const d = function (f) { return pick_(detail, 'detail', f, true); };
  const dm = /(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/.exec(String(d('date')));
  if (!dm) throw new Error('場次 ' + sno + '：看不懂的日期 ' + d('date'));
  const team = { 1: String(d('away')).trim(), 2: String(d('home')).trim() };
  const sideOf = function (row, kind) {
    const s = Number(pick_(row, kind, 'side', true));
    if (s !== 1 && s !== 2) throw new Error('場次 ' + sno + '：VisitingHomeType 應為 1 或 2，實際 ' + s);
    return s;
  };
  const n = function (row, kind, f) { return toInt_(pick_(row, kind, f, f !== 'IBB')); };

  // 棒次來自 FirstSnoJson；只有先發球員才給棒次，替補一律 0
  const slot = {};
  parseJson_(live.FirstSnoJson).forEach(function (r) {
    const o = Number(pick_(r, 'lineup', 'order', false)) || 0;
    if (o >= 1 && o <= 9) slot[sideOf(r, 'lineup') + '|' + pick_(r, 'lineup', 'pid', true)] = o;
  });
  const batting = parseJson_(live.BattingJson).map(function (r) {
    const s = sideOf(r, 'batting'), pid = String(pick_(r, 'batting', 'pid', true));
    const starter = String(pick_(r, 'batting', 'role', true)).trim() === ROLE_STARTER;
    const row = [sno, team[s], pid, String(pick_(r, 'batting', 'name', true)).trim(), starter ? slot[s + '|' + pid] || 0 : 0];
    SHEETS.batting.slice(5).forEach(function (f) { row.push(n(r, 'batting', f)); });
    return row;
  });
  // 投手出場序：回應中的排列順序就是出場順序（官方的 Seq 欄是固定值，不能用）
  const seq = { 1: 0, 2: 0 };
  const pitching = parseJson_(live.PitchingJson).map(function (r) {
    const s = sideOf(r, 'pitching'), name = String(pick_(r, 'pitching', 'name', true)).trim();
    const thirds = n(r, 'pitching', 'IPthirds');
    if (thirds > 2) throw new Error('場次 ' + sno + ' ' + name + '：InningPitchedDiv3Cnt 應為 0–2，實際 ' + thirds);
    seq[s]++;
    if ((seq[s] === 1) !== (String(pick_(r, 'pitching', 'role', true)).trim() === ROLE_STARTER)) throw new Error('場次 ' + sno + ' ' + name + '：先發投手應排在該隊第一位');
    return [sno, team[s], String(pick_(r, 'pitching', 'pid', true)), name, seq[s],
      n(r, 'pitching', 'BF'), n(r, 'pitching', 'H'), n(r, 'pitching', 'HR'), n(r, 'pitching', 'BB'),
      n(r, 'pitching', 'IBB'), n(r, 'pitching', 'HBP'), n(r, 'pitching', 'SO'), n(r, 'pitching', 'IPwhole') * 3 + thirds];
  });
  const out = {
    status: 'ok',
    game: [sno, dm[1] + '-' + ('0' + dm[2]).slice(-2) + '-' + ('0' + dm[3]).slice(-2), team[2], team[1],
      toInt_(d('homeScore')), toInt_(d('awayScore')), String(pick_(detail, 'detail', 'park', false) || team[2]).trim(), new Date()],
    batting: batting, pitching: pitching,
  };
  validateBox_(out, sno);
  return out;
}

/* ====================== 通用解析 ====================== */

function toInt_(v) {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(String(v).replace(/[（()）]/g, '').trim());
  if (!isFinite(n) || n < 0 || n !== Math.floor(n)) throw new Error('不是非負整數：' + v);
  return n;
}
// 投球局數 5.2、"5 2/3"、0.1 → 出局數（小數位是三分之幾局）
function toOuts_(v) {
  const t = String(v === null || v === undefined ? 0 : v).trim();
  let m = /^(\d+)\s+(\d)\/3$/.exec(t);
  if (!m) m = /^(\d+)(?:\.(\d))?$/.exec(t);
  if (!m || Number(m[2] || 0) > 2) throw new Error('看不懂的投球局數：' + v);
  return Number(m[1]) * 3 + Number(m[2] || 0);
}
// 單場自我檢查：欄位對錯了會在這裡被抓到
function validateBox_(box, sno) {
  const teams = [box.game[2], box.game[3]]; // 主、客
  const col = function (name, f) { return SHEETS[name].indexOf(f); };
  const sum = function (rows, i) { return rows.reduce(function (s, r) { return s + r[i]; }, 0); };
  if (teams[0] === teams[1]) throw new Error('場次 ' + sno + '：主客隊同名');
  teams.forEach(function (t, i) {
    const b = box.batting.filter(function (r) { return r[1] === t; });
    const p = box.pitching.filter(function (r) { return r[1] === teams[1 - i]; });
    if (b.length < 9 || !p.length) throw new Error('場次 ' + sno + ' ' + t + '：打者 ' + b.length + ' 人、對方投手 ' + p.length + ' 人');
    const starters = {};
    b.forEach(function (r) { if (r[4] >= 1 && r[4] <= 9) starters[r[4]] = true; });
    if (Object.keys(starters).length !== 9) throw new Error('場次 ' + sno + ' ' + t + '：先發棒次不足 9 個（' + Object.keys(starters).join(',') + '）');
    b.forEach(function (r) {
      if (r[col('batting', 'H')] > r[col('batting', 'AB')]) throw new Error('場次 ' + sno + ' ' + r[3] + '：安打多於打數（AB/H 欄位可能對反）');
      if (r[col('batting', '2B')] + r[col('batting', '3B')] + r[col('batting', 'HR')] > r[col('batting', 'H')]) throw new Error('場次 ' + sno + ' ' + r[3] + '：長打多於安打');
    });
    ['H', 'HR', 'SO'].forEach(function (f) {
      const x = sum(b, col('batting', f)), y = sum(p, col('pitching', f));
      if (x !== y) throw new Error('場次 ' + sno + '：' + t + ' 打者 ' + f + ' ' + x + ' ≠ 對方投手 ' + f + ' ' + y);
    });
    const pa = ['AB', 'BB', 'HBP', 'SH', 'SF'].reduce(function (s, f) { return s + sum(b, col('batting', f)); }, 0);
    const bf = sum(p, col('pitching', 'BF'));
    if (Math.abs(pa - bf) > 1) throw new Error('場次 ' + sno + '：' + t + ' 打席 ' + pa + ' ≠ 對方投手面對打席 ' + bf); // 容許 1 個妨礙打擊
  });
  if (!box.pitching.every(function (r) { return r[4] >= 1; })) throw new Error('場次 ' + sno + '：投手出場序應從 1 開始');
}

/* ====================== 試算表 ====================== */

function sheet_(name) { return SpreadsheetApp.getActive().getSheetByName(name); }
function log_(level, msg) { sheet_('log').appendRow([new Date(), level, msg]); }

function setup() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(SHEETS).forEach(function (name) {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) sh.appendRow(SHEETS[name]);
    sh.setFrozenRows(1);
  });
}
function fetchedSnos_() {
  const sh = sheet_('games');
  const n = sh.getLastRow() - 1;
  const set = {};
  if (n > 0) sh.getRange(2, 1, n, 1).getValues().forEach(function (r) { set[r[0]] = true; });
  return set;
}
function appendRows_(name, rows) {
  if (!rows.length) return;
  const sh = sheet_(name);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
}
function fetchBox_(sno) { return mapLive_(fetchLive_(sno), sno); }
// 抓一批場次並寫入；回傳 {ok, skipped}。任何解析錯誤都會中止這一批（不寫入半套資料）。
function fetchAndStore_(snos) {
  const got = { games: [], batting: [], pitching: [] }, skipped = [];
  snos.forEach(function (sno, i) {
    if (i) Utilities.sleep(CONFIG.PAUSE_MS);
    const box = fetchBox_(sno);
    if (box.status !== 'ok') { skipped.push(sno); return; }
    got.games.push(box.game);
    got.batting = got.batting.concat(box.batting);
    got.pitching = got.pitching.concat(box.pitching);
  });
  appendRows_('games', got.games); appendRows_('batting', got.batting); appendRows_('pitching', got.pitching);
  return { ok: got.games.length, skipped: skipped };
}
function halted_() { return PropertiesService.getScriptProperties().getProperty('HALT') === '1'; }
function halt_(reason) {
  PropertiesService.getScriptProperties().setProperty('HALT', '1');
  log_('ERROR', reason);
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[賽季引擎] 資料更新已停止', reason + '\n\n修正後執行 resume() 才會恢復更新。');
}
function resume() { PropertiesService.getScriptProperties().deleteProperty('HALT'); }

/* ====================== 進入點 ====================== */

// 先跑這個：只抓一場、不寫入，把實際欄位與對應結果印在執行紀錄。
function debugOne(sno) {
  sno = sno || CONFIG.FIRST_SNO;
  const live = fetchLive_(sno);
  Logger.log('回應欄位：%s', Object.keys(live).join(','));
  Logger.log('CurtGameDetail：%s', String(live.CurtGameDetailJson).slice(0, 1500));
  [['Batting', live.BattingJson], ['Pitching', live.PitchingJson], ['FirstSno', live.FirstSnoJson]].forEach(function (x) {
    const rows = parseJson_(x[1]);
    Logger.log('%s：%s 列；第 1 列 = %s', x[0], rows.length, JSON.stringify(rows[0]));
  });
  const box = mapLive_(live, sno);
  Logger.log('對應結果：%s', JSON.stringify(box, null, 1).slice(0, 4000));
}

function startBackfill() {
  setup();
  stopBackfill();
  ScriptApp.newTrigger('backfillBatch').timeBased().everyMinutes(5).create();
  backfillBatch();
}
function stopBackfill() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'backfillBatch') ScriptApp.deleteTrigger(t); });
}
// 回填：每次一批 20 場，由每 5 分鐘的觸發器接續，全部取得後自動停止。
function backfillBatch() {
  if (halted_()) return;
  const have = fetchedSnos_(), todo = [];
  const props = PropertiesService.getScriptProperties();
  let cursor = Number(props.getProperty('CURSOR') || CONFIG.FIRST_SNO);
  for (; cursor <= CONFIG.LAST_SNO && todo.length < CONFIG.BATCH; cursor++) if (!have[cursor]) todo.push(cursor);
  try {
    const r = fetchAndStore_(todo);
    props.setProperty('CURSOR', String(cursor));
    log_('INFO', '回填 ' + r.ok + ' 場；略過（尚無資料）：' + r.skipped.join(','));
  } catch (e) { stopBackfill(); halt_('回填中止：' + e.message); return; }
  if (cursor > CONFIG.LAST_SNO) { stopBackfill(); props.deleteProperty('CURSOR'); log_('INFO', '回填完成'); }
}

function installDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'dailyUpdate') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailyUpdate').timeBased().everyDays(1).atHour(2).create();
}
// 球季中每日一次：嘗試尚未取得的場次（含延賽補賽），抓完對帳。
function dailyUpdate() {
  if (halted_()) return;
  const have = fetchedSnos_(), todo = [];
  for (let s = CONFIG.FIRST_SNO; s <= CONFIG.LAST_SNO && todo.length < CONFIG.DAILY_MAX; s++) if (!have[s]) todo.push(s);
  if (!todo.length) return;
  try {
    const r = fetchAndStore_(todo);
    log_('INFO', '每日更新 ' + r.ok + ' 場');
    if (r.ok) reconcile();
  } catch (e) { halt_('每日更新中止：' + e.message); }
}

/* ====================== 對帳（警報器） ====================== */

// 逐場累加的個人總數 vs 團隊成績頁，逐欄完全一致才算過；不一致就停止更新並寄信。
function reconcile() {
  const diffs = [];
  Object.keys(CONFIG.CLUBS).forEach(function (team, i) {
    if (i) Utilities.sleep(CONFIG.PAUSE_MS);
    compare_(team, 'batting', fetchTeamBatting_(CONFIG.CLUBS[team]), diffs);
    Utilities.sleep(CONFIG.PAUSE_MS);
    compare_(team, 'pitching', fetchTeamPitching_(CONFIG.CLUBS[team]), diffs);
  });
  if (diffs.length) halt_('對帳失敗 ' + diffs.length + ' 筆，前 20 筆：\n' + diffs.slice(0, 20).join('\n'));
  else log_('INFO', '對帳通過');
  return diffs;
}
function compare_(team, kind, official, diffs) {
  const fields = Object.keys(TEAM_HEADER[kind]);
  const head = SHEETS[kind], sh = sheet_(kind), n = sh.getLastRow() - 1, sum = {};
  if (n > 0) sh.getRange(2, 1, n, head.length).getValues().forEach(function (r) {
    if (r[1] !== team) return;
    const acc = sum[r[2]] || (sum[r[2]] = {});
    fields.forEach(function (f) { acc[f] = (acc[f] || 0) + Number(r[head.indexOf(f)]); });
  });
  official.forEach(function (o) {
    const acc = sum[o.pid];
    if (!acc) { diffs.push(team + ' ' + o.name + '：逐場資料沒有這位球員'); return; }
    fields.forEach(function (f) { if (acc[f] !== o[f]) diffs.push(team + ' ' + o.name + ' ' + f + '：逐場累加 ' + acc[f] + ' ≠ 官方 ' + o[f]); });
    delete sum[o.pid];
  });
  Object.keys(sum).forEach(function (pid) { diffs.push(team + ' ' + pid + '：團隊成績頁沒有這位球員'); });
}
// 團隊成績頁仍以 HTML 表格解析（尚未取得樣本頁驗證）：以表頭文字對欄位。
const TEAM_HEADER = {
  batting: { AB: ['打數'], H: ['安打'], '2B': ['二安'], '3B': ['三安'], HR: ['全壘打'], BB: ['四壞球', '四壞'], HBP: ['死球'], SO: ['被三振'], SH: ['犧短', '犧打'], SF: ['犧飛'] },
  pitching: { BF: ['面對打席'], H: ['安打', '被安打'], HR: ['全壘打', '被全壘打'], BB: ['四壞'], HBP: ['死球'], SO: ['奪三振'], OUTS: ['投球局數'] },
};
function stripTags_(s) { return s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); }
function teamTable_(html, kind) {
  const want = TEAM_HEADER[kind], found = [];
  (html.match(/<table[\s\S]*?<\/table>/gi) || []).forEach(function (t) {
    const rows = (t.match(/<tr[\s\S]*?<\/tr>/gi) || []).map(function (tr) { return tr.match(/<t[hd][\s\S]*?<\/t[hd]>/gi) || []; });
    if (rows.length < 2) return;
    const head = rows[0].map(function (c) { return stripTags_(c).replace(/\s/g, ''); }), col = {};
    Object.keys(want).forEach(function (f) { want[f].some(function (n) { const i = head.indexOf(n); if (i >= 0) col[f] = i; return i >= 0; }); });
    if (Object.keys(col).length === Object.keys(want).length) found.push({ col: col, rows: rows.slice(1) });
  });
  if (found.length !== 1) throw new Error('團隊成績頁：預期 1 張 ' + kind + ' 表，實際 ' + found.length);
  const out = [];
  found[0].rows.forEach(function (cells) {
    const m = /acnt=([0-9A-Za-z]+)/i.exec(cells[0] || '');
    if (!m) return; // 合計列
    const o = { pid: m[1], name: stripTags_(cells[0]) };
    Object.keys(found[0].col).forEach(function (f) {
      const text = stripTags_(cells[found[0].col[f]]);
      o[f] = f === 'OUTS' ? toOuts_(text) : toInt_(text);
    });
    out.push(o);
  });
  return out;
}
function fetchTeamBatting_(clubNo) {
  const res = UrlFetchApp.fetch(CONFIG.BASE + '/team/teamscore?ClubNo=' + clubNo, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('團隊成績（打者）HTTP ' + res.getResponseCode());
  return teamTable_(res.getContentText('UTF-8'), 'batting');
}
// 投手：先 GET 取驗證碼與 cookie，再 POST（Position=02）
function fetchTeamPitching_(clubNo) {
  const page = UrlFetchApp.fetch(CONFIG.BASE + '/team/teamscore?ClubNo=' + clubNo, { muteHttpExceptions: true });
  const token = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(page.getContentText('UTF-8'));
  if (!token) throw new Error('團隊成績頁找不到驗證碼');
  const cookie = cookieOf_(page);
  const res = UrlFetchApp.fetch(CONFIG.BASE + '/team/teamscoreaction', {
    method: 'post', muteHttpExceptions: true, headers: { Cookie: cookie },
    payload: { __RequestVerificationToken: token[1], ClubNo: clubNo, Position: '02', Year: String(CONFIG.YEAR), KindCode: CONFIG.KIND },
  });
  if (res.getResponseCode() !== 200) throw new Error('團隊成績（投手）HTTP ' + res.getResponseCode());
  return teamTable_(res.getContentText('UTF-8'), 'pitching');
}
