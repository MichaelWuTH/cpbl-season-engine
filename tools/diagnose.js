/*
 * 診斷：引擎弱在哪
 *   node tools/diagnose.js
 * 用 data/2024、2025、2026 三季共 1,080 場，回答四個問題：
 *   1. 校準：引擎說 55% 的場次，主隊真的贏 55% 嗎？預測拉得夠不夠開？
 *   2. 上限：如果提前知道整季數據（偷看未來），引擎能多準？這是「能力值估得再好」的天花板。
 *   3. 元件：打線、先發投手、牛棚，各自貢獻多少？
 *   4. 對照：只看戰績或得失分的簡單模型能多準？
 * 所有分數都是逐場 Brier（越低越準），「對猜50%」為配對差，正值代表比猜 50% 準，± 為標準誤。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const E = require('../engine/engine.js');
const B = require('../engine/backtest.js');

const ROOT = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/playoff-2026.json'), 'utf8'));
const YEARS = [2024, 2025, 2026];
const BASE = { k: 200, nSims: 3000, hfa: 'none' };

const seasons = YEARS.map((y) => {
  const rd = (f) => B.parseCsv(fs.readFileSync(path.join(ROOT, 'data', String(y), f + '.csv'), 'utf8'));
  return { y, data: B.normalize({ games: rd('games'), batting: rd('batting'), pitching: rd('pitching') }) };
});

const sq = (x) => x * x;
function score(rows) { // rows: [{p, o}]
  const n = rows.length;
  const bs = rows.reduce((s, r) => s + sq(r.p - r.o), 0) / n;
  const d = rows.map((r) => sq(0.5 - r.o) - sq(r.p - r.o));
  const m = d.reduce((a, b) => a + b, 0) / n;
  const se = Math.sqrt(d.reduce((a, b) => a + sq(b - m), 0) / (n - 1) / n);
  return { bs, gain: m, se };
}
const fmt = (s) => `${s.bs.toFixed(4)}   ${s.gain >= 0 ? '+' : ''}${s.gain.toFixed(4)} ± ${s.se.toFixed(4)}`;
const line = (name, s) => console.log('  ' + name.padEnd(34, '　').slice(0, 34) + fmt(s));

// 引擎（含各種變體）：三季合併的逐場預測
function engineRows(opts) {
  const rows = [];
  for (const s of seasons) for (const ev of B.walk(s.data, Object.assign({}, BASE, opts), cfg)) if (ev.type === 'pred') rows.push({ p: ev.pred.p, o: ev.pred.o, y: s.y, date: ev.pred.date, sno: ev.pred.sno });
  return rows;
}
// 偷看未來：每一場都用整季累計的能力值
function oracleRows(opts) {
  const rows = [], o = Object.assign({}, B.DEFAULTS, BASE, opts), hfa = B.createHfa();
  for (const s of seasons) {
    const state = B.buildState(s.data, '2099-01-01', o);
    for (const g of s.data.games) { const pr = B.predictGame(state, hfa, s.data, g, o, cfg); rows.push({ p: pr.p, o: pr.o }); }
  }
  return rows;
}
// 簡單模型：依日期前進，只用更早的比賽。model(teamStats, home, away) → 主隊勝率
function simpleRows(model, update) {
  const rows = [];
  for (const s of seasons) {
    const st = new Map(s.data.teams.map((t) => [t, { w: 0, l: 0, rs: 0, ra: 0, g: 0, elo: 0 }]));
    const games = s.data.games;
    for (let i = 0; i < games.length;) {
      let j = i;
      while (j < games.length && games[j].date === games[i].date) j++;
      const today = games.slice(i, j);
      today.forEach((g) => rows.push({ p: model(st.get(g.home), st.get(g.away)), o: g.hs > g.as ? 1 : g.hs < g.as ? 0 : 0.5 }));
      today.forEach((g) => {
        const h = st.get(g.home), a = st.get(g.away);
        if (update) update(h, a, g);
        if (g.hs > g.as) { h.w++; a.l++; } else if (g.hs < g.as) { h.l++; a.w++; }
        h.rs += g.hs; h.ra += g.as; a.rs += g.as; a.ra += g.hs; h.g++; a.g++;
      });
      i = j;
    }
  }
  return rows;
}

console.log(`三季合併 ${seasons.reduce((s, x) => s + x.data.games.length, 0)} 場。欄位：Brier 分數   對猜50%的改善 ± 標準誤\n`);

/* ---------- 1. 校準 ---------- */
const base = engineRows({});
console.log('【1】校準：引擎的預測 vs 實際');
line('賽季引擎（k=200，不加主場優勢）', score(base));
line('一律猜 50%', score(base.map((r) => ({ p: 0.5, o: r.o }))));
const sd = Math.sqrt(base.reduce((s, r) => s + sq(r.p - 0.5), 0) / base.length);
console.log(`  預測的離散程度：標準差 ${(sd * 100).toFixed(1)} 個百分點；${(100 * base.filter((r) => Math.abs(r.p - 0.5) > 0.1).length / base.length).toFixed(0)}% 的場次預測離 50% 超過 10 個百分點`);
console.log('  預測區間        場數   平均預測   主隊實際勝率');
const edges = [0, 0.40, 0.45, 0.50, 0.55, 0.60, 1.01];
for (let b = 0; b < edges.length - 1; b++) {
  const r = base.filter((x) => x.p >= edges[b] && x.p < edges[b + 1]);
  if (!r.length) continue;
  const mp = r.reduce((s, x) => s + x.p, 0) / r.length, mo = r.reduce((s, x) => s + x.o, 0) / r.length;
  const se = Math.sqrt(mo * (1 - mo) / r.length);
  console.log(`  ${(edges[b] * 100).toFixed(0).padStart(3)}–${Math.min(100, edges[b + 1] * 100).toFixed(0).padEnd(3)}%   ${String(r.length).padStart(6)}   ${(mp * 100).toFixed(1).padStart(6)}%   ${(mo * 100).toFixed(1).padStart(6)}% ± ${(se * 100).toFixed(1)}`);
}
// 校準斜率：實際結果對 logit(p) 的邏輯迴歸斜率。1 = 剛好；小於 1 = 預測拉得太開（過度自信）
function slope(rows) {
  let b = 1;
  for (let it = 0; it < 50; it++) {
    let g = 0, h = 0;
    for (const r of rows) { const x = E.logit(E.clamp(r.p, 1e-6, 1 - 1e-6)), q = E.sigmoid(b * x); g += (r.o - q) * x; h += q * (1 - q) * x * x; }
    if (!(h > 0)) break;
    b += g / h;
  }
  return b;
}
const b1 = slope(base);
console.log(`  校準斜率 ${b1.toFixed(2)}（1 = 剛好；小於 1 = 預測拉得太開、過度自信；大於 1 = 太保守）`);
line(`  若把預測依斜率 ${b1.toFixed(2)} 收縮（事後調，僅供參考）`, score(base.map((r) => ({ p: E.sigmoid(b1 * E.logit(r.p)), o: r.o }))));
console.log('  依季中階段：');
for (const [name, lo, hi] of [['前 120 場', 0, 120], ['中 120 場', 120, 240], ['後 120 場', 240, 360]]) {
  const r = [];
  for (const y of YEARS) r.push(...base.filter((x) => x.y === y).slice(lo, hi));
  line('    ' + name, score(r));
}

