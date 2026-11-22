'use strict';
// 資料管線測試：把 apps-script/Code.gs 原檔載進沙盒，用 samples/ 裡存下的真實看板頁驗證欄位對應。
// 存下的頁面是瀏覽器畫完之後的表格；這裡把它還原成 /box/getlive 的 JSON 形狀再餵給 mapLive_。
// 注意：打者欄位名稱取自頁面程式碼（已確認）；投手與比賽資訊用的是 FIELD 的第一個候選名稱（未確認）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const ctx = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8'), ctx);
const run = (code) => vm.runInContext(code, ctx);

const dir = path.join(ROOT, 'samples');
const samples = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.html?$/i.test(f)).map((f) => path.join(dir, f))
  .filter((f) => /saved from url=\(\d+\)\S*\/box\/index\?gameSno=/.test(fs.readFileSync(f, 'utf8').slice(0, 500))) : []; // 只取成績看板頁

const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const int = (s) => Number(s.replace(/[（）()]/g, '')) || 0;

// 存下的看板頁 → { sno, meta, live（getlive 形狀）, dom（直接從表格讀出的數字，當對照答案） }
function fromSavedPage(file) {
  const html = fs.readFileSync(file, 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  // 同一天有多場時，頁面上方的賽事列表會列出別場比賽；比賽資訊一律從記分板區塊讀
  const board = html.slice(html.indexOf('class="item ScoreBoard"'));
  const one = (re, src) => { const m = re.exec(src || board); assert.ok(m, '樣本頁找不到 ' + re); return text(m[1]); };
  const sno = Number(one(/class="game_no">場次:(\d+)/));
  const meta = {
    date: one(/class="date">([^<]+)</, html), park: one(/class="place">([^<]+)</),
    away: one(/class="team away"><div class="team_name">([\s\S]*?)<\/div>/), home: one(/class="team home"><div class="team_name">([\s\S]*?)<\/div>/),
    awayScore: int(one(/class="team away">[\s\S]*?class="score">([^<]+)</)), homeScore: int(one(/class="team home">[\s\S]*?class="score">([^<]+)</)),
  };
  const tables = (html.match(/<table[\s\S]*?<\/table>/g) || []).map((t) => (t.match(/<tr[\s\S]*?<\/tr>/g) || []).map((tr) => tr.match(/<t[hd][\s\S]*?<\/t[hd]>/g) || []));
  const withHead = (h) => tables.filter((t) => t.length && t[0].some((c) => text(c) === h));
  const bat = withHead('被三振'), pit = withHead('面對打席');
  assert.equal(bat.length, 2); assert.equal(pit.length, 2);
  const rowsOf = (t) => {
    const head = t[0].map(text);
    return t.slice(1).filter((r) => /Acnt=/.test(r[0])).map((r) => {
      const o = { pid: /Acnt=(\w+)/.exec(r[0])[1], name: text(/class="name">\s*<a[^>]*>([\s\S]*?)<\/a>/.exec(r[0])[1]).replace(/\s*\(.*\)$/, '') /* 去掉 (W,1-0) 之類的勝敗註記 */, order: int(text((/class="order">([\s\S]*?)<\/span>/.exec(r[0]) || [0, ''])[1])) };
      head.forEach((h, i) => { if (i) o[h] = text(r[i]); });
      return o;
    });
  };
  const live = { Success: true, BattingJson: [], PitchingJson: [], FirstSnoJson: [] };
  const dom = { batting: [], pitching: [] };
  [1, 2].forEach((side) => { // 頁面順序：客隊在前
    const team = side === 1 ? meta.away : meta.home;
    rowsOf(bat[side - 1]).forEach((r) => {
      const v = { AB: int(r['打數']), H: int(r['安打']), '2B': int(r['二安']), '3B': int(r['三安']), HR: int(r['全壘打']), BB: int(r['四壞']), IBB: int(r['（故四）']), HBP: int(r['死球']), SO: int(r['被三振']), SH: int(r['犧打']), SF: int(r['犧飛']) };
      dom.batting.push([sno, team, r.pid, r.name, r.order, v.AB, v.H, v['2B'], v['3B'], v.HR, v.BB, v.IBB, v.HBP, v.SO, v.SH, v.SF]);
      live.BattingJson.push({ VisitingHomeType: String(side), HitterAcnt: r.pid, HitterName: r.name, RoleType: r.order ? '先發' : '非先發', HitCnt: v.AB, HittingCnt: v.H, TwoBaseHitCnt: v['2B'], ThreeBaseHitCnt: v['3B'], HomeRunCnt: v.HR, BasesONBallsCnt: v.BB, IntentionalBasesONBallsCnt: v.IBB, HitBYPitchCnt: v.HBP, StrikeOutCnt: v.SO, SacrificeHitCnt: v.SH, SacrificeFlyCnt: v.SF });
      if (r.order) live.FirstSnoJson.push({ VisitingHomeType: side, Acnt: r.pid, Lineup: r.order });
    });
    rowsOf(pit[side - 1]).forEach((r) => {
      const ip = /^(\d+)(?: (\d)\/3)?$/.exec(r['投球局數']);
      const v = { BF: int(r['面對打席']), H: int(r['安打']), HR: int(r['全壘打']), BB: int(r['四壞']), IBB: int(r['（故四）']), HBP: int(r['死球']), SO: int(r['奪三振']), OUTS: Number(ip[1]) * 3 + Number(ip[2] || 0) };
      dom.pitching.push([sno, team, r.pid, r.name, r.order, v.BF, v.H, v.HR, v.BB, v.IBB, v.HBP, v.SO, v.OUTS]);
      live.PitchingJson.push({ VisitingHomeType: String(side), RoleType: r.order === 1 ? '先發' : '中繼', PitcherAcnt: r.pid, PitcherName: r.name, TotalInningPitched: 99, InningPitchedCnt: Number(ip[1]), InningPitchedDiv3Cnt: Number(ip[2] || 0), PlateAppearances: v.BF, HittingCnt: v.H, HomeRunCnt: v.HR, BasesONBallsCnt: v.BB, IntentionalBasesONBallsCnt: v.IBB, HitBYPitchCnt: v.HBP, StrikeOutCnt: v.SO });
    });
  });
  const detail = { GameStatus: 3, GameDate: meta.date.replace(/\//g, '-') + 'T00:00:00', HomeTeamName: meta.home, VisitingTeamName: meta.away, HomeTotalScore: meta.homeScore, VisitingTotalScore: meta.awayScore, FieldAbbe: meta.park };
  const pack = () => ({ Success: true, CurtGameDetailJson: JSON.stringify(detail), BattingJson: JSON.stringify(live.BattingJson), PitchingJson: JSON.stringify(live.PitchingJson), FirstSnoJson: JSON.stringify(live.FirstSnoJson) });
  return { sno, meta, detail, rows: live, dom, pack };
}
const mapLive = (payload, sno) => { ctx.__p = payload; ctx.__s = sno; return run('mapLive_(__p, __s)'); };

test('Code.gs 語法正確，能在沙盒載入', () => {
  assert.equal(run('typeof mapLive_ + typeof backfillBatch + typeof reconcile'), 'functionfunctionfunction');
});

test('投球局數換算出局數', () => {
  assert.equal(run('toOuts_(5.2)'), 17);
  assert.equal(run('toOuts_("0 2/3")'), 2);
  assert.equal(run('toOuts_(9)'), 27);
  assert.equal(run('toOuts_("0.1")'), 1);
  assert.throws(() => run('toOuts_("5.3")'));
  assert.equal(run('toInt_("（1）")'), 1);
  assert.throws(() => run('toInt_("abc")'));
});

for (const file of samples) {
  const s = fromSavedPage(file);
  test(`樣本 場次 ${s.sno}：對應結果與頁面表格逐格一致，且通過單場自我檢查`, () => {
    const box = mapLive(s.pack(), s.sno);
    assert.equal(box.status, 'ok');
    assert.deepEqual(Array.from(box.game.slice(0, 7)), [s.sno, s.meta.date.replace(/\//g, '-'), s.meta.home, s.meta.away, s.meta.homeScore, s.meta.awayScore, s.meta.park]);
    assert.deepEqual(JSON.parse(JSON.stringify(box.batting)), s.dom.batting);
    assert.deepEqual(JSON.parse(JSON.stringify(box.pitching)), s.dom.pitching);
    for (const side of [s.meta.home, s.meta.away]) {
      const orders = box.batting.filter((r) => r[1] === side && r[4]).map((r) => r[4]).sort();
      assert.deepEqual(Array.from(new Set(orders)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    }
  });

  test(`樣本 場次 ${s.sno}：四壞欄已含故四（打席數對得上對方投手面對打席）`, () => {
    for (const [bat, pit] of [[s.meta.away, s.meta.home], [s.meta.home, s.meta.away]]) {
      const b = s.dom.batting.filter((r) => r[1] === bat), p = s.dom.pitching.filter((r) => r[1] === pit);
      const pa = b.reduce((t, r) => t + r[5] + r[10] + r[12] + r[14] + r[15], 0); // AB+BB+HBP+SH+SF
      assert.equal(pa, p.reduce((t, r) => t + r[5], 0));
    }
  });

  test(`樣本 場次 ${s.sno}：欄位名稱對不到或對錯時丟錯，不會靜默寫入`, () => {
    const renamed = s.pack();
    renamed.PitchingJson = JSON.stringify(s.rows.PitchingJson.map((r) => { const o = Object.assign({}, r, { Mystery: r.PlateAppearances }); delete o.PlateAppearances; return o; }));
    assert.throws(() => mapLive(renamed, s.sno), /找不到欄位 BF[\s\S]*Mystery/);

    const swapped = s.pack(); // 打數與安打對反（官方命名 HitCnt=打數、HittingCnt=安打，很容易弄反）
    swapped.BattingJson = JSON.stringify(s.rows.BattingJson.map((r) => Object.assign({}, r, { HittingCnt: r.HitCnt, HitCnt: r.HittingCnt })));
    assert.throws(() => mapLive(swapped, s.sno));

    const wrongHits = s.pack(); // 投手被安打對到別的欄位
    wrongHits.PitchingJson = JSON.stringify(s.rows.PitchingJson.map((r) => Object.assign({}, r, { HittingCnt: r.StrikeOutCnt })));
    assert.throws(() => mapLive(wrongHits, s.sno), /≠ 對方投手/);
  });

  test(`樣本 場次 ${s.sno}：尚未結束的比賽不寫入`, () => {
    const p = s.pack();
    p.CurtGameDetailJson = JSON.stringify(Object.assign({}, s.detail, { GameStatus: 2 }));
    assert.equal(mapLive(p, s.sno).status, 'notFinal');
  });
}

// 最強的一道檢查：官網真實回應（data/raw）經 mapLive_ 對應後，要和同一場存下的頁面表格逐格相同
const rawDir = path.join(ROOT, 'data/raw');
const realGames = new Map();
if (fs.existsSync(rawDir)) for (const f of fs.readdirSync(rawDir, { recursive: true }).map(String).filter((x) => x.endsWith('.json'))) {
  const raw = JSON.parse(fs.readFileSync(path.join(rawDir, f), 'utf8'));
  if (raw.year === 2026) for (const g of raw.games) realGames.set(g.sno, g.live); // 樣本頁都是 2026 年的場次
}
for (const file of samples) {
  const s = fromSavedPage(file);
  test(`真實回應 場次 ${s.sno}：對應結果與官網頁面表格逐格相同`, { skip: realGames.has(s.sno) ? false : 'data/raw 沒有這一場' }, () => {
    const box = JSON.parse(JSON.stringify(mapLive(realGames.get(s.sno), s.sno)));
    assert.deepEqual(box.game.slice(0, 7), [s.sno, s.meta.date.replace(/\//g, '-'), s.meta.home, s.meta.away, s.meta.homeScore, s.meta.awayScore, s.meta.park]);
    const byKey = (rows) => rows.slice().sort((a, b) => (a[1] + a[2] < b[1] + b[2] ? -1 : 1));
    assert.deepEqual(byKey(box.batting), byKey(s.dom.batting));
    assert.deepEqual(byKey(box.pitching), byKey(s.dom.pitching));
  });
}

test('匯入工具：原始匯出檔 → 三張表，欄位順序與引擎讀的一致；有一場對不上就整批不寫', { skip: samples.length ? false : '沒有樣本' }, () => {
  const { buildTables, toCsv } = require('../tools/import-live.js');
  const B = require('../engine/backtest.js');
  const pages = samples.map(fromSavedPage);
  const raw = { games: pages.map((s) => ({ sno: s.sno, live: s.pack() })) };
  const t = buildTables([{ name: 'a.json', content: raw }]);
  assert.equal(t.errors.length, 0);
  assert.equal(t.games.length, pages.length);
  const data = B.normalize({ games: B.parseCsv(toCsv(t.head.games, t.games)), batting: B.parseCsv(toCsv(t.head.batting, t.batting)), pitching: B.parseCsv(toCsv(t.head.pitching, t.pitching)) });
  const g = data.games[0];
  assert.ok(g.played && g.hs + g.as > 0);
  const lineup = B.announcedLineup(data, g, g.home);
  assert.ok(lineup.lineup.every((pid) => pid !== null) && lineup.starter !== null);
  assert.equal(B.runBacktest(data, { nSims: 50 }).n, pages.length);

  const broken = pages[0].pack();
  broken.PitchingJson = '[]';
  const bad = buildTables([{ name: 'b.json', content: { games: [{ sno: pages[0].sno, live: broken }] } }]);
  assert.equal(bad.errors.length, 1);
  assert.ok(bad.errors[0].keys.batting.includes('HitterAcnt'));
});

test('samples/ 至少有一份存下的看板頁', { skip: samples.length ? false : 'samples/ 沒有 HTML，略過樣本測試' }, () => {
  assert.ok(samples.length > 0);
});
