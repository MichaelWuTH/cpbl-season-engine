/*
 * 中職生態系｜內容頁 — 啦啦隊影片的篩選與排序（純函數，不碰網路）。
 * 抓取腳本（Node）產生排行資料時用；排行頁（瀏覽器，掛在 globalThis.CheerRank）做隊伍篩選時也用同一份。
 *
 * 規則（內容頁規格書 C03、C04、C07、C09）：
 * - 頻道設定有啦啦隊播放清單 → 只認清單；沒有清單 → 認標題關鍵字或任一隊成員名字（不分大小寫）。兩種都套排除清單。
 * - 成員名字放在設定檔 members（每年依各隊陣容更新）；聯盟頻道也用它分隊。
 * - 候選範圍：上架滿 minDays 天、且不超過 maxDays 天（兩端都含）。
 * - 排序：日均觀看＝觀看數 ÷ 上架天數（實際經過時間，不取整）；同分時總觀看多者在前，再同分依影片 ID。
 * - 中職官方頻道（team 為 null）的影片：標題含某隊啦啦隊名就分到該隊，否則歸聯盟類；聯盟類只出現在總榜。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CheerRank = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LEAGUE = '聯盟';
  const DAY = 864e5;
  const DEFAULT_WINDOW = { minDays: 3, maxDays: 90 };
  const DEFAULT_LIMIT = 20;

  const lower = (s) => String(s || '').toLowerCase();
  const hasAny = (title, words) => {
    const t = lower(title);
    return (words || []).some((w) => w && t.includes(lower(w)));
  };

  /** 這支影片算哪一隊的啦啦隊影片；不是啦啦隊影片回傳 null。 */
  function classify(video, cfg) {
    const ch = (cfg.channels || []).find((c) => c.channelId === video.channelId);
    if (!ch) return null;
    const ex = cfg.exclude || {};
    if ((ex.videoIds || []).includes(video.id) || hasAny(video.title, ex.titleKeywords)) return null;
    const members = cfg.members || {};
    const allMembers = [].concat(...Object.values(members));
    const lists = ch.playlists || [];
    const picked = lists.length
      ? (video.playlists || []).some((p) => lists.includes(p))
      : hasAny(video.title, ch.keywords) || hasAny(video.title, allMembers);
    if (!picked) return null;
    if (ch.team) return ch.team;
    const aliases = cfg.teamAliases || {};
    const teams = Array.from(new Set(Object.keys(aliases).concat(Object.keys(members))));
    const hit = teams.find((team) => hasAny(video.title, (aliases[team] || []).concat(members[team] || [])));
    return hit || LEAGUE;
  }

  function ageDays(publishedAt, now) {
    const t = Date.parse(publishedAt);
    return Number.isNaN(t) ? NaN : (Number(now) - t) / DAY;
  }

  /** 是否在候選範圍內（上架滿 minDays 天、且不超過 maxDays 天）。 */
  function inWindow(publishedAt, now, win) {
    const w = Object.assign({}, DEFAULT_WINDOW, win);
    const d = ageDays(publishedAt, now);
    return d >= w.minDays && d <= w.maxDays;
  }

  /** 日均觀看＝觀看數 ÷ 上架天數；觀看數缺漏（頻道隱藏）視為 0。 */
  function dailyViews(views, publishedAt, now) {
    const n = Number(views);
    const d = ageDays(publishedAt, now);
    if (!Number.isFinite(n) || !(d > 0)) return 0;
    return n / d;
  }

  /** 全部符合條件的影片，依日均觀看排好（不截斷，前端篩選隊伍後再取前 N 名）。不改動輸入。 */
  function buildRanking(videos, cfg, now) {
    const out = [];
    for (const video of videos || []) {
      const team = classify(video, cfg);
      if (team === null || !inWindow(video.publishedAt, now, cfg.window)) continue;
      out.push(Object.assign({}, video, {
        team,
        views: Number(video.views) || 0,
        days: ageDays(video.publishedAt, now),
        dailyViews: dailyViews(video.views, video.publishedAt, now),
      }));
    }
    out.sort((a, b) => b.dailyViews - a.dailyViews || b.views - a.views || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return out;
  }

  /** 總榜（不給 team）或單一隊伍的前 N 名，名次從 1 起算。聯盟類只出現在總榜；sort='views' 依總觀看數排序。 */
  function top(ranked, opts) {
    const o = opts || {};
    const limit = o.limit || DEFAULT_LIMIT;
    const pool = o.team ? ranked.filter((r) => r.team === o.team && r.team !== LEAGUE) : ranked.slice();
    if (o.sort === 'views') {
      pool.sort((a, b) =>
        (Number(b.views) || 0) - (Number(a.views) || 0) ||
        (Number(b.dailyViews) || 0) - (Number(a.dailyViews) || 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
    }
    return pool.slice(0, limit).map((r, i) => Object.assign({}, r, { rank: i + 1 }));
  }

  return { LEAGUE, DEFAULT_WINDOW, DEFAULT_LIMIT, classify, inWindow, dailyViews, buildRanking, top };
});
