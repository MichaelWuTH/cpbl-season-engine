/*
 * 三頁共用：導覽列、頁尾導流入口、資料更新時間。
 * 瀏覽器（<script>，掛在 globalThis.VBGSite，載入後自動畫導覽列與頁尾）與 Node（require，只用純函數）共用。
 *
 * 頁面用法：
 *   <nav id="sitenav"></nav> ……內容…… <footer class="site" id="sitefooter"></footer>
 *   <script src="shared/site.js"></script>
 *   需要顯示資料更新時間的頁面呼叫 VBGSite.setUpdated('2026-12-01T03:00:00Z')。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.VBGSite = api;
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', api.mount);
      else api.mount();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PAGES = [
    { file: 'index.html', label: '季後賽機率' },
    { file: 'cheer.html', label: '啦啦隊影片排行' },
    { file: 'listen.html', label: 'Podcast 與專欄' },
  ];
  // 導流入口：每頁頁尾都有；外部平台網址只放在連結頁（listen.html），這裡一律先導到連結頁
  const GATEWAY = [
    { href: 'listen.html#podcast', label: '聽 VBG Podcast', primary: true },
    { href: 'listen.html#columns', label: '讀運動視界專欄' },
  ];
  const STALE_DAYS = 3;
  const DAY = 864e5;

  /** 目前頁面對應的導覽項目；不認得的檔名（例如資料夾根目錄 /）視為第一頁。 */
  function currentPage(pathname) {
    const file = String(pathname || '').split('/').pop() || 'index.html';
    return PAGES.some((p) => p.file === file) ? file : 'index.html';
  }

  /** 資料更新時間的顯示文字與是否過期（超過 3 天未成功更新 → stale，畫面改紅字）。 */
  function freshness(updatedIso, now) {
    if (!updatedIso) return { text: '資料更新時間：尚未成功更新', stale: true };
    const t = Date.parse(updatedIso);
    if (Number.isNaN(t)) return { text: '資料更新時間：格式無法辨識', stale: true };
    const nowMs = now instanceof Date ? now.getTime() : Number(now);
    const stale = nowMs - t > STALE_DAYS * DAY;
    // 一律以台北時間顯示
    const d = new Date(t + 8 * 3600e3);
    const p2 = (n) => String(n).padStart(2, '0');
    const text = '資料更新時間：' + d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + '（台北）' + (stale ? '，已超過 ' + STALE_DAYS + ' 天未更新' : '');
    return { text, stale };
  }

  function h(tag, attrs, text) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function gatewayLinks() {
    const box = h('div', { class: 'gateway' });
    GATEWAY.forEach((g) => box.appendChild(h('a', { class: 'btn' + (g.primary ? ' primary' : ''), href: g.href }, g.label)));
    return box;
  }

  function mount() {
    const cur = currentPage(location.pathname);
    const nav = document.getElementById('sitenav');
    if (nav) {
      nav.className = 'sitenav';
      nav.setAttribute('aria-label', '網站導覽');
      const inner = h('div', { class: 'in' });
      inner.appendChild(h('span', { class: 'brand' }, 'VBG｜中職生態系'));
      PAGES.forEach((p) => {
        const a = h('a', { class: 'tab', href: p.file }, p.label);
        if (p.file === cur) a.setAttribute('aria-current', 'page');
        inner.appendChild(a);
      });
      nav.replaceChildren(inner);
    }
    const foot = document.getElementById('sitefooter');
    if (foot && !foot.querySelector('.gateway')) {
      const top = document.createDocumentFragment();
      top.appendChild(h('p', { class: 'pitch' }, '數據聊完了，來聽我們怎麼看'));
      top.appendChild(gatewayLinks());
      foot.prepend(top);
      if (!foot.querySelector('#updated')) foot.appendChild(h('p', { class: 'caption', id: 'updated' }));
    }
  }

  /** 頁面拿到資料後呼叫，標示最後一次成功抓取的時間。 */
  function setUpdated(updatedIso) {
    const n = document.getElementById('updated');
    if (!n) return;
    const f = freshness(updatedIso, Date.now());
    n.textContent = f.text;
    n.classList.toggle('stale', f.stale);
  }

  return { PAGES, GATEWAY, STALE_DAYS, currentPage, freshness, mount, setUpdated, gatewayLinks };
});
