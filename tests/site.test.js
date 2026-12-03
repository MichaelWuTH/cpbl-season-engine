'use strict';
// 共用導覽列與資料更新時間（內容頁規格書 C12、C13）
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../dashboard/shared/site.js');

const NOW = Date.parse('2026-12-04T00:00:00Z');

const FRESH_TABLE = [
  ['剛更新', '2026-12-03T16:00:00Z', false, '資料更新時間：2026-12-04 00:00（台北）'],
  ['剛好 3 天：還不算過期', '2026-12-01T00:00:00Z', false, '資料更新時間：2026-12-01 08:00（台北）'],
  ['超過 3 天：紅字', '2026-11-30T23:59:00Z', true, '資料更新時間：2026-12-01 07:59（台北），已超過 3 天未更新'],
  ['從未成功更新', '', true, '資料更新時間：尚未成功更新'],
  ['格式錯誤', 'yesterday', true, '資料更新時間：格式無法辨識'],
];
for (const [name, iso, stale, text] of FRESH_TABLE) {
  test('更新時間｜' + name, () => assert.deepEqual(S.freshness(iso, NOW), { text, stale }));
}

test('導覽列｜三頁都在，順序固定', () => {
  assert.deepEqual(S.PAGES.map((p) => p.file), ['index.html', 'cheer.html', 'listen.html']);
});

test('導覽列｜目前頁面判斷；資料夾根目錄視為第一頁', () => {
  assert.equal(S.currentPage('/repo/dashboard/cheer.html'), 'cheer.html');
  assert.equal(S.currentPage('/repo/dashboard/'), 'index.html');
  assert.equal(S.currentPage('/repo/dashboard/unknown.html'), 'index.html');
});

test('導流入口｜每頁頁尾都導到連結頁的 Podcast 與專欄區塊', () => {
  assert.deepEqual(S.GATEWAY.map((g) => g.href), ['listen.html#podcast', 'listen.html#columns']);
});
