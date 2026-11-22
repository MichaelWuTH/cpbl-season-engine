/*
 * 中職生態系｜賽季引擎 v1 — 引擎核心
 * 唯一輸入：球員能力表（每打席事件機率）＋ 一場比賽的名單與用人設定。
 * 輸出：單場勝率；跑上萬次即剩餘賽季的排名分布。
 * 瀏覽器（<script>，掛在 globalThis.CPBLEngine）與 Node（require）共用同一份檔案。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CPBLEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 事件順序固定：三振、保送（含死球）、一安、二安、三安、全壘打、其他出局
  const EVENTS = ['K', 'BB', '1B', '2B', '3B', 'HR', 'OUT'];
  const E_K = 0, E_BB = 1, E_1B = 2, E_2B = 3, E_3B = 4, E_HR = 5, E_OUT = 6;

  // 還沒有任何資料時（開季第一天）才會用到的聯盟平均。屬假設值，一有資料就被實際聯盟平均取代。
  const DEFAULT_LEAGUE = [0.19, 0.09, 0.165, 0.04, 0.005, 0.015, 0.495];

  // 跑壘與守備在 v1 以聯盟平均處理：以下為固定常數（假設值，逐場看板沒有可估計它們的欄位）。
  const DEFAULT_RUNNING = {
    s2h: 0.60,   // 一安時二壘跑者回本壘
    s13: 0.27,   // 一安時一壘跑者上三壘
    d1h: 0.42,   // 二安時一壘跑者回本壘
    dp: 0.20,    // 一壘有人、未滿兩出局的「其他出局」變成雙殺
    sf: 0.45,    // 三壘有人、出局後未滿三出局，跑者回本壘
    adv23: 0.25, // 二壘跑者靠出局推進到三壘
  };

  /* ---------- 亂數 ---------- */
  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function mixSeed(seed, n) {
    let h = (seed ^ Math.imul(n | 0, 0x9E3779B1)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }

  /* ---------- 球員能力表 ---------- */
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : Number(v) || 0);

  // 打者逐場列 → 七種事件計數。犧打是戰術，不算進打席機率；犧飛算其他出局。
  function batterCounts(r, opts) {
    const ibbInBB = !opts || opts.bbIncludesIbb !== false;
    const bb = num(r.BB) + num(r.HBP) + (ibbInBB ? 0 : num(r.IBB));
    const h = num(r.H), d = num(r['2B']), t = num(r['3B']), hr = num(r.HR), so = num(r.SO);
    const out = num(r.AB) - h - so + num(r.SF);
    return [so, bb, h - d - t - hr, d, t, hr, Math.max(0, out)];
  }

  // 投手逐場列 → 計數。官網沒有被二安、三安的拆分，用聯盟平均比例補（xbh = {d, t}，佔非全壘打安打的比例）。
  function pitcherCounts(r, xbh, opts) {
    const ibbInBB = !opts || opts.bbIncludesIbb !== false;
    const bb = num(r.BB) + num(r.HBP) + (ibbInBB ? 0 : num(r.IBB));
    const h = num(r.H), hr = num(r.HR), so = num(r.SO), bf = num(r.BF);
    const nonHr = Math.max(0, h - hr);
    const d = nonHr * xbh.d, t = nonHr * xbh.t;
    return [so, bb, nonHr - d - t, d, t, hr, Math.max(0, bf - h - bb - so)];
  }

  function sum7(c) { return c[0] + c[1] + c[2] + c[3] + c[4] + c[5] + c[6]; }

  function leagueFromCounts(c) {
    const n = c ? sum7(c) : 0;
    if (!(n > 0)) return DEFAULT_LEAGUE.slice();
    return c.map((x) => x / n);
  }

  function xbhShare(leagueCounts) {
    const nonHr = leagueCounts ? leagueCounts[E_1B] + leagueCounts[E_2B] + leagueCounts[E_3B] : 0;
    if (!(nonHr > 0)) {
      const s = DEFAULT_LEAGUE[E_1B] + DEFAULT_LEAGUE[E_2B] + DEFAULT_LEAGUE[E_3B];
      return { d: DEFAULT_LEAGUE[E_2B] / s, t: DEFAULT_LEAGUE[E_3B] / s };
    }
    return { d: leagueCounts[E_2B] / nonHr, t: leagueCounts[E_3B] / nonHr };
  }

  // 小樣本拉回：先加上 k 個「聯盟平均打席」再換算機率。prev 為預留的前一季欄位（v1 留空）。
  function makeAbility(counts, league, k) {
    const n = counts ? sum7(counts) : 0;
    const total = n + k;
    if (!(total > 0)) return { p: league.slice(), n: 0, prev: null };
    const p = new Array(7);
    for (let i = 0; i < 7; i++) p[i] = ((counts ? counts[i] : 0) + k * league[i]) / total;
    return { p, n, prev: null };
  }

  /* ---------- 單一打席：打者 × 投手，以聯盟平均為基準合成（多事件 log5） ---------- */
  function combine(bat, pit, league) {
    const q = new Array(7);
    let s = 0;
    for (let i = 0; i < 7; i++) {
      q[i] = league[i] > 0 ? (bat[i] * pit[i]) / league[i] : 0;
      s += q[i];
    }
    if (!(s > 0)) return league.slice();
    for (let i = 0; i < 7; i++) q[i] /= s;
    return q;
  }
  function cumulative(q) {
    const c = new Float64Array(7);
    let s = 0;
    for (let i = 0; i < 7; i++) { s += q[i]; c[i] = s; }
    c[6] = 1;
    return c;
  }

  /* ---------- 單場 ---------- */
  // team = { lineup: [p×9], starter: p, bullpen: p, starterBF: 先發預期面對打席數 }
  function prepareMatchup(home, away, league, opts) {
    const o = opts || {};
    const side = (bat, pit) => ({
      S: bat.lineup.map((b) => cumulative(combine(b, pit.starter, league))),
      B: bat.lineup.map((b) => cumulative(combine(b, pit.bullpen, league))),
      limit: pit.starterBF,
    });
    if (home.lineup.length !== 9 || away.lineup.length !== 9) throw new Error('打線必須剛好 9 人');
    return {
      h: side(home, away),
      a: side(away, home),
      R: Object.assign({}, DEFAULT_RUNNING, o.running),
      regInn: o.regulationInnings || 9,
      maxInn: o.maxInnings || 12,
    };
  }

  // 一個半局。need < 0：一般半局；need >= 0：主隊在九局以後的進攻，超前（runs > need）即再見結束。
  function half(side, st, rand, R, need, hook, isHome) {
    let outs = 0, runs = 0, b1 = 0, b2 = 0, b3 = 0;
    while (outs < 3) {
      const pen = st.bf >= side.limit;
      const cum = (pen ? side.B : side.S)[st.i];
      const r = rand();
      let e = 0;
      while (e < 6 && r >= cum[e]) e++;
      if (hook) hook(isHome, st.i, pen, e);
      st.i = st.i === 8 ? 0 : st.i + 1;
      st.bf++;
      switch (e) {
        case E_K: outs++; break;
        case E_BB:
          if (!b1) b1 = 1; else if (!b2) b2 = 1; else if (!b3) b3 = 1; else runs++;
          break;
        case E_1B:
          runs += b3; b3 = 0;
          if (b2) { b2 = 0; if (rand() < R.s2h) runs++; else b3 = 1; }
          if (b1) { if (!b3 && rand() < R.s13) b3 = 1; else b2 = 1; }
          b1 = 1;
          break;
        case E_2B:
          runs += b3 + b2; b3 = 0;
          if (b1) { if (rand() < R.d1h) runs++; else b3 = 1; }
          b1 = 0; b2 = 1;
          break;
        case E_3B: runs += b1 + b2 + b3; b1 = 0; b2 = 0; b3 = 1; break;
        case E_HR: runs += 1 + b1 + b2 + b3; b1 = 0; b2 = 0; b3 = 0; break;
        default:
          if (outs < 2 && b1 && rand() < R.dp) {
            outs += 2; b1 = 0;
            if (outs < 3) { runs += b3; b3 = b2; b2 = 0; }
          } else {
            outs++;
            if (outs < 3) {
              if (b3) { if (rand() < R.sf) { runs++; b3 = 0; } }
              else if (b2 && rand() < R.adv23) { b3 = 1; b2 = 0; }
            }
          }
      }
      if (need >= 0 && runs > need) { st.outs = outs; st.walkoff = true; return runs; }
    }
    st.outs = outs; st.walkoff = false;
    return runs;
  }

  // 回傳 [主隊得分, 客隊得分, 局數]。trace（選用）會收到每個半局 {inn, top, outs, walkoff}。
  function simGame(m, rand, hook, trace) {
    let hr = 0, ar = 0, inn = 0;
    const sa = { i: 0, bf: 0, outs: 0, walkoff: false };
    const sh = { i: 0, bf: 0, outs: 0, walkoff: false };
    for (;;) {
      inn++;
      ar += half(m.a, sa, rand, m.R, -1, hook, 0);
      if (trace) trace.push({ inn, top: true, outs: sa.outs, walkoff: false });
      if (inn >= m.regInn && hr > ar) break; // 主隊領先，不打下半局
      hr += half(m.h, sh, rand, m.R, inn >= m.regInn ? ar - hr : -1, hook, 1);
      if (trace) trace.push({ inn, top: false, outs: sh.outs, walkoff: sh.walkoff });
      if (inn >= m.regInn && hr !== ar) break;
      if (inn >= m.maxInn) break; // 例行賽打滿上限仍平手即和局
    }
    return [hr, ar, inn];
  }

  // 模擬 n 場，回傳主勝、客勝、和局機率。poolSize > 0 時另存各結果的比分樣本，供賽季模擬抽用。
  function winProb(m, n, rand, poolSize) {
    let h = 0, a = 0, t = 0, sh = 0, sa = 0;
    const pool = poolSize ? { H: [], A: [], T: [] } : null;
    for (let i = 0; i < n; i++) {
      const g = simGame(m, rand);
      sh += g[0]; sa += g[1];
      let cls;
      if (g[0] > g[1]) { h++; cls = 'H'; } else if (g[0] < g[1]) { a++; cls = 'A'; } else { t++; cls = 'T'; }
      if (pool && pool[cls].length < poolSize * 2) pool[cls].push(g[0], g[1]);
    }
    return { pH: h / n, pA: a / n, pT: t / n, meanH: sh / n, meanA: sa / n, pool, n };
  }

  /* ---------- 主場優勢：在「非和局」的條件勝率上做 logit 平移 ---------- */
  const logit = (p) => Math.log(p / (1 - p));
  const sigmoid = (x) => 1 / (1 + Math.exp(-x));
  const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

  function applyHomeAdvantage(wp, shift) {
    const dec = wp.pH + wp.pA;
    const w = dec > 0 ? wp.pH / dec : 0.5;
    const w2 = shift ? sigmoid(logit(clamp(w, 1e-4, 1 - 1e-4)) + shift) : w;
    return { pH: w2 * dec, pA: (1 - w2) * dec, pT: wp.pT };
  }
  // 預測用的主隊勝率：和局以 0.5 計，所以最佳預測是 P(主勝) + 0.5·P(和)。
  const homeExpectation = (wp) => wp.pH + 0.5 * wp.pT;

  /* ---------- 季後賽資格（讀設定檔） ---------- */
  function pctOf(r) { const d = r.w + r.l; return d > 0 ? r.w / d : 0; }
  function log5(a, b) {
    const d = a * (1 - b) + b * (1 - a);
    return d > 0 ? (a * (1 - b)) / d : 0.5;
  }
  const EPS = 1e-12;

  function validateConfig(cfg) {
    if (!cfg || !Array.isArray(cfg.halves) || !cfg.halves.length) throw new Error('設定檔缺 halves');
    const t = cfg.halfTie || {};
    if (t['2'] && t['2'] !== 'playoffGame') throw new Error('不支援的 halfTie.2：' + t['2']);
    if (t['3'] && t['3'] !== 'seedByRunsAllowedRateThenRunsScored') throw new Error('不支援的 halfTie.3：' + t['3']);
    if (cfg.directSeed && cfg.directSeed !== 'annualFirst') throw new Error('不支援的 directSeed：' + cfg.directSeed);
    return cfg;
  }
  function halfIndex(cfg, sno) {
    for (let i = 0; i < cfg.halves.length; i++) {
      if (sno >= cfg.halves[i].fromSno && sno <= cfg.halves[i].toSno) return i;
    }
    return -1;
  }

  // rows：該半季各隊 {i, w, l, rs, ra, g}；annual：全年各隊同格式（以隊索引取用）。
  function halfChampion(rows, annual, rand) {
    let best = -1;
    for (const r of rows) best = Math.max(best, pctOf(r));
    const tied = rows.filter((r) => Math.abs(pctOf(r) - best) < EPS);
    if (tied.length === 1) return tied[0].i;
    const playoff = (x, y) => (rand() < log5(clamp(pctOf(annual[x]), 0.05, 0.95), clamp(pctOf(annual[y]), 0.05, 0.95)) ? x : y);
    if (tied.length === 2) return playoff(tied[0].i, tied[1].i); // 加賽一場
    if (tied.length === 3) {
      // 失分率最低者為種子（同則比得分多）；另兩隊先加賽，勝者再戰種子
      const key = tied.map((r) => ({ r, rate: r.g > 0 ? r.ra / r.g : Infinity, tb: rand() }));
      key.sort((x, y) => x.rate - y.rate || y.r.rs - x.r.rs || x.tb - y.tb);
      return playoff(key[0].r.i, playoff(key[1].r.i, key[2].r.i));
    }
    return tied[Math.floor(rand() * tied.length)].i; // 四隊以上同勝率：規格未定，隨機
  }

  // halves：每半季的各隊列；回傳晉級結果（隊索引）。
  function decidePlayoffs(halves, cfg, rand) {
    const nT = halves[0].length;
    const annual = [];
    for (let i = 0; i < nT; i++) {
      const a = { i, w: 0, l: 0, t: 0, rs: 0, ra: 0, g: 0, tb: rand() };
      for (const h of halves) { const r = h[i]; a.w += r.w; a.l += r.l; a.t += r.t; a.rs += r.rs; a.ra += r.ra; a.g += r.g; }
      annual.push(a);
    }
    // 全年排名同勝率的規章尚未核對：暫以隨機決定（tb）
    const order = annual.slice().sort((x, y) => (Math.abs(pctOf(y) - pctOf(x)) < EPS ? x.tb - y.tb : pctOf(y) - pctOf(x)));
    const champs = halves.map((h) => halfChampion(h, annual, rand));
    const distinct = Array.from(new Set(champs));
    if (distinct.length === 1) {
      // 同隊包辦各半季：直晉台灣大賽並先拿 1 勝；全年第二、第三打季後挑戰賽
      const rest = order.filter((a) => a.i !== distinct[0]).map((a) => a.i);
      return { halfChampions: champs, direct: distinct[0], challenge: [rest[0], rest[1]], challengeAdvantage: null, directAdvantage: true, participants: [distinct[0], rest[0], rest[1]] };
    }
    const parts = distinct.slice();
    for (const a of order) { if (parts.length >= 3) break; if (!parts.includes(a.i)) parts.push(a.i); }
    const direct = order.find((a) => parts.includes(a.i)).i; // 全年勝率第一必在名單內
    const challenge = parts.filter((i) => i !== direct);
    const ch = challenge.filter((i) => distinct.includes(i));
    return {
      halfChampions: champs, direct, challenge,
      challengeAdvantage: ch.length === 1 ? ch[0] : null, // 半季冠軍對非半季冠軍才先拿 1 勝
      directAdvantage: false, participants: parts,
    };
  }

  /* ---------- 剩餘賽季模擬 ---------- */
  // input = { teams:[隊名], played:[{sno,home,away,hs,as}], remaining:[{sno,home,away,pH,pT,pool}], cfg, nSims, rand }
  function simulateSeason(input) {
    const cfg = validateConfig(input.cfg);
    const teams = input.teams, nT = teams.length, nH = cfg.halves.length, F = 5; // W L T RS RA
    const idx = new Map(teams.map((t, i) => [t, i]));
    const base = new Float64Array(nH * nT * F);
    const add = (tbl, h, hi, ai, hs, as) => {
      const a = (h * nT + hi) * F, b = (h * nT + ai) * F;
      if (hs > as) { tbl[a]++; tbl[b + 1]++; } else if (hs < as) { tbl[a + 1]++; tbl[b]++; } else { tbl[a + 2]++; tbl[b + 2]++; }
      tbl[a + 3] += hs; tbl[a + 4] += as; tbl[b + 3] += as; tbl[b + 4] += hs;
    };
    const resolve = (g) => {
      const h = halfIndex(cfg, g.sno), hi = idx.get(g.home), ai = idx.get(g.away);
      if (h < 0) throw new Error('場次 ' + g.sno + ' 不在任何半季區間');
      if (hi === undefined || ai === undefined) throw new Error('場次 ' + g.sno + ' 的球隊不在名單');
      return [h, hi, ai];
    };
    for (const g of input.played) { const [h, hi, ai] = resolve(g); add(base, h, hi, ai, g.hs, g.as); }
    const rem = input.remaining.map((g) => {
      const [h, hi, ai] = resolve(g);
      const pool = g.pool || {};
      return { h, hi, ai, pH: g.pH, pHT: g.pH + g.pT, H: pool.H && pool.H.length ? pool.H : [5, 3], A: pool.A && pool.A.length ? pool.A : [3, 5], T: pool.T && pool.T.length ? pool.T : [4, 4] };
    });
    const nSims = input.nSims || 10000, rand = input.rand;
    const out = teams.map(() => ({ playoff: 0, direct: 0, halfChampion: new Array(nH).fill(0), wins: 0, losses: 0 }));
    const tbl = new Float64Array(base.length);
    let runsFor = 0, runsAgainst = 0;
    for (let s = 0; s < nSims; s++) {
      tbl.set(base);
      for (let j = 0; j < rem.length; j++) {
        const g = rem[j], u = rand();
        const pool = u < g.pH ? g.H : u < g.pHT ? g.T : g.A;
        const k = Math.floor(rand() * (pool.length / 2)) * 2;
        add(tbl, g.h, g.hi, g.ai, pool[k], pool[k + 1]);
      }
      const halves = [];
      for (let h = 0; h < nH; h++) {
        const rows = [];
        for (let i = 0; i < nT; i++) {
          const o = (h * nT + i) * F;
          rows.push({ i, w: tbl[o], l: tbl[o + 1], t: tbl[o + 2], rs: tbl[o + 3], ra: tbl[o + 4], g: tbl[o] + tbl[o + 1] + tbl[o + 2] });
          out[i].wins += tbl[o]; out[i].losses += tbl[o + 1];
          runsFor += tbl[o + 3]; runsAgainst += tbl[o + 4];
        }
        halves.push(rows);
      }
      const r = decidePlayoffs(halves, cfg, rand);
      for (const i of r.participants) out[i].playoff++;
      out[r.direct].direct++;
      r.halfChampions.forEach((c, h) => out[c].halfChampion[h]++);
    }
    return {
      nSims, runsFor: runsFor / nSims, runsAgainst: runsAgainst / nSims,
      teams: teams.map((t, i) => ({
        team: t, playoff: out[i].playoff / nSims, direct: out[i].direct / nSims,
        halfChampion: out[i].halfChampion.map((c) => c / nSims),
        wins: out[i].wins / nSims, losses: out[i].losses / nSims,
      })),
    };
  }

  return {
    EVENTS, DEFAULT_LEAGUE, DEFAULT_RUNNING,
    makeRng, mixSeed,
    batterCounts, pitcherCounts, leagueFromCounts, xbhShare, makeAbility, sum7,
    combine, prepareMatchup, simGame, winProb,
    applyHomeAdvantage, homeExpectation, logit, sigmoid, clamp, log5, pctOf,
    validateConfig, halfIndex, decidePlayoffs, simulateSeason,
  };
});
