#!/usr/bin/env node
/*
 * 每日排程：抓 7 個官方頻道的影片與 Podcast RSS，更新內容頁的資料檔。
 *   node tools/fetch-content.js
 * 金鑰：環境變數 YOUTUBE_API_KEY（GitHub Actions 用 Secrets）；本機沒有設時讀專案根目錄的 .env。
 * 產出：dashboard/data/cheer.json（排行）、dashboard/data/listen.json（Podcast 與專欄）。
 * 有任何錯誤時：能寫的照寫，錯誤印出來，最後以結束碼 1 收場（GitHub Actions 會寄信通知）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const F = require('../content/fetcher.js');

const ROOT = path.join(__dirname, '..');
const CFG_FILE = path.join(ROOT, 'config/content.json');
const CHEER_FILE = path.join(ROOT, 'dashboard/data/cheer.json');
const LISTEN_FILE = path.join(ROOT, 'dashboard/data/listen.json');

function apiKey() {
  if (process.env.YOUTUBE_API_KEY) return process.env.YOUTUBE_API_KEY.trim();
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const m = /^\s*YOUTUBE_API_KEY\s*=\s*(\S+)\s*$/m.exec(fs.readFileSync(envFile, 'utf8').replace(/^﻿/, ''));
    if (m) return m[1].replace(/^['"]|['"]$/g, '');
  }
  return '';
}

function makeApi(key) {
  const hide = (s) => String(s).split(key).join('***'); // 錯誤訊息裡絕不出現金鑰
  return {
    async get(endpoint, params) {
      const q = new URLSearchParams();
      for (const k in params) if (params[k] !== undefined) q.set(k, params[k]);
      q.set('key', key);
      let res;
      try {
        res = await fetch('https://www.googleapis.com/youtube/v3/' + endpoint + '?' + q, { signal: AbortSignal.timeout(30000) });
      } catch (e) { throw new Error('連線失敗：' + hide(e.message)); }
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.error) {
        const reason = body.error && body.error.errors && body.error.errors[0] ? body.error.errors[0].reason : '';
        throw new Error('YouTube API ' + res.status + (reason ? ' ' + reason : '') + '：' + hide((body.error && body.error.message) || res.statusText));
      }
      return body;
    },
  };
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
function writeJson(f, data) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1) + '\n');
  fs.renameSync(tmp, f); // 先寫暫存檔再換名，寫到一半中斷也不會留下壞檔
}

async function updateCheer(cfg, key, now, errors) {
  const api = makeApi(key);
  const results = [];
  for (const channel of cfg.channels) {
    try {
      results.push({ channel, videos: await F.fetchChannel(api, channel, now, cfg.window) });
      console.log('✓', channel.name, results[results.length - 1].videos.length, '支影片');
    } catch (error) {
      results.push({ channel, error });
      console.log('✗', channel.name, error.message);
    }
  }
  const r = F.merge(readJson(CHEER_FILE), results, cfg, now);
  errors.push(...r.errors);
  if (!r.write) { errors.push('影片排行：全部頻道失敗，沒有覆蓋舊資料'); return; }
  writeJson(CHEER_FILE, r.data);
  console.log('排行候選', r.data.ranking.length, '支 →', path.relative(ROOT, CHEER_FILE));
}

async function updateListen(cfg, now, errors) {
  const prev = readJson(LISTEN_FILE) || {};
  const nowIso = new Date(now).toISOString();
  let podcast = prev.podcast || null;
  try {
    const res = await fetch(cfg.podcast.rss, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const episodes = F.parseRss(await res.text(), cfg.podcast.latest || 5);
    podcast = { updatedAt: nowIso, episodes };
    console.log('✓ Podcast RSS', episodes.length, '集');
  } catch (e) {
    errors.push('Podcast RSS（' + cfg.podcast.rss + '）：' + e.message + '；沿用舊清單');
    console.log('✗ Podcast RSS', e.message);
  }
  const columns = (cfg.columns.manual || [])
    .filter((c) => c && c.url && c.title)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, cfg.columns.latest || 5);
  writeJson(LISTEN_FILE, {
    updatedAt: podcast ? podcast.updatedAt : null,
    podcast: Object.assign({ title: cfg.podcast.title, platforms: cfg.podcast.platforms }, podcast || { updatedAt: null, episodes: [] }),
    columns,
  });
}

async function main() {
  const cfg = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
  const now = Date.now();
  const errors = [];
  const key = apiKey();
  if (!key) errors.push('沒有 YOUTUBE_API_KEY：影片排行沒有更新');
  else await updateCheer(cfg, key, now, errors);
  await updateListen(cfg, now, errors);
  if (errors.length) {
    console.error('\n本次有 ' + errors.length + ' 個問題：\n- ' + errors.join('\n- '));
    process.exitCode = 1;
  } else console.log('\n全部成功');
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
