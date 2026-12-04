#!/usr/bin/env node
/*
 * 匯出第一頁公開版的計算結果（dashboard/data/playoff.json）。
 *   node tools/export-playoff.js
 * 只輸出每週季後賽機率、當時戰績與回測 Brier，不含任何逐場資料。
 * 匯出 VERSION 與 toPublic(result, data, opts, season, nowIso) 供測試使用。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const B = require('../engine/backtest.js');

const VERSION = 1;
const ROOT = path.join(__dirname, '..');

const r4 = (x) => Math.round(x * 1e4) / 1e4;

function toPublic(result, data, opts, season, nowIso) {
  const played = data.games.filter((g) => g.played);
  const firstDate = played.length ? played[0].date : null;
  const lastDate = played.length ? played[played.length - 1].date : null;
  const playedCount = played.length;

  return {
    version: VERSION,
    generatedAt: nowIso,
    season,
    firstDate,
    lastDate,
    playedCount,
    opts: {
      k: opts.k,
      nSims: opts.nSims,
      everyDays: opts.everyDays,
      nGameSims: opts.nGameSims,
      nSeasonSims: opts.nSeasonSims,
      prevGames: opts.prev ? opts.prev.games : null,
    },
    curve: {
      teams: result.curve.teams.slice(),
      points: result.curve.points.map((pt) => ({
        date: pt.date,
        played: pt.played,
        remaining: pt.remaining,
        record: pt.record.map((rec) => ({ w: rec.w, l: rec.l, t: rec.t })),
        teams: pt.teams.map((tm) => ({
          team: tm.team,
          playoff: r4(tm.playoff),
          direct: r4(tm.direct),
        })),
      })),
    },
    backtest: {
      n: result.backtest.n,
      bs: {
        engine: r4(result.backtest.bs.engine),
        A: r4(result.backtest.bs.A),
        B: r4(result.backtest.bs.B),
      },
      pass: result.backtest.pass,
    },
  };
}

function loadCsvDir(dir) {
  const read = (f) => {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) throw new Error(`找不到 ${p}。請先準備逐場資料再執行匯出。`);
    return B.parseCsv(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
  };
  return { games: read('games.csv'), batting: read('batting.csv'), pitching: read('pitching.csv') };
}

function readK(configPath) {
  if (!fs.existsSync(configPath)) throw new Error(`找不到 ${configPath}，無法讀取 k 設定值。`);
  const m = /\bk:\s*(\d+)/.exec(fs.readFileSync(configPath, 'utf8'));
  if (!m) throw new Error(`在 ${configPath} 找不到 k 設定值。`);
  return Number(m[1]);
}

function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = filePath + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 1) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function main() {
  const cfgPath = path.join(ROOT, 'config/playoff-2026.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const season = cfg.season;

  const raw = loadCsvDir(path.join(ROOT, 'data', String(season)));
  const prevDir = path.join(ROOT, 'data', String(season - 1));
  const prev = fs.existsSync(path.join(prevDir, 'games.csv'))
    ? B.seasonSummary(B.normalize(loadCsvDir(prevDir)))
    : null;

  const k = readK(path.join(ROOT, 'dashboard/data/config.js'));
  const opts = { k, nSims: 2000, everyDays: 7, nGameSims: 800, nSeasonSims: 10000, prev };

  const data = B.normalize(raw);
  const R = B.analyze(data, cfg, opts);
  const out = toPublic(R, data, opts, season, new Date().toISOString());

  const outPath = path.join(ROOT, 'dashboard/data/playoff.json');
  writeJsonAtomic(outPath, out);

  const f4 = (x) => x.toFixed(4);
  console.log(`資料：${season}，期間 ${out.firstDate} – ${out.lastDate}，已完賽 ${out.playedCount} 場（k = ${k}${prev ? `，帶入前一季 ${prev.games} 場` : ''}）`);
  console.log(`回測 Brier：引擎 ${f4(out.backtest.bs.engine)}｜基準線 A ${f4(out.backtest.bs.A)}｜基準線 B ${f4(out.backtest.bs.B)} → ${out.backtest.pass ? '通過' : '未通過'}`);
  const last = out.curve.points[out.curve.points.length - 1];
  if (last) {
    console.log('最後一點季後賽機率：');
    last.teams
      .slice()
      .sort((a, b) => b.playoff - a.playoff || b.direct - a.direct)
      .forEach((tm) => {
        console.log(`  ${tm.team}  季後賽 ${(tm.playoff * 100).toFixed(1)}%  直晉 ${(tm.direct * 100).toFixed(1)}%`);
      });
  }
  const size = fs.statSync(outPath).size;
  console.log(`已寫出 ${path.relative(ROOT, outPath)}（${(size / 1024).toFixed(1)} KB，${size} bytes）`);
}

module.exports = { VERSION, toPublic };

if (require.main === module) {
  main();
}
