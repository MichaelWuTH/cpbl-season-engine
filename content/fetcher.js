/*
 * 中職生態系｜內容頁 — 抓取與失敗處理（內容頁規格書 C02、C06、C10、C13）。
 * 網路呼叫一律經由傳進來的 api.get(endpoint, params)，方便用假 API 測試；這個檔本身不讀金鑰、不碰檔案。
 *
 * 失敗規則：
 * - 全部頻道都失敗（API 錯誤、配額用完）→ 不寫入，網站照常顯示舊資料。
 * - 部分頻道失敗 → 成功的照常更新，失敗的那隊沿用舊資料，錯誤訊息寫明是哪個頻道。
 * - RSS 壞掉 → parseRss 丟錯，由呼叫端沿用舊清單。
 */
'use strict';
const C = require('./cheer.js');

const DAY = 864e5;
const BATCH = 50;

const uploadsPlaylist = (channelId) => 'UU' + channelId.slice(2);
const ageDays = (iso, now) => (Number(now) - Date.parse(iso)) / DAY;

async function* pages(api, playlistId) {
  let pageToken;
  do {
    const res = await api.get('playlistItems', { part: 'snippet,contentDetails', playlistId, maxResults: BATCH, pageToken });
    yield res.items || [];
    pageToken = res.nextPageToken;
  } while (pageToken);
}

const videoIdOf = (it) => (it.contentDetails && it.contentDetails.videoId) || (it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId);
const publishedOf = (it) => (it.contentDetails && it.contentDetails.videoPublishedAt) || (it.snippet && it.snippet.publishedAt);

/** 一個頻道近 maxDays 天的上傳影片（含觀看數、可否嵌入、屬於哪些啦啦隊清單）。任何呼叫失敗就整個頻道丟錯。 */
async function fetchChannel(api, channel, now, win) {
  const maxDays = Object.assign({}, C.DEFAULT_WINDOW, win).maxDays;
  const found = [];
  // 上傳清單由新到舊；一頁裡出現超過 maxDays 的影片，就不再翻下一頁
  for await (const items of pages(api, uploadsPlaylist(channel.channelId))) {
    let reachedOld = false;
    for (const it of items) {
      const publishedAt = publishedOf(it);
      if (!publishedAt) continue; // 私人或已刪除的影片沒有上架時間
      if (ageDays(publishedAt, now) > maxDays) { reachedOld = true; continue; }
      found.push({ id: videoIdOf(it), title: (it.snippet && it.snippet.title) || '', publishedAt });
    }
    if (reachedOld) break;
  }

  const inList = new Map();
  for (const pl of channel.playlists || []) {
    for await (const items of pages(api, pl)) {
      for (const it of items) {
        const id = videoIdOf(it);
        if (!inList.has(id)) inList.set(id, []);
        inList.get(id).push(pl);
      }
    }
  }

  const stats = new Map();
  for (let i = 0; i < found.length; i += BATCH) {
    const ids = found.slice(i, i + BATCH).map((x) => x.id);
    const res = await api.get('videos', { part: 'statistics,status', id: ids.join(','), maxResults: BATCH });
    for (const it of res.items || []) stats.set(it.id, it);
  }

  return found
    .filter((x) => stats.has(x.id)) // 查不到統計的是私人或已刪除影片
    .map((x) => {
      const s = stats.get(x.id);
      return {
        id: x.id,
        channelId: channel.channelId,
        title: x.title,
        publishedAt: x.publishedAt,
        views: Number(s.statistics && s.statistics.viewCount) || 0,
        embeddable: !(s.status && s.status.embeddable === false),
        playlists: inList.get(x.id) || [],
      };
    });
}

/**
 * 舊資料＋這次每個頻道的結果（{channel, videos} 或 {channel, error}）→ 要不要寫入、寫什麼。純函數，不改動輸入。
 * 回傳 { write, data, errors }；data 為 { updatedAt, channels, videos, ranking }。
 */
function merge(prev, results, cfg, now) {
  const nowIso = new Date(now).toISOString();
  const errors = results
    .filter((r) => r.error)
    .map((r) => (r.channel.name || r.channel.channelId) + '（' + r.channel.channelId + '）：' + (r.error && r.error.message ? r.error.message : String(r.error)));
  if (results.every((r) => r.error)) return { write: false, data: null, errors };

  const prevChannels = (prev && prev.channels) || {};
  const prevVideos = (prev && prev.videos) || [];
  const channels = {};
  const videos = [];
  for (const r of results) {
    const id = r.channel.channelId;
    if (r.error) {
      channels[id] = { ok: false, updatedAt: (prevChannels[id] && prevChannels[id].updatedAt) || null };
      for (const v of prevVideos) if (v.channelId === id) videos.push(Object.assign({}, v));
    } else {
      channels[id] = { ok: true, updatedAt: nowIso };
      // 只存啦啦隊影片：資料檔每天 commit，存全部上傳會讓 repo 一直變大
      for (const v of r.videos) if (C.classify(v, cfg) !== null) videos.push(Object.assign({}, v));
    }
  }
  const nameOf = Object.fromEntries(results.map((r) => [r.channel.channelId, r.channel.name || r.channel.channelId]));
  const ranking = C.buildRanking(videos, cfg, now).map((v) => ({
    id: v.id, channelId: v.channelId, channelName: nameOf[v.channelId] || v.channelId, team: v.team, title: v.title, publishedAt: v.publishedAt,
    views: v.views, dailyViews: v.dailyViews, embeddable: v.embeddable,
  }));
  return { write: true, data: { updatedAt: nowIso, channels, videos, ranking }, errors };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function text(s) {
  const m = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
  if (m) return m[1].trim();
  return s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENTITIES[e]).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).trim();
}
const tag = (xml, name) => { const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>').exec(xml); return m ? text(m[1]) : ''; };

/** Podcast RSS → 最新 n 集 [{title, link, date(台北日期)}]。不是 RSS 或沒有任何一集就丟錯。 */
function parseRss(xml, n) {
  if (!/<rss[\s>]/.test(String(xml))) throw new Error('RSS 格式錯誤：內容不是 RSS');
  const items = String(xml).match(/<item[\s>][\s\S]*?<\/item>/g) || [];
  if (!items.length) throw new Error('RSS 沒有任何一集');
  return items.slice(0, n).map((it) => {
    const t = Date.parse(tag(it, 'pubDate'));
    return {
      title: tag(it, 'title'),
      link: tag(it, 'link'),
      date: Number.isNaN(t) ? '' : new Date(t + 8 * 3600e3).toISOString().slice(0, 10),
    };
  });
}

module.exports = { uploadsPlaylist, fetchChannel, merge, parseRss };
