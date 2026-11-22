/*
 * 對帳：逐場累加的個人總數 vs 官網團隊成績頁（規格書測試清單第 1 項）
 *   node tools/reconcile.js [年份，預設 2026]
 * 團隊成績頁要用瀏覽器另存到 samples/（網址 /team/teamscore?ClubNo=...，打者頁與投手頁各存一份）。
 * 逐欄完全一致才算通過；有任何不一致就以非零代碼結束。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const B = require('../engine/backtest.js');

const ROOT = path.join(__dirname, '..');
const year = Number(process.argv[2]) || 2026;
const CLUBS = { ACN: '中信兄弟', ADD: '統一7-ELEVEn獅', AJL: '樂天桃猿', AEO: '富邦悍將', AAA: '味全龍', AKP: '台鋼雄鷹' };
// 逐場資料欄位 → 團隊成績頁可能的表頭（依序取第一個找得到的）
const HEAD = {
  batting: { AB: ['打數'], H: ['安打'], '2B': ['二安'], '3B': ['三安'], HR: ['全壘打'], BB: ['四壞球', '四壞'], IBB: ['（故四）'], HBP: ['死球'], SO: ['被三振'], SH: ['犧短', '犧打'], SF: ['犧飛'] },
  pitching: { BF: ['打席', '面對打席'], H: ['被安打', '安打'], HR: ['被全壘打', '全壘打'], BB: ['四壞', '四壞球'], IBB: ['（故四）'], HBP: ['死球'], SO: ['奪三振'], OUTS: ['投球局數'] },
};
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const num = (s) => Number(String(s).replace(/[（）()]/g, '')) || 0;
function outs(s) { const m = /^(\d+)(?:\.(\d))?(?:\s+(\d)\/3)?$/.exec(String(s).trim()); if (!m) throw new Error('看不懂的投球局數：' + s); return Number(m[1]) * 3 + Number(m[2] || m[3] || 0); }

function parseTeamPage(file) {
  const html = fs.readFileSync(file, 'utf8');
  const url = /saved from url=\(\d+\)(\S+)/.exec(html.slice(0, 600));
  const club = url && /ClubNo=([A-Z]{3})/i.exec(url[1]);
  if (!club) return null;
  const body = html.replace(/<script[\s\S]*?<\/script>/g, '');
  for (const t of body.match(/<table[\s\S]*?<\/table>/g) || []) {
    const rows = (t.match(/<tr[\s\S]*?<\/tr>/g) || []).map((tr) => tr.match(/<t[hd][\s\S]*?<\/t[hd]>/g) || []);
    if (rows.length < 2) continue;
    const head = rows[0].map(text);
    const kind = head.includes('投球局數') ? 'pitching' : head.includes('打數') ? 'batting' : null;
    if (!kind) continue;
    const col = {};
    for (const [f, names] of Object.entries(HEAD[kind])) {
      const i = names.map((h) => head.indexOf(h)).find((x) => x >= 0);
      if (i === undefined) throw new Error(`${path.basename(file)}：表頭找不到「${names.join('／')}」；實際：${head.join('|')}`);
      col[f] = i;
    }
    const players = [];
    for (const r of rows.slice(1)) {
      const m = /acnt=(\w+)/i.exec(r[0] || '');
      if (!m) continue;
      const o = { pid: m[1], name: text(r[0]) };
      for (const [f, i] of Object.entries(col)) o[f] = f === 'OUTS' ? outs(text(r[i])) : num(text(r[i]));
      players.push(o);
    }
    const sel = /<option[^>]*selected[^>]*>\s*(\d{4})\s*</.exec(body);
    return { team: CLUBS[club[1].toUpperCase()], kind, players, fields: Object.keys(col), pageYear: sel ? Number(sel[1]) : null };
  }
  return null;
}

const dir = path.join(ROOT, 'samples');
const pages = fs.readdirSync(dir).filter((f) => /\.html?$/i.test(f)).map((f) => ({ f, page: parseTeamPage(path.join(dir, f)) })).filter((x) => x.page);
if (!pages.length) { console.log('samples/ 裡沒有團隊成績頁。'); process.exit(1); }

const rd = (f) => B.parseCsv(fs.readFileSync(path.join(ROOT, 'data', String(year), f + '.csv'), 'utf8'));
const box = { batting: rd('batting'), pitching: rd('pitching') };
let bad = 0;
const done = new Set();
for (const { f, page } of pages) {
  const rows = box[page.kind].filter((r) => r.team === page.team);
  const diffs = B.reconcile(rows, page.players, page.fields);
  done.add(page.team + '|' + page.kind);
  const label = `${page.team} ${page.kind === 'batting' ? '打者' : '投手'}（${page.players.length} 人${page.pageYear ? '，頁面年份 ' + page.pageYear : ''}）`;
  if (!diffs.length) { console.log(`✓ ${label}：${page.fields.length} 欄逐格一致`); continue; }
  bad += diffs.length;
  console.log(`✗ ${label}：${diffs.length} 處不一致（檔案 ${f}）`);
  diffs.slice(0, 12).forEach((d) => console.log(`    ${d.name || d.pid} ${d.field}：逐場累加 ${d.boxSum}，官方 ${d.official}${d.note ? '（' + d.note + '）' : ''}`));
}
const missing = [];
for (const t of Object.values(CLUBS)) for (const k of ['batting', 'pitching']) if (!done.has(t + '|' + k)) missing.push(t + (k === 'batting' ? '打者' : '投手'));
if (missing.length) console.log(`\n尚未對帳（samples/ 沒有對應的團隊成績頁）：${missing.join('、')}`);
process.exit(bad ? 1 : 0);
