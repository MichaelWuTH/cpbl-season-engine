'use strict';
// 內容頁規格書 DoD 3（失敗測試）＋抓取流程。用假的 API，不連網路；先寫測試再寫程式。
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../content/fetcher.js');

const NOW = Date.parse('2026-12-01T00:00:00Z');
const DAY = 864e5;
const ago = (d) => new Date(NOW - d * DAY).toISOString();

const CFG = {
  window: { minDays: 3, maxDays: 90 },
  channels: [
    { channelId: 'UC_A', name: '甲隊頻道', team: '甲隊', playlists: [], keywords: ['甲女孩'] },
    { channelId: 'UC_B', name: '乙隊頻道', team: '乙隊', playlists: ['PL_B_CHEER'], keywords: [] },
  ],
  teamAliases: {}, members: {}, exclude: { videoIds: [], titleKeywords: [] },
};

/**
 * 假 API：uploads[channelId] = [{id, title, publishedAt}, ...]（新到舊），每頁 pageSize 支；
 * playlists[playlistId] = [videoId...]；stats[videoId] = { views, embeddable }。
 * fail = { channelId: Error } 讓該頻道的任何呼叫丟錯；calls 紀錄每次呼叫。
 */
function fakeApi({ uploads = {}, playlists = {}, stats = {}, fail = {}, pageSize = 2 } = {}) {
  const calls = [];
  const ownerOf = (pl) => Object.keys(uploads).find((ch) => 'UU' + ch.slice(2) === pl);
  return {
    calls,
    async get(endpoint, params) {
      calls.push({ endpoint, params });
      if (endpoint === 'playlistItems') {
        const ch = ownerOf(params.playlistId);
        if (ch && fail[ch]) throw fail[ch];
        const list = ch ? uploads[ch] : (playlists[params.playlistId] || []).map((id) => ({ id }));
        const start = Number(params.pageToken || 0);
        const page = list.slice(start, start + pageSize);
        return {
          items: page.map((x) => ({ snippet: { title: x.title, publishedAt: x.publishedAt, resourceId: { videoId: x.id } }, contentDetails: { videoId: x.id, videoPublishedAt: x.publishedAt } })),
          nextPageToken: start + pageSize < list.length ? String(start + pageSize) : undefined,
        };
      }
      if (endpoint === 'videos') {
        const ids = params.id.split(',');
        assert.ok(ids.length <= 50, 'videos.list 一次最多 50 支');
        return { items: ids.filter((id) => stats[id]).map((id) => ({ id, statistics: { viewCount: String(stats[id].views) }, status: { embeddable: stats[id].embeddable !== false } })) };
      }
      throw new Error('unknown endpoint ' + endpoint);
    },
  };
}

test('抓取｜依上架日分頁往回抓，超過 90 天就停，不多花配額', async () => {
  const api = fakeApi({
    uploads: { UC_A: [
      { id: 'a1', title: '甲女孩 開場舞', publishedAt: ago(5) },
      { id: 'a2', title: '賽後訪問', publishedAt: ago(30) },
      { id: 'a3', title: '甲女孩', publishedAt: ago(80) },
      { id: 'a4', title: '舊片', publishedAt: ago(100) },
      { id: 'a5', title: '更舊', publishedAt: ago(200) },
      { id: 'a6', title: '最舊', publishedAt: ago(300) },
    ] },
    stats: { a1: { views: 500 }, a2: { views: 10 }, a3: { views: 900, embeddable: false } },
  });
  const vids = await F.fetchChannel(api, CFG.channels[0], NOW, CFG.window);
  assert.deepEqual(vids.map((x) => x.id), ['a1', 'a2', 'a3']);
  assert.equal(api.calls.filter((c) => c.endpoint === 'playlistItems').length, 2, '第 2 頁看到 100 天的影片就停，不抓第 3 頁');
  assert.deepEqual(vids[2], { id: 'a3', channelId: 'UC_A', title: '甲女孩', publishedAt: ago(80), views: 900, embeddable: false, playlists: [] });
});

test('抓取｜觀看數查詢每 50 支一批', async () => {
  const list = Array.from({ length: 60 }, (_, i) => ({ id: 'v' + i, title: 't', publishedAt: ago(10) }));
  const stats = Object.fromEntries(list.map((x) => [x.id, { views: 1 }]));
  const api = fakeApi({ uploads: { UC_A: list }, stats, pageSize: 50 });
  const vids = await F.fetchChannel(api, CFG.channels[0], NOW, CFG.window);
  assert.equal(vids.length, 60);
  assert.equal(api.calls.filter((c) => c.endpoint === 'videos').length, 2);
});

test('抓取｜頻道有啦啦隊播放清單時，標記影片屬於哪些清單', async () => {
  const api = fakeApi({
    uploads: { UC_B: [{ id: 'b1', title: '開場', publishedAt: ago(5) }, { id: 'b2', title: '訪問', publishedAt: ago(6) }] },
    playlists: { PL_B_CHEER: ['b1', 'old_video'] },
    stats: { b1: { views: 1 }, b2: { views: 1 } },
  });
  const vids = await F.fetchChannel(api, CFG.channels[1], NOW, CFG.window);
  assert.deepEqual(vids.map((x) => [x.id, x.playlists]), [['b1', ['PL_B_CHEER']], ['b2', []]]);
});

