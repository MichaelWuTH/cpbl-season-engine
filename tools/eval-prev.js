// 前一季起始能力值的效果：2025（前一季 = 2024）與 2026（前一季 = 2025）
//   node tools/eval-prev.js
// 每格是逐場 Brier；「對猜50%」為配對差，正值代表比猜 50% 準，± 為標準誤。同一場用同一組亂數，格與格之間可直接比較。
'use strict';
const fs = require('node:fs'), path = require('node:path');
const B = require('../engine/backtest.js');
const ROOT = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/playoff-2026.json'), 'utf8'));
const load = (y) => { const rd = (f) => B.parseCsv(fs.readFileSync(path.join(ROOT, 'data', String(y), f + '.csv'), 'utf8')); return B.normalize({ games: rd('games'), batting: rd('batting'), pitching: rd('pitching') }); };
const data = { 2024: load(2024), 2025: load(2025), 2026: load(2026) };
const prev = { 2025: B.seasonSummary(data[2024]), 2026: B.seasonSummary(data[2025]) };
const sq = (x) => x * x;
function run(o) {
  const per = {}, all = [];
  for (const y of [2025, 2026]) {
    const r = B.runBacktest(data[y], Object.assign({ nSims: 2000, hfa: 'none' }, o, o.prevWeight === null ? { prev: null } : { prev: prev[y] }), cfg);
    per[y] = r.bs.engine; all.push(...r.rows);
  }
  const d = all.map((r) => sq(0.5 - r.o) - sq(r.p - r.o)), m = d.reduce((a, b) => a + b, 0) / d.length;
  const se = Math.sqrt(d.reduce((a, b) => a + sq(b - m), 0) / (d.length - 1) / d.length);
  return { per, bs: all.reduce((s, r) => s + sq(r.p - r.o), 0) / all.length, gain: m, se, rows: all };
}
console.log('設定                         2025     2026     合併     對猜50%');
const show = (name, r) => console.log(name.padEnd(26) + ' ' + r.per[2025].toFixed(4) + '   ' + r.per[2026].toFixed(4) + '   ' + r.bs.toFixed(4) + '   ' + (r.gain >= 0 ? '+' : '') + r.gain.toFixed(4) + ' ± ' + r.se.toFixed(4));
const baseline = run({ k: 200, prevWeight: null });
show('no prev, k=200', baseline);
let best = null;
for (const k of [100, 200, 400]) for (const w of [0.25, 0.5, 1]) {
  const r = run({ k, prevWeight: w });
  show(`prev w=${w}, k=${k}`, r);
  if (!best || r.bs < best.r.bs) best = { k, w, r };
}
const d = best.r.rows.map((r, i) => sq(baseline.rows[i].p - r.o) - sq(r.p - r.o)), m = d.reduce((a, b) => a + b, 0) / d.length;
const se = Math.sqrt(d.reduce((a, b) => a + sq(b - m), 0) / (d.length - 1) / d.length);
console.log(`\n最低：w=${best.w}, k=${best.k}。相對於不帶前一季（k=200）的逐場配對改善：${m.toFixed(4)} ± ${se.toFixed(4)}`);
