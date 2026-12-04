# 交接：切片 6 每日排程與 GitHub Pages 部署（給 Antigravity）

2026-12-04 · 交接方：Claude Code · 做完後交回 Claude Code 驗收

**不要執行任何終端機指令**（包含 npm、git），測試、建置與推送由 Claude Code 做。只能新增或修改下表的檔案：

| 工作 | 檔案 | 可以做什麼 |
| --- | --- | --- |
| A. 建置網站 | `tools/build-site.js` | 新增 |
| A. | `package.json` | `scripts` 只新增 `"build": "node tools/build-site.js"` |
| A. | `.gitignore` | 只新增一行 `/_site/` |
| B. 第一頁公開版設定 | `dashboard/data/config.public.js` | 新增 |
| C. 第一頁「整理中」 | `dashboard/index.html` | 只加 `comingSoon` 分支 |
| D. 每日排程 | `.github/workflows/daily.yml` | 新增 |

背景：repo `MichaelWuTH/cpbl-season-engine` 是公開的。第一頁讀的官網逐場 CSV（`data/`）依使用守則不轉貼，所以公開網站上的第一頁先顯示「整理中」，之後另開切片只發布計算結果。

---

## A. `tools/build-site.js`

`tests/build-site.test.js` 已寫好 5 個測試（目前失敗），請讓它們全部通過，既有測試不能壞。

- 匯出 `build(outDir)`；直接執行（`require.main === module`）時建置到專案根目錄的 `_site/`，並印出檔案數。
- 只用 Node 內建模組（`fs`、`path`），不加套件。
- 先整個清空 `outDir` 再建置（`fs.rmSync(outDir, { recursive: true, force: true })`）。
- 輸出內容（白名單，其他一律不放）：
  - `dashboard/` 整個資料夾，但 `dashboard/data/config.js` 改用 `dashboard/data/config.public.js` 的內容；`config.public.js` 本身不放。
  - `content/cheer.js`（`content/` 下只放這一個）。
  - `engine/engine.js`、`engine/backtest.js`。
  - `.nojekyll`（空檔）。
  - 根目錄 `index.html`：繁中、`<meta http-equiv="refresh" content="0; url=dashboard/index.html">`，內文放一個 `<a href="dashboard/index.html">` 連結給不自動跳轉的瀏覽器。
- 不放：`data/`、`tests/`、`tools/`、`reports/`、`config/`、`apps-script/`、`.env`、任何 `.md`、`.docx`、`.csv`。

## B. `dashboard/data/config.public.js`

```js
// 公開網站用的第一頁設定（tools/build-site.js 會拿它取代 config.js）。原始逐場資料不轉貼，第一頁先顯示整理中。
window.CPBL_CONFIG = { comingSoon: true };
```

## C. `dashboard/index.html` 的「整理中」

在讀資料之前檢查 `CONFIG.comingSoon === true`，是的話：

- 不讀任何資料、不跑模擬；隱藏原本的內容區塊與示範資料提示。
- 在頁首下方顯示一張狀態卡（比照 cheer.html 的 `.status-box`：12px 圓角、`--surface-tint` 底、1.5px 實線框）：
  - 標題「季後賽機率整理中」
  - 一句說明「這一頁的計算結果正在整理成可公開的版本，先看看其他內容：」
  - 兩個按鈕：「啦啦隊影片排行」→ `cheer.html`（`.btn.primary`）、「Podcast 與專欄」→ `listen.html`（`.btn`）。
- 導覽列與頁尾照常（`VBGSite` 的 mount），頁尾更新時間呼叫 `VBGSite.setUpdated(null)`。
- `comingSoon` 不存在時，第一頁行為完全不變（本機仍讀 CSV）。

## D. `.github/workflows/daily.yml`

名稱「每日更新與部署」。觸發：

- `schedule`：`cron: '0 22 * * *'`（台北時間每天 06:00）。
- `workflow_dispatch`（手動執行）。
- `push` 到 `main`（程式改了就重新部署）。

設定：`permissions: { contents: write, pages: write, id-token: write }`；`concurrency: { group: pages, cancel-in-progress: false }`。

單一 job `update`（`runs-on: ubuntu-latest`，`environment: { name: github-pages, url: ${{ steps.deploy.outputs.page_url }} }`），步驟依序：

1. `actions/checkout@v4`
2. `actions/setup-node@v4`，`node-version: 20`
3. `npm test`
4. 抓資料（`id: fetch`）：只在事件不是 `push` 時執行；`run: npm run fetch`；`env: YOUTUBE_API_KEY: ${{ secrets.YOUTUBE_API_KEY }}`；`continue-on-error: true`（部分頻道失敗時仍要把成功的部分存下來並部署）。
5. 提交資料：只在事件不是 `push` 時執行。設定 `git config user.name "github-actions[bot]"`、`user.email "41898282+github-actions[bot]@users.noreply.github.com"`；`git add dashboard/data/cheer.json dashboard/data/listen.json`；沒有變更（`git diff --cached --quiet`）就略過；有變更則 `git commit -m "每日更新內容資料 $(TZ=Asia/Taipei date +%F)"` 後 `git push`。
6. `npm run build`
7. `actions/configure-pages@v5`
8. `actions/upload-pages-artifact@v3`，`path: _site`
9. `actions/deploy-pages@v4`（`id: deploy`）
10. 最後一步：`if: steps.fetch.outcome == 'failure'` 時 `run: exit 1`，讓整個 run 標為失敗，GitHub 會寄信通知。

YAML 內的註解用繁體中文。

## 交付時請附

1. 新增／修改了哪些檔，`build-site.js` 與 `daily.yml` 請貼全文。
2. 需要執行才能確認的項目，寫預期行為並標明「未實測」。
3. 你做了、但這份說明沒寫到的決定。