/* ---------- 2. 上限 ---------- */
console.log('\n【2】上限：提前知道整季數據（偷看未來，不是合法預測）');
line('偷看未來，k=200', score(oracleRows({})));
line('偷看未來，k=50', score(oracleRows({ k: 50 })));
line('偷看未來，k=0（完全相信整季數據）', score(oracleRows({ k: 0 })));

/* ---------- 3. 元件 ---------- */
console.log('\n【3】元件：把某一塊換成聯盟平均，看分數變差多少');
const variants = [
  ['完整引擎', {}],
  ['打線換成聯盟平均（只剩投手）', { ablate: { lineup: 'league' } }],
  ['先發投手換成聯盟平均', { ablate: { starter: 'league' } }],
  ['先發投手換成該隊牛棚平均', { ablate: { starter: 'bullpen' } }],
  ['牛棚換成聯盟平均', { ablate: { bullpen: 'league' } }],
  ['投手全換成聯盟平均（只剩打線）', { ablate: { starter: 'league', bullpen: 'league' } }],
  ['只留先發投手', { ablate: { lineup: 'league', bullpen: 'league' } }],
  ['打者 k=100、投手 k=400', { kBat: 100, kPit: 400 }],
  ['打者 k=400、投手 k=100', { kBat: 400, kPit: 100 }],
  ['打者 k=400、投手 k=400', { k: 400 }],
  ['打者 k=800、投手 k=800', { k: 800 }],
];
for (const [name, o] of variants) line(name, score(engineRows(o)));

/* ---------- 4. 對照 ---------- */
console.log('\n【4】對照：不看球員、只看球隊的簡單模型（同樣只用更早的比賽）');
const shrunkPct = (m) => (t) => (t.w + m / 2) / (t.w + t.l + m);
for (const m of [20, 40, 80]) line(`戰績 log5，各加 ${m} 場五成墊底`, score(simpleRows((h, a) => E.log5(shrunkPct(m)(h), shrunkPct(m)(a)))));
const pyth = (m) => (t) => { const rs = t.rs + m * 4.5, ra = t.ra + m * 4.5; return sq(rs) / (sq(rs) + sq(ra)); };
for (const m of [10, 20, 40]) line(`得失分畢氏勝率 log5，墊 ${m} 場`, score(simpleRows((h, a) => E.log5(pyth(m)(h), pyth(m)(a)))));
for (const K of [2, 4, 8]) {
  line(`Elo（每場調整 ${K} 分，每季歸零）`, score(simpleRows((h, a) => 1 / (1 + Math.pow(10, (a.elo - h.elo) / 400)), (h, a, g) => {
    const e = 1 / (1 + Math.pow(10, (a.elo - h.elo) / 400)), o = g.hs > g.as ? 1 : g.hs < g.as ? 0 : 0.5;
    h.elo += K * (o - e); a.elo -= K * (o - e);
  })));
}
// 引擎與簡單模型平均
const simple = simpleRows((h, a) => E.log5(pyth(20)(h), pyth(20)(a)));
line('引擎與「畢氏勝率墊 20 場」各半平均', score(base.map((r, i) => ({ p: (r.p + simple[i].p) / 2, o: r.o }))));
