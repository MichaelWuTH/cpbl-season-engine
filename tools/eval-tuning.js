/*
 * 兩項調整的效果：（一）打者拉回強度調高；（二）把預測往 50% 收。
 *   node tools/eval-tuning.js
 * 2024 沒有前一季資料，2025、2026 帶入前一季。分數為逐場 Brier；「對猜50%」為配對差 ± 標準誤。
 * 收縮係數用「留一季」驗證：每一季用的係數只由另外兩季決定，避免看答案調參數。
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const E = require('../engine/engine.js'), B = require('../engine/backtest.js');
const ROOT = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/playoff-2026.json'), 'utf8'));
const load = (y) => { const rd = (f) => B.parseCsv(fs.readFileSync(path.join(ROOT, 'data', String(y), f + '.csv'), 'utf8')); return B.normalize({ games: rd('games'), batting: rd('batting'), pitching: rd('pitching') }); };
const YEARS = [2024, 2025, 2026];
const data = Object.fromEntries(YEARS.map((y) => [y, load(y)]));
const prev = { 2024: null, 2025: B.seasonSummary(data[2024]), 2026: B.seasonSummary(data[2025]) };
const sq = (x) => x * x;
function stat(rows) {
  const d = rows.map((r) => sq(0.5 - r.o) - sq(r.p - r.o)), m = d.reduce((a, b) => a + b, 0) / d.length;
  return { bs: rows.reduce((s, r) => s + sq(r.p - r.o), 0) / rows.length, gain: m, se: Math.sqrt(d.reduce((a, b) => a + sq(b - m), 0) / (d.length - 1) / d.length) };
}
function run(o) {
  const by = {};
  for (const y of YEARS) by[y] = B.runBacktest(data[y], Object.assign({ nSims: 2000, prev: prev[y] }, o), cfg).rows.map((r) => ({ p: r.p, o: r.o }));
  return by;
}
function slope(rows) {
  let b = 1;
  for (let i = 0; i < 50; i++) {
    let g = 0, h = 0;
    for (const r of rows) { const x = E.logit(E.clamp(r.p, 1e-6, 1 - 1e-6)), q = E.sigmoid(b * x); g += (r.o - q) * x; h += q * (1 - q) * x * x; }
    if (!(h > 0)) break;
    b += g / h;
  }
  return b;
}
const scale = (rows, c) => rows.map((r) => ({ p: E.sigmoid(c * E.logit(r.p)), o: r.o }));
const all = (by) => [].concat(...YEARS.map((y) => by[y]));
const show = (name, by) => {
  const s = stat(all(by));
  console.log(name.padEnd(30) + YEARS.map((y) => stat(by[y]).bs.toFixed(4)).join('   ') + '   ' + s.bs.toFixed(4) + '   ' + (s.gain >= 0 ? '+' : '') + s.gain.toFixed(4) + ' ± ' + s.se.toFixed(4));
};

console.log('設定                          2024     2025     2026     合併     對猜50%');
const variants = [
  ['kBat=100 kPit=100 (base)', { k: 100 }],
  ['kBat=300 kPit=100', { k: 100, kBat: 300 }],
  ['kBat=1000 kPit=100', { k: 100, kBat: 1000 }],
  ['lineup=league kPit=100', { k: 100, ablate: { lineup: 'league' } }],
];
const results = variants.map(([name, o]) => { const by = run(o); show(name, by); return { name, by }; });

console.log('\n把預測往 50% 收（留一季驗證：每季的係數只看另外兩季）');
for (const { name, by } of results) {
  const out = {}, used = [];
  for (const y of YEARS) {
    const c = slope([].concat(...YEARS.filter((z) => z !== y).map((z) => by[z])));
    used.push(c.toFixed(2));
    out[y] = scale(by[y], c);
  }
  show(name.slice(0, 20) + ' c=' + used.join('/'), out);
}
console.log('\n固定係數（不看資料）');
for (const c of [0.9, 0.8, 0.7]) { const out = {}; for (const y of YEARS) out[y] = scale(results[0].by[y], c); show('base, c=' + c, out); }
