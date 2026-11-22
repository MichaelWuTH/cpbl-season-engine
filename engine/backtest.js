/*
 * 中職生態系｜賽季引擎 v1 — 逐場重建、回測與季後賽曲線
 * 核心規則：預測第 n 場時，只讀「比賽日早於第 n 場比賽日」的資料（防偷看未來）。
 * 瀏覽器掛在 globalThis.CPBLBacktest；Node 用 require。
 */
(function (root, factory) {
  const E = typeof module === 'object' && module.exports ? require('./engine.js') : root.CPBLEngine;
  const api = factory(E);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CPBLBacktest = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (E) {
  'use strict';

  const BAT_FIELDS = ['AB', 'H', '2B', '3B', 'HR', 'BB', 'IBB', 'HBP', 'SO', 'SH', 'SF'];
  const PIT_FIELDS = ['BF', 'H', 'HR', 'BB', 'IBB', 'HBP', 'SO', 'OUTS'];

  const DEFAULTS = {
    k: 100,              // 小樣本拉回強度（聯盟平均打席數），由回測挑 Brier 最低者
    nSims: 2000,         // 每場預測的模擬次數
    seed: 20260328,
    hfa: 'none',         // 主場優勢：'none' 不加（2026-11-14 決定：2026 回測顯示加了反而變差）；'park' 依球場區分
    hfaPriorLeague: 40,  // 聯盟主場殘差往 0 拉回的場數
    hfaPriorPark: 30,    // 各球場殘差往聯盟拉回的場數
    starterBFPrior: 3,   // 先發預期面對打席數往聯盟平均拉回的場數
    defaultStarterBF: 24,
    leaguePrior: 500,    // 聯盟平均的墊底打席數（只在開季頭幾天有影響）
    prev: null,          // 前一季的球員累計（seasonSummary 的回傳值）；null = 每位球員都從聯盟平均開始
    prevWeight: 0.5,     // 前一季每個打席折算成幾個本季打席
    bbIncludesIbb: true, // 官網「四壞」欄是否已含故四（對帳時確認）
  };

  /* ---------- 資料讀入 ---------- */
  function parseCsv(text) {
    const rows = [];
    let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    if (!rows.length) return [];
    const head = rows[0].map((h) => h.trim());
    return rows.slice(1).map((r) => {
      const o = {};
      head.forEach((h, i) => { o[h] = r[i] === undefined ? '' : r[i].trim(); });
      return o;
    });
  }
  // 壓縮表格 {cols, rows} → 物件陣列
  function fromTable(t) {
    return t.rows.map((r) => { const o = {}; t.cols.forEach((c, i) => { o[c] = r[i]; }); return o; });
  }

  const isBlank = (v) => v === '' || v === null || v === undefined;
  function isoDate(v) {
    const s = String(v).trim().replace(/\//g, '-');
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (!m) throw new Error('看不懂的日期：' + v);
    return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  }

  // raw = { games, batting, pitching }（物件陣列）。回傳排序、索引過的資料。
  function normalize(raw) {
    const games = raw.games.map((g) => {
      const played = !isBlank(g.homeScore) && !isBlank(g.awayScore);
      return {
        sno: Number(g.sno), date: isoDate(g.date), home: String(g.home), away: String(g.away),
        hs: played ? Number(g.homeScore) : null, as: played ? Number(g.awayScore) : null,
        park: isBlank(g.park) ? String(g.home) : String(g.park), played,
      };
    });
    // 延賽補賽沿用原場次號，一律依實際比賽日期排序
    games.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.sno - b.sno));
    const seen = new Set();
    for (const g of games) { if (seen.has(g.sno)) throw new Error('場次重複：' + g.sno); seen.add(g.sno); }
    const group = (rows, fields) => {
      const m = new Map();
      for (const r of rows) {
        const o = { sno: Number(r.sno), team: String(r.team), pid: String(r.pid), name: r.name };
        if ('order' in r) o.order = Number(r.order) || 0;
        if ('seq' in r) o.seq = Number(r.seq) || 0;
        for (const f of fields) o[f] = Number(r[f]) || 0;
        const key = o.sno + '|' + o.team;
        if (!m.has(key)) m.set(key, []);
        m.get(key).push(o);
      }
      return m;
    };
    const teams = Array.from(new Set(games.flatMap((g) => [g.home, g.away]))).sort();
    return { games, teams, bat: group(raw.batting, BAT_FIELDS), pit: group(raw.pitching, PIT_FIELDS) };
  }
  const batRows = (data, sno, team) => data.bat.get(sno + '|' + team) || [];
  const pitRows = (data, sno, team) => data.pit.get(sno + '|' + team) || [];

  // 開賽前就公布的資訊：先發九人（各棒次第一位出現者）與先發投手。只取身分，不取當場成績。
  function announcedLineup(data, g, team) {
    const lineup = new Array(9).fill(null);
    for (const r of batRows(data, g.sno, team)) {
      if (r.order >= 1 && r.order <= 9 && lineup[r.order - 1] === null) lineup[r.order - 1] = r.pid;
    }
    let starter = null, best = Infinity;
    for (const r of pitRows(data, g.sno, team)) if (r.seq < best) { best = r.seq; starter = r.pid; }
    return { lineup, starter };
  }

  /* ---------- 狀態（截至某日以前的累計） ---------- */
  function createState() {
    return {
      bat: new Map(),   // pid → 七事件計數
      pit: new Map(),   // pid → {K, BB, H, HR, BF, gs, bfStart}
      lgBat: [0, 0, 0, 0, 0, 0, 0],
      lgStart: { gs: 0, bf: 0 },
      team: new Map(),  // team → {w, l, t, games:[{lineup, starter}], relief: Map(pid → BF)}
      home: { g: 0, hw: 0 }, // 主場場數與主場勝場（和局算 0.5）
      nGames: 0, lastDate: null,
      prev: null,       // 前一季累計：{bat, pit, league}
    };
  }
  function teamOf(state, t) {
    let x = state.team.get(t);
    if (!x) { x = { w: 0, l: 0, t: 0, games: [], relief: new Map() }; state.team.set(t, x); }
    return x;
  }
  function addGame(state, data, g, opts) {
    if (!g.played) return;
    for (const side of [g.home, g.away]) {
      const tm = teamOf(state, side);
      for (const r of batRows(data, g.sno, side)) {
        const c = E.batterCounts(r, opts);
        let acc = state.bat.get(r.pid);
        if (!acc) { acc = [0, 0, 0, 0, 0, 0, 0]; state.bat.set(r.pid, acc); }
        for (let i = 0; i < 7; i++) { acc[i] += c[i]; state.lgBat[i] += c[i]; }
      }
      const ann = announcedLineup(data, g, side);
      for (const r of pitRows(data, g.sno, side)) {
        let p = state.pit.get(r.pid);
        if (!p) { p = { K: 0, BB: 0, H: 0, HR: 0, BF: 0, gs: 0, bfStart: 0 }; state.pit.set(r.pid, p); }
        const bb = r.BB + r.HBP + (opts.bbIncludesIbb === false ? r.IBB : 0);
        p.K += r.SO; p.BB += bb; p.H += r.H; p.HR += r.HR; p.BF += r.BF;
        if (r.pid === ann.starter) {
          p.gs++; p.bfStart += r.BF; state.lgStart.gs++; state.lgStart.bf += r.BF;
        } else tm.relief.set(r.pid, (tm.relief.get(r.pid) || 0) + r.BF);
      }
      tm.games.push(ann);
    }
    const h = teamOf(state, g.home), a = teamOf(state, g.away);
    if (g.hs > g.as) { h.w++; a.l++; } else if (g.hs < g.as) { h.l++; a.w++; } else { h.t++; a.t++; }
    state.home.g++; state.home.hw += outcome(g);
    state.nGames++; state.lastDate = g.date;
  }
  const outcome = (g) => (g.hs > g.as ? 1 : g.hs < g.as ? 0 : 0.5);

  // 截至 asOfDate「之前」的狀態：只讀 date < asOfDate 的場次。
  function buildState(data, asOfDate, options) {
    const opts = Object.assign({}, DEFAULTS, options);
    const state = createState();
    state.prev = opts.prev || null;
    for (const g of data.games) if (g.date < asOfDate) addGame(state, data, g, opts);
    return state;
  }

  // 一整季打完後的球員累計，給下一季當起始能力值。只能拿「已經結束的球季」來用。
  function seasonSummary(data, options) {
    const st = buildState(data, '9999-12-31', Object.assign({}, options, { prev: null }));
    return { bat: st.bat, pit: st.pit, league: E.leagueFromCounts(st.lgBat), lastDate: st.lastDate, games: st.nGames };
  }

  /* ---------- 由狀態組出引擎輸入 ---------- */
  function context(state, opts) {
    // 開季頭幾天聯盟樣本太小：聯盟計數先墊上 leaguePrior 個預設打席再算平均
    const lgPrior = state.prev ? state.prev.league : E.DEFAULT_LEAGUE; // 有前一季就用前一季的聯盟平均墊底
    const blended = state.lgBat.map((x, i) => x + opts.leaguePrior * lgPrior[i]);
    const league = E.leagueFromCounts(blended);
    return { league, xbh: E.xbhShare(blended), k: opts.k, opts,
      kBat: opts.kBat === undefined ? opts.k : opts.kBat, kPit: opts.kPit === undefined ? opts.k : opts.kPit, // 打者、投手可分開設拉回強度
      lgStarterBF: state.lgStart.gs > 0 ? state.lgStart.bf / state.lgStart.gs : opts.defaultStarterBF };
  }
  function batAbility(state, pid, cx) {
    if (pid === null) return cx.league.slice();
    const cur = state.bat.get(pid), old = state.prev && state.prev.bat.get(pid), w = cx.opts.prevWeight;
    const c = old ? old.map((x, i) => w * x + (cur ? cur[i] : 0)) : cur;
    return E.makeAbility(c, cx.league, cx.kBat).p;
  }
  // 本季累計加上折算後的前一季累計
  function pitMerged(state, pid, cx) {
    if (pid === null) return null;
    const cur = state.pit.get(pid), old = state.prev && state.prev.pit.get(pid), w = cx.opts.prevWeight;
    if (!old) return cur || null;
    const out = {};
    for (const f of ['K', 'BB', 'H', 'HR', 'BF', 'gs', 'bfStart']) out[f] = w * old[f] + (cur ? cur[f] : 0);
    return out;
  }
  function pitCounts(p, cx) {
    return E.pitcherCounts({ BB: p.BB, HBP: 0, IBB: 0, H: p.H, HR: p.HR, SO: p.K, BF: p.BF }, cx.xbh);
  }
  function pitAbility(state, pid, cx) {
    const p = pitMerged(state, pid, cx);
    return E.makeAbility(p ? pitCounts(p, cx) : null, cx.league, cx.kPit).p;
  }
  function starterBF(state, pid, cx) {
    const p = pitMerged(state, pid, cx);
    const m = cx.opts.starterBFPrior;
    return ((p ? p.bfStart : 0) + m * cx.lgStarterBF) / ((p ? p.gs : 0) + m);
  }
  // 牛棚：該隊後援投手各自拉回後，依過去後援面對打席數加權
  function bullpenAbility(state, team, exclude, cx) {
    const tm = state.team.get(team);
    const acc = [0, 0, 0, 0, 0, 0, 0];
    let w = 0;
    if (tm) for (const [pid, bf] of tm.relief) {
      if (pid === exclude || !(bf > 0)) continue;
      const p = pitAbility(state, pid, cx);
      for (let i = 0; i < 7; i++) acc[i] += p[i] * bf;
      w += bf;
    }
    return w > 0 ? acc.map((x) => x / w) : cx.league.slice();
  }
  function buildTeam(state, team, lineup, starter, cx) {
    // ablate（診斷用）：把某個元件換成聯盟平均，看少了它預測會差多少
    const ab = cx.opts.ablate || {};
    const lg = () => cx.league.slice();
    return {
      lineup: lineup.map((pid) => (ab.lineup === 'league' ? lg() : batAbility(state, pid, cx))),
      starter: ab.starter === 'league' ? lg() : ab.starter === 'bullpen' ? bullpenAbility(state, team, null, cx) : pitAbility(state, starter, cx),
      starterBF: starterBF(state, starter, cx),
      bullpen: ab.bullpen === 'league' ? lg() : bullpenAbility(state, team, starter, cx),
    };
  }

  // 未來場次的名單假設：打線取近 10 場最常先發的 9 人（依平均棒次排），先發投手按已發生的輪值循環。
  function projection(state, team) {
    const tm = state.team.get(team);
    if (!tm || !tm.games.length) return { lineup: new Array(9).fill(null), rotation: [null] };
    const recent = tm.games.slice(-10), tally = new Map();
    recent.forEach((g, gi) => g.lineup.forEach((pid, o) => {
      if (pid === null) return;
      const x = tally.get(pid) || { pid, n: 0, ord: 0, last: 0 };
      x.n++; x.ord += o; x.last = gi; tally.set(pid, x);
    }));
    const top = Array.from(tally.values()).sort((a, b) => b.n - a.n || b.last - a.last).slice(0, 9);
    top.sort((a, b) => a.ord / a.n - b.ord / b.n);
    const lineup = top.map((x) => x.pid);
    while (lineup.length < 9) lineup.push(null);
    const last = new Map();
    tm.games.slice(-6).forEach((g, i) => { if (g.starter !== null) last.set(g.starter, i); });
    const rotation = Array.from(last.entries()).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    return { lineup, rotation: rotation.length ? rotation : [null] };
  }

  /* ---------- 主場優勢（依球場區分） ---------- */
  // 以「實際結果 − 引擎中立場地預測」的殘差估計，避免把主隊本身的強弱再算一次。
  function createHfa() { return { league: { n: 0, s: 0 }, park: new Map() }; }
  function hfaShift(hfa, park, opts) {
    if (opts.hfa === 'none') return 0;
    const lg = hfa.league.s / (hfa.league.n + opts.hfaPriorLeague);
    const p = hfa.park.get(park) || { n: 0, s: 0 };
    const resid = (p.s + opts.hfaPriorPark * lg) / (p.n + opts.hfaPriorPark);
    return E.logit(0.5 + E.clamp(resid, -0.15, 0.15));
  }
  function hfaUpdate(hfa, park, resid) {
    hfa.league.n++; hfa.league.s += resid;
    let p = hfa.park.get(park);
    if (!p) { p = { n: 0, s: 0 }; hfa.park.set(park, p); }
    p.n++; p.s += resid;
  }

  /* ---------- 兩條基準線 ---------- */
  // A：主場固定勝率（已發生場次的主場勝率）
  function baselineA(state) { return state.home.g > 0 ? state.home.hw / state.home.g : 0.5; }
  // B：只看目前戰績（兩隊當下勝率以 log5 合成）
  function baselineB(state, home, away) {
    const pct = (t) => { const x = state.team.get(t); return x && x.w + x.l > 0 ? x.w / (x.w + x.l) : 0.5; };
    return E.log5(pct(home), pct(away));
  }
  // 逐場 Brier 分數：p = 開打前預測的主隊勝率；o = 主隊勝 1、敗 0、和局 0.5
  function brier(rows, key) {
    if (!rows.length) return NaN;
    let s = 0;
    for (const r of rows) { const d = r[key] - r.o; s += d * d; }
    return s / rows.length;
  }

  /* ---------- 單場預測 ---------- */
  function predictGame(state, hfa, data, g, opts, playoffCfg) {
    const cx = context(state, opts);
    const H = announcedLineup(data, g, g.home), A = announcedLineup(data, g, g.away);
    const m = E.prepareMatchup(
      buildTeam(state, g.home, H.lineup, H.starter, cx),
      buildTeam(state, g.away, A.lineup, A.starter, cx),
      cx.league, playoffCfg);
    const neutral = E.winProb(m, opts.nSims, E.makeRng(E.mixSeed(opts.seed, g.sno)));
    const adj = E.applyHomeAdvantage(neutral, hfaShift(hfa, g.park, opts));
    return {
      sno: g.sno, date: g.date, home: g.home, away: g.away,
      pNeutral: E.homeExpectation(neutral), p: E.homeExpectation(adj), pTie: neutral.pT,
      pA: baselineA(state), pB: baselineB(state, g.home, g.away),
      o: g.played ? outcome(g) : null, hs: g.hs, as: g.as,
    };
  }

  /* ---------- 逐日前進 ---------- */
  // 依比賽日前進。每個比賽日先送出 {type:'date'}（此時狀態只含更早的場次），
  // 再送出當日各場的預測，最後才把當日場次寫進狀態。
  function* walk(data, options, playoffCfg) {
    const opts = Object.assign({}, DEFAULTS, options);
    const state = createState(), hfa = createHfa();
    state.prev = opts.prev || null;
    const played = data.games.filter((g) => g.played);
    let i = 0;
    while (i < played.length) {
      const date = played[i].date;
      let j = i;
      while (j < played.length && played[j].date === date) j++;
      yield { type: 'date', date, state, hfa, opts, done: i, total: played.length };
      const today = played.slice(i, j);
      const preds = today.map((g) => predictGame(state, hfa, data, g, opts, playoffCfg));
      for (const p of preds) yield { type: 'pred', pred: p };
      today.forEach((g, n) => { addGame(state, data, g, opts); hfaUpdate(hfa, g.park, preds[n].o - preds[n].pNeutral); });
      i = j;
    }
    yield { type: 'end', date: null, state, hfa, opts, done: played.length, total: played.length };
  }

  function summarize(rows) {
    const bs = { engine: brier(rows, 'p'), A: brier(rows, 'pA'), B: brier(rows, 'pB') };
    return { n: rows.length, bs, pass: bs.engine < bs.A && bs.engine < bs.B, rows };
  }
  function runBacktest(data, options, playoffCfg) {
    const rows = [];
    for (const ev of walk(data, options, playoffCfg)) if (ev.type === 'pred') rows.push(ev.pred);
    return summarize(rows);
  }
  // 由回測取使 Brier 分數最低的 k
  function tuneK(data, grid, options, playoffCfg) {
    const trials = grid.map((k) => {
      const r = runBacktest(data, Object.assign({}, options, { k }), playoffCfg);
      return { k, bs: r.bs.engine };
    });
    const best = trials.reduce((a, b) => (b.bs < a.bs ? b : a));
    return { best: best.k, trials };
  }

  /* ---------- 剩餘賽季 → 季後賽機率 ---------- */
  function seasonOutlook(ev, data, playoffCfg, o) {
    const { state, hfa, opts } = ev;
    const asOf = ev.date; // null = 全部打完
    const cx = context(state, opts);
    const played = [], remaining = [];
    const proj = new Map(data.teams.map((t) => [t, projection(state, t)]));
    const turn = new Map(data.teams.map((t) => [t, 0]));
    const cache = new Map();
    const teamFor = (t) => {
      const p = proj.get(t), n = turn.get(t);
      turn.set(t, n + 1);
      const starter = p.rotation[n % p.rotation.length];
      const key = t + '|' + starter;
      if (!cache.has(key)) cache.set(key, buildTeam(state, t, p.lineup, starter, cx));
      return cache.get(key);
    };
    for (const g of data.games) {
      if (g.played && asOf !== null && g.date < asOf) { played.push(g); continue; }
      if (g.played && asOf === null) { played.push(g); continue; }
      const m = E.prepareMatchup(teamFor(g.home), teamFor(g.away), cx.league, playoffCfg);
      const wp = E.winProb(m, o.nGameSims, E.makeRng(E.mixSeed(opts.seed + 7, g.sno)), o.poolSize);
      const adj = E.applyHomeAdvantage(wp, hfaShift(hfa, g.park, opts));
      remaining.push({ sno: g.sno, home: g.home, away: g.away, pH: adj.pH, pT: adj.pT, pool: wp.pool });
    }
    const sim = E.simulateSeason({
      teams: data.teams, played, remaining, cfg: playoffCfg, nSims: o.nSeasonSims,
      rand: E.makeRng(E.mixSeed(opts.seed + 13, played.length)),
    });
    const record = data.teams.map((t) => { const x = state.team.get(t) || { w: 0, l: 0, t: 0 }; return { w: x.w, l: x.l, t: x.t }; });
    return { date: asOf, played: played.length, remaining: remaining.length, teams: sim.teams, record };
  }

  // 一次走完：同時產出逐場回測與季後賽機率曲線。回傳產生器，方便瀏覽器分段執行、顯示進度。
  function* analyzeSteps(data, playoffCfg, options) {
    const o = Object.assign({ everyDays: 7, nGameSims: 800, poolSize: 32, nSeasonSims: 10000 }, options);
    const rows = [], points = [];
    let next = null;
    for (const ev of walk(data, options, playoffCfg)) {
      if (ev.type === 'pred') { rows.push(ev.pred); continue; }
      const due = ev.type === 'end' || next === null || ev.date >= next;
      if (due) {
        points.push(seasonOutlook(ev, data, playoffCfg, o));
        if (ev.date !== null) next = addDays(ev.date, o.everyDays);
      }
      yield { done: ev.done, total: ev.total, date: ev.date };
    }
    return { backtest: summarize(rows), curve: { teams: data.teams, points } };
  }
  function analyze(data, playoffCfg, options) {
    const it = analyzeSteps(data, playoffCfg, options);
    for (;;) { const s = it.next(); if (s.done) return s.value; }
  }
  function addDays(iso, n) {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  /* ---------- 對帳：逐場累加的季末個人總數 vs 團隊成績頁 ---------- */
  // rows：逐場列（含 pid 與各欄位）；totals：團隊成績頁的個人總數列。回傳不一致清單，空陣列即通過。
  function reconcile(rows, totals, fields) {
    const sum = new Map();
    for (const r of rows) {
      const key = String(r.pid);
      if (!sum.has(key)) sum.set(key, Object.fromEntries(fields.map((f) => [f, 0])));
      const acc = sum.get(key);
      for (const f of fields) acc[f] += Number(r[f]) || 0;
    }
    const diffs = [], seen = new Set();
    for (const t of totals) {
      const key = String(t.pid);
      seen.add(key);
      const acc = sum.get(key);
      if (!acc) { diffs.push({ pid: key, name: t.name, field: '*', boxSum: null, official: 'present', note: '逐場資料沒有這位球員' }); continue; }
      for (const f of fields) {
        const want = Number(t[f]) || 0;
        if (acc[f] !== want) diffs.push({ pid: key, name: t.name, field: f, boxSum: acc[f], official: want });
      }
    }
    for (const key of sum.keys()) {
      if (!seen.has(key)) diffs.push({ pid: key, field: '*', boxSum: 'present', official: null, note: '團隊成績頁沒有這位球員' });
    }
    return diffs;
  }

  return {
    DEFAULTS, BAT_FIELDS, PIT_FIELDS,
    parseCsv, fromTable, normalize, announcedLineup,
    createState, addGame, buildState, seasonSummary, projection,
    createHfa, hfaShift, hfaUpdate,
    baselineA, baselineB, brier,
    predictGame, walk, runBacktest, tuneK, summarize,
    seasonOutlook, analyzeSteps, analyze, reconcile,
  };
});
