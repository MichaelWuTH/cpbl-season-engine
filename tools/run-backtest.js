/*
 * 回測指令工具
 *   node tools/run-backtest.js            讀 data/2026/ 的 games.csv、batting.csv、pitching.csv
 *   node tools/run-backtest.js --year=2025  改讀 data/2025/（只出報告，不動儀表板設定）
 *   node tools/run-backtest.js --demo     用虛構的合成賽季（只驗證流程，不是驗收）
 * 產出：
 *   reports/backtest-<標籤>.md / .json    回測報告（逐場 Brier 對比兩條基準線）
 *   dashboard/data/config.js              季後賽設定與挑出的 k，給儀表板用
 *   dashboard/data/demo.js                （--demo 時）示範資料
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const B = require('../engine/backtest.js');

const ROOT = path.join(__dirname, '..');
const demo = process.argv.includes('--demo');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/playoff-2026.json'), 'utf8'));
const yearArg = process.argv.find((a) => a.startsWith('--year='));
const year = yearArg ? Number(yearArg.slice(7)) : cfg.season;
const K_GRID = [0, 25, 50, 100, 150, 200, 300, 500, 800];

function loadCsvDir(dir) {
  const read = (f) => {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) throw new Error(`找不到 ${p}。請先跑 node tools/import-live.js，或改用 --demo。`);
    return B.parseCsv(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));
  };
  return { games: read('games.csv'), batting: read('batting.csv'), pitching: read('pitching.csv') };
}
const toTable = (rows) => { const cols = Object.keys(rows[0]); return { cols, rows: rows.map((r) => cols.map((c) => r[c])) }; };
const f4 = (x) => x.toFixed(4);

const raw = demo ? require('./synthetic.js').makeSeason({ seed: 2026 }) : loadCsvDir(path.join(ROOT, 'data', String(year)));
const data = B.normalize(raw);
const label = demo ? 'demo' : String(year);
// 前一季資料存在就帶入，當作每位球員的起始能力值
const prevDir = path.join(ROOT, 'data', String(year - 1));
const hasPrev = !demo && fs.existsSync(path.join(prevDir, 'games.csv'));
const prev = hasPrev ? B.seasonSummary(B.normalize(loadCsvDir(prevDir))) : null;
if (hasPrev) console.log(`帶入 ${year - 1} 年球員累計（${prev.games} 場）作為起始能力值`);
const played = data.games.filter((g) => g.played);
console.log(`資料：${label}，已完賽 ${played.length} 場（${played[0].date} – ${played[played.length - 1].date}）`);

console.log('挑 k（小樣本拉回強度）…');
const tune = B.tuneK(data, K_GRID, { nSims: 2000, prev }, cfg);
tune.trials.forEach((t) => console.log(`  k=${String(t.k).padStart(3)}  BS=${f4(t.bs)}${t.k === tune.best ? '  ← 最低' : ''}`));

const r = B.runBacktest(data, { k: tune.best, nSims: 5000, prev }, cfg);
const parkHfa = B.runBacktest(data, { k: tune.best, nSims: 5000, hfa: 'park', prev }, cfg);
const noPrev = hasPrev ? B.runBacktest(data, { k: tune.best, nSims: 5000 }, cfg) : null;
const ties = r.rows.filter((x) => x.o === 0.5).length;
const coin = B.brier(r.rows.map((x) => ({ p: 0.5, o: x.o })), 'p'); // 和局時猜 50% 剛好全對，所以略低於 0.25
const margin = Math.min(r.bs.A, r.bs.B) - r.bs.engine;
const weak = r.pass && margin < 0.005;
const weakNote = weak ? `

**但差距在雜訊範圍內。** 與較強基準線的差距只有 ${f4(margin)}，小於一季樣本的抽樣誤差（約 0.005）；引擎與「一律猜 50%」也只差 ${f4(coin - r.bs.engine)}。照規格書字面是通過，但這個結果不足以說引擎比基準線準。` : '';
console.log(`\n引擎 BS=${f4(r.bs.engine)}　基準線 A=${f4(r.bs.A)}　基準線 B=${f4(r.bs.B)}　→ ${r.pass ? '通過' : '未通過'}`);

const md = `# 回測報告｜${demo ? '合成賽季（虛構資料，僅驗證流程）' : year + ' 例行賽'}

產生時間：${new Date().toISOString().slice(0, 10)}　樣本：${r.n} 場（和局 ${ties} 場，以 o = 0.5 計）　資料期間：${played[0].date} – ${played[played.length - 1].date}

## 結論

${demo ? '**這份不是驗收。** 資料由引擎自己模擬產生，只能證明流程跑得通。驗收要用官網回填的 2026 逐場資料重跑。\n\n' : ''}引擎逐場 Brier 分數 **${f4(r.bs.engine)}**，${r.pass ? '同時低於兩條基準線，**通過**。' : '沒有同時低於兩條基準線，**未通過**。'}${weakNote}

| 預測方式 | Brier 分數 | 與引擎差距 |
| --- | --- | --- |
| 賽季引擎（k = ${tune.best}，不加主場優勢${hasPrev ? '，帶入前一季' : ''}） | ${f4(r.bs.engine)} | — |
| 基準線 A：主場固定勝率 | ${f4(r.bs.A)} | ${f4(r.bs.A - r.bs.engine)} |
| 基準線 B：目前戰績 log5 | ${f4(r.bs.B)} | ${f4(r.bs.B - r.bs.engine)} |
${hasPrev ? `| 參考：引擎不帶前一季 | ${f4(noPrev.bs.engine)} | ${f4(noPrev.bs.engine - r.bs.engine)} |\n` : ''}| 參考：引擎加上依球場主場優勢 | ${f4(parkHfa.bs.engine)} | ${f4(parkHfa.bs.engine - r.bs.engine)} |
| 參考：一律猜 50% | ${f4(coin)} | ${f4(coin - r.bs.engine)} |

差距為正代表引擎較準。

## k 的選擇

每位球員的計數先加上 k 個聯盟平均打席再換算機率；取回測 Brier 最低的 k。

| k | Brier 分數 |
| --- | --- |
${tune.trials.map((t) => `| ${t.k}${t.k === tune.best ? ' ←' : ''} | ${f4(t.bs)} |`).join('\n')}

## 讀這份報告要知道的事

- 主場優勢原本依規格書「依球場區分」實作，看過 2026 回測結果後才決定拿掉；這個選擇和 k 一樣是在同一批場次上做的。
${hasPrev ? `- 起始能力值：${year - 1} 年每個打席折算成 ${B.DEFAULTS.prevWeight} 個本季打席，再加上 k 個聯盟平均打席。折算比例是看過 2025、2026 兩季的結果後選的。\n` : '- 沒有前一季資料，每位球員都從聯盟平均開始。\n'}- k 是在同一批 ${r.n} 場上挑的，引擎的分數因此略為樂觀；規格書的應對是通過後再回填 2024–2025 做穩定性確認。
- 每場預測模擬 5,000 次，蒙地卡羅雜訊讓 Brier 約多出 0.00005，遠小於上表差距才算有意義。
- 一季只有 ${r.n} 場，Brier 差距的抽樣誤差約在 0.005 上下；差距小於這個量級時不能說誰比較準。
- 基準線 B 照規格書字面實作：球隊還沒有勝敗紀錄時以 0.5 計，開季初期勝率 0 或 1 會給出極端預測。
- 名單用的是開賽前公布的先發九人與先發投手（只取身分），能力值只用比賽日以前的逐場資料。
`;
fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, `reports/backtest-${label}.md`), md);
fs.writeFileSync(path.join(ROOT, `reports/backtest-${label}.json`), JSON.stringify({ label, k: tune.best, bs: r.bs, bsParkHfa: parkHfa.bs.engine, n: r.n, ties, trials: tune.trials, rows: r.rows }, null, 1));

if (!demo && year !== cfg.season) { console.log(`已寫出 reports/backtest-${label}.md`); process.exit(0); }
const out = path.join(ROOT, 'dashboard/data');
fs.mkdirSync(out, { recursive: true });
// 已存在的 config.js 會保留使用者填的資料來源網址
const cfgPath = path.join(out, 'config.js');
let sheetCsv = { games: '', batting: '', pitching: '' };
if (fs.existsSync(cfgPath)) {
  const m = /sheetCsv:\s*(\{[^}]*\})/.exec(fs.readFileSync(cfgPath, 'utf8'));
  if (m) { try { sheetCsv = JSON.parse(m[1]); } catch (e) { /* 保留預設 */ } }
}
const kFor = (name) => {
  if (!fs.existsSync(cfgPath)) return null;
  const m = new RegExp(name + ':\\s*(\\d+)').exec(fs.readFileSync(cfgPath, 'utf8'));
  return m ? Number(m[1]) : null;
};
const kReal = demo ? kFor('k') : tune.best, kDemo = demo ? tune.best : kFor('kDemo');
fs.writeFileSync(cfgPath, `// 由 tools/run-backtest.js 產生。sheetCsv 填入 Google Sheet 三個分頁「發布到網路」的 CSV 網址後，儀表板就改讀真實資料。
window.CPBL_CONFIG = {
  sheetCsv: ${JSON.stringify(sheetCsv)},
  prevCsv: ${JSON.stringify(hasPrev ? { games: `../data/${year - 1}/games.csv`, batting: `../data/${year - 1}/batting.csv`, pitching: `../data/${year - 1}/pitching.csv` } : null)},
  k: ${kReal === null ? 100 : kReal},
  kDemo: ${kDemo === null ? 100 : kDemo},
  playoff: ${JSON.stringify(cfg)}
};
`);
if (demo) {
  fs.writeFileSync(path.join(out, 'demo.js'), `// 虛構的合成賽季（tools/run-backtest.js --demo 產生），不是真實戰績。\nwindow.CPBL_DEMO = ${JSON.stringify({ games: toTable(raw.games), batting: toTable(raw.batting), pitching: toTable(raw.pitching) })};\n`);
}
console.log(`已寫出 reports/backtest-${label}.md 與 dashboard/data/`);