/* DoD 3：失敗處理。merge 是純函數：舊資料＋這次每個頻道的結果 → 要寫入的新資料 */
const PREV = {
  updatedAt: ago(1),
  channels: { UC_A: { ok: true, updatedAt: ago(1) }, UC_B: { ok: true, updatedAt: ago(1) } },
  videos: [
    { id: 'oldA', channelId: 'UC_A', title: '甲女孩 舊', publishedAt: ago(20), views: 100, embeddable: true, playlists: [] },
    { id: 'oldB', channelId: 'UC_B', title: '乙 舊', publishedAt: ago(20), views: 100, embeddable: true, playlists: ['PL_B_CHEER'] },
  ],
};
const newA = { id: 'newA', channelId: 'UC_A', title: '甲女孩 新', publishedAt: ago(4), views: 800, embeddable: true, playlists: [] };
const newB = { id: 'newB', channelId: 'UC_B', title: '乙 新', publishedAt: ago(4), views: 400, embeddable: true, playlists: ['PL_B_CHEER'] };

test('失敗｜全部成功：寫入新資料，更新時間改為現在', () => {
  const r = F.merge(PREV, [{ channel: CFG.channels[0], videos: [newA] }, { channel: CFG.channels[1], videos: [newB] }], CFG, NOW);
  assert.equal(r.write, true);
  assert.deepEqual(r.errors, []);
  assert.equal(r.data.updatedAt, new Date(NOW).toISOString());
  assert.deepEqual(r.data.videos.map((x) => x.id), ['newA', 'newB']);
  assert.deepEqual(r.data.ranking.map((x) => [x.id, x.team, x.dailyViews]), [['newA', '甲隊', 200], ['newB', '乙隊', 100]]); // 800/4、400/4
});

test('失敗｜單一頻道失敗：其他頻道照常更新，失敗的那隊沿用舊資料，錯誤寫明是哪個頻道', () => {
  const r = F.merge(PREV, [{ channel: CFG.channels[0], videos: [newA] }, { channel: CFG.channels[1], error: new Error('playlistNotFound') }], CFG, NOW);
  assert.equal(r.write, true);
  assert.deepEqual(r.data.videos.map((x) => x.id), ['newA', 'oldB']);
  assert.equal(r.data.channels.UC_B.ok, false);
  assert.equal(r.data.channels.UC_B.updatedAt, PREV.channels.UC_B.updatedAt, '失敗頻道保留上次成功時間');
  assert.equal(r.data.channels.UC_A.updatedAt, new Date(NOW).toISOString());
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /乙隊頻道.*UC_B.*playlistNotFound/);
});

test('失敗｜API 錯誤或配額用完（全部頻道都失敗）：不寫入，網站照常顯示舊資料', () => {
  const quota = new Error('quotaExceeded');
  const r = F.merge(PREV, [{ channel: CFG.channels[0], error: quota }, { channel: CFG.channels[1], error: quota }], CFG, NOW);
  assert.equal(r.write, false);
  assert.equal(r.data, null);
  assert.equal(r.errors.length, 2);
});

test('失敗｜第一次跑就有頻道失敗（沒有舊資料）：照樣寫入成功的頻道，失敗的那隊沒有影片', () => {
  const r = F.merge(null, [{ channel: CFG.channels[0], videos: [newA] }, { channel: CFG.channels[1], error: new Error('x') }], CFG, NOW);
  assert.equal(r.write, true);
  assert.deepEqual(r.data.videos.map((x) => x.id), ['newA']);
  assert.deepEqual(r.data.channels.UC_B, { ok: false, updatedAt: null });
});

test('寫入｜只存啦啦隊影片，非啦啦隊影片不進資料檔（每天 commit 不讓 repo 變肥）', () => {
  const other = { id: 'talk', channelId: 'UC_A', title: '賽後訪問', publishedAt: ago(4), views: 9999, embeddable: true, playlists: [] };
  const r = F.merge(null, [{ channel: CFG.channels[0], videos: [newA, other] }, { channel: CFG.channels[1], videos: [newB] }], CFG, NOW);
  assert.deepEqual(r.data.videos.map((x) => x.id), ['newA', 'newB']);
});

test('失敗｜不改動舊資料物件', () => {
  const snap = JSON.stringify(PREV);
  F.merge(PREV, [{ channel: CFG.channels[0], error: new Error('x') }, { channel: CFG.channels[1], videos: [newB] }], CFG, NOW);
  assert.equal(JSON.stringify(PREV), snap);
});

/* Podcast RSS：解析最新 N 集；壞掉時丟錯，由呼叫端沿用舊清單 */
const RSS = `<?xml version="1.0"?><rss><channel><title>節目</title>
<item><title><![CDATA[EP2 第二集 & 標題]]></title><link>https://x/ep2</link><pubDate>Fri, 27 Nov 2026 10:00:00 GMT</pubDate></item>
<item><title>EP1 第一集</title><link>https://x/ep1</link><pubDate>Fri, 20 Nov 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;

test('RSS｜解析最新幾集：標題（含 CDATA）、連結、日期', () => {
  assert.deepEqual(F.parseRss(RSS, 5), [
    { title: 'EP2 第二集 & 標題', link: 'https://x/ep2', date: '2026-11-27' },
    { title: 'EP1 第一集', link: 'https://x/ep1', date: '2026-11-20' },
  ]);
  assert.equal(F.parseRss(RSS, 1).length, 1);
});

test('RSS｜內容不是 RSS 或沒有任何一集：丟錯（呼叫端沿用舊清單並通知）', () => {
  assert.throws(() => F.parseRss('<html>503</html>', 5), /RSS/);
  assert.throws(() => F.parseRss('<rss><channel></channel></rss>', 5), /RSS/);
});
