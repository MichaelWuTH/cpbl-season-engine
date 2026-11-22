/*
 * 匯入工具：data/raw/*.json（tools/browser-export.js 下載的原始檔）→ data/<年份>/games.csv、batting.csv、pitching.csv
 * 不同年份的場次號會重複，所以一律依匯出檔裡的年份分開存放。
 *   node tools/import-live.js
 * 欄位對應與單場自我檢查直接沿用 apps-script/Code.gs 的 mapLive_（同一份邏輯，不另寫一套）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function loadMapper() {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8'), ctx);
  const sheets = JSON.parse(vm.runInContext('JSON.stringify(SHEETS)', ctx));
  return {
    sheets,
    map(live, sno) { ctx.__l = live; ctx.__s = sno; return JSON.parse(vm.runInContext('JSON.stringify(mapLive_(__l, __s))', ctx)); },
    keys(live) {
      const first = (s) => { try { const v = JSON.parse(s); return Object.keys((Array.isArray(v) ? v[0] : v) || {}); } catch (e) { return []; } };
      return { detail: first(live.CurtGameDetailJson), batting: first(live.BattingJson), pitching: first(live.PitchingJson), lineup: first(live.FirstSnoJson) };
    },
  };
}

// files：[{name, content}]，須為同一年份。同一場次出現多次時取最後一份。回傳三張表與處理摘要。
function buildTables(files) {
  const mapper = loadMapper();
  const bySno = new Map();
  const years = new Set(files.map((f) => f.content.year));
  if (years.size > 1) throw new Error('buildTables 一次只處理一個年份，收到：' + Array.from(years).join(','));
  for (const f of files) for (const g of f.content.games || []) bySno.set(Number(g.sno), g.live);
  const out = { games: [], batting: [], pitching: [], skipped: [], errors: [] };
  for (const sno of Array.from(bySno.keys()).sort((a, b) => a - b)) {
    try {
      const box = mapper.map(bySno.get(sno), sno);
      if (box.status !== 'ok') { out.skipped.push({ sno, status: box.status }); continue; }
      out.games.push(box.game.slice(0, 7));
      out.batting.push(...box.batting);
      out.pitching.push(...box.pitching);
    } catch (e) {
      out.errors.push({ sno, message: e.message, keys: mapper.keys(bySno.get(sno)) });
    }
  }
  out.head = { games: mapper.sheets.games.slice(0, 7), batting: mapper.sheets.batting, pitching: mapper.sheets.pitching };
  return out;
}

const csvCell = (v) => (/[",\n\r]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
const toCsv = (head, rows) => [head].concat(rows).map((r) => r.map(csvCell).join(',')).join('\n') + '\n';

function main() {
  const rawDir = path.join(ROOT, 'data/raw');
  if (!fs.existsSync(rawDir)) { fs.mkdirSync(rawDir, { recursive: true }); }
  // data/raw/ 底下可以再分子資料夾（例如依年份）
  const names = fs.readdirSync(rawDir, { recursive: true }).map(String).filter((f) => f.endsWith('.json')).sort();
  if (!names.length) { console.log(`data/raw/ 裡沒有 .json。請先用 tools/browser-export.js 匯出，再把下載的檔案放進 ${rawDir}`); process.exit(1); }
  const files = names.map((name) => ({ name, content: JSON.parse(fs.readFileSync(path.join(rawDir, name), 'utf8')) }));
  const years = Array.from(new Set(files.map((f) => f.content.year))).sort();
  let failed = false;
  for (const year of years) {
    const t = buildTables(files.filter((f) => f.content.year === year));
    if (t.errors.length) {
      failed = true;
      console.log(`\n✗ ${year}：${t.errors.length} 場對應失敗，這一年沒有寫出 CSV。第一筆：`);
      console.log('  ' + t.errors[0].message);
      console.log('  實際欄位：' + JSON.stringify(t.errors[0].keys));
      if (t.errors.length > 1) console.log('  其餘場次：' + t.errors.slice(1).map((e) => e.sno).join(','));
      continue;
    }
    const dir = path.join(ROOT, 'data', String(year));
    fs.mkdirSync(dir, { recursive: true });
    for (const k of ['games', 'batting', 'pitching']) fs.writeFileSync(path.join(dir, k + '.csv'), toCsv(t.head[k], t[k]));
    const dates = t.games.map((g) => g[1]).sort();
    console.log(`✓ ${year}：已寫出 ${t.games.length} 場（${dates[0]} – ${dates[dates.length - 1]}），打者 ${t.batting.length} 列、投手 ${t.pitching.length} 列 → data/${year}/`);
    if (t.skipped.length) console.log(`  略過（未完賽或無資料）：${t.skipped.map((x) => x.sno + ':' + x.status).join(' ')}`);
    const have = new Set(t.games.map((g) => g[0]).concat(t.skipped.map((x) => x.sno)));
    const missing = [];
    for (let n = 1; n <= 360; n++) if (!have.has(n)) missing.push(n);
    if (missing.length) console.log(`  尚未匯出的場次：${compress(missing)}`);
  }
  if (failed) process.exit(1);
}
function compress(a) {
  const out = [];
  for (let i = 0; i < a.length; i++) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(i === j ? String(a[i]) : a[i] + '-' + a[j]);
    i = j;
  }
  return out.join(', ');
}

if (require.main === module) main();
module.exports = { buildTables, toCsv };
