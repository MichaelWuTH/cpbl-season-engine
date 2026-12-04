# 交接：切片 7 第一頁公開版只發布計算結果（給 Antigravity）

2026-12-05 · 交接方：Claude Code · 做完後交回 Claude Code 驗收

**不要執行任何終端機指令**（包含 npm、node、git）。產生結果檔、測試、建置、推送都由 Claude Code 做。只能新增或修改下表的檔案：

| 工作 | 檔案 | 可以做什麼 |
| --- | --- | --- |
| A. 匯出公開結果 | `tools/export-playoff.js` | 新增 |
| A. | `package.json` | `scripts` 只新增 `"export:playoff": "node tools/export-playoff.js"` |
| B. 公開版設定 | `dashboard/data/config.public.js` | 改 |
| C. 第一頁讀結果檔 | `dashboard/index.html` | 改 |

背景：官網逐場資料（`data/`）依使用守則不轉貼。做法是在本機用和瀏覽器完全相同的設定算一次，只把計算結果寫成 `dashboard/data/playoff.json` 發布。計算用固定亂數種子，同樣的資料一定得到同樣的結果。

---

## A. `tools/export-playoff.js`

`tests/export-playoff.test.js` 已寫好 7 個測試，`tests/build-site.test.js` 也改了 2 個測試；這些目前都失敗，請讓它們全部通過，既有測試不能壞。

**匯出（給測試用）**：`VERSION`（數字 `1`）與 `toPublic(result, data, opts, season, nowIso)`，規則：

- 回傳 `{ version, generatedAt, season, firstDate, lastDate, playedCount, opts, curve, backtest }`，不多不少。
- `firstDate`、`lastDate`、`playedCount`：取 `data.games` 中 `played` 為真的場次（原本順序）的第一場日期、最後一場日期與場數。
- `opts`：`{ k, nSims, everyDays, nGameSims, nSeasonSims, prevGames }`；`prevGames` 是 `opts.prev ? opts.prev.games : null`。
- `backtest`：`{ n, bs: { engine, A, B }, pass }`；三個 Brier 四捨五入到小數 4 位；**不放 `rows`**。
- `curve`：`{ teams, points }`；每個 point 只留 `{ date, played, remaining, record, teams }`，`record` 每隊只留 `{ w, l, t }`，`teams` 每隊只留 `{ team, playoff, direct }`，兩個機率四捨五入到小數 4 位（用 `Math.round(x * 1e4) / 1e4`）。
- 不修改任何輸入。

**直接執行時**（`require.main === module`）：

1. 讀 `config/playoff-2026.json` 得到季後賽設定 `cfg`，賽季 `season = cfg.season`。
2. 讀 `data/<season>/` 的 `games.csv`、`batting.csv`、`pitching.csv`（讀法比照 `tools/run-backtest.js` 的 `loadCsvDir`：去掉開頭 BOM，用 `B.parseCsv`；檔案不存在就丟出中文錯誤）。`data/<season-1>/games.csv` 存在時也讀前一季，`prev = B.seasonSummary(B.normalize(前一季))`，否則 `prev = null`。
3. 從 `dashboard/data/config.js` 用正規表示式 `/\bk:\s*(\d+)/` 讀出 `k`（與瀏覽器用的相同）；讀不到就丟出錯誤。
4. `opts = { k, nSims: 2000, everyDays: 7, nGameSims: 800, nSeasonSims: 10000, prev }`（與 `index.html` 完全相同）。
5. `const data = B.normalize(raw); const R = B.analyze(data, cfg, opts);`
6. `toPublic(R, data, opts, season, new Date().toISOString())`，以 `JSON.stringify(x, null, 1)` 寫到 `dashboard/data/playoff.json`（先寫暫存檔再 `rename`）。
7. 印出：資料期間、場數、Brier、各隊最後一點的季後賽機率，以及輸出檔大小。

`B = require('../engine/backtest.js')`。只用 Node 內建模組。

## B. `dashboard/data/config.public.js`

```js
// 公開網站用的第一頁設定（tools/build-site.js 會拿它取代 config.js）。原始逐場資料不轉貼，只讀本機算好的結果檔。
window.CPBL_CONFIG = { resultJson: 'data/playoff.json' };
```

## C. `dashboard/index.html`

- 拿掉切片 6 加的 `comingSoon` 分支與 `#coming-soon` 狀態卡（不再使用）。
- 新增「結果檔模式」：`CONFIG.resultJson` 有值時：
  - `file://` 時比照現有方式顯示白話提示。
  - `fetch(CONFIG.resultJson, { cache: 'no-cache' })`；HTTP 失敗、JSON 解析失敗、`version !== 1` 或 `curve.points` 不是非空陣列，都走現有的錯誤路徑（頁首「資料讀取或計算失敗」＋中文原因）。
  - 不載入逐場資料、不跑模擬、不讀寫 localStorage、不顯示進度條與示範資料提示。
  - `R = { curve: json.curve, backtest: json.backtest }`，其後沿用現有的 `renderStatic` 與 `render` 畫面。
- 為了讓兩種模式共用畫面，把 `render`、`renderStatic` 對 `DATA` 與 `opts.prev` 的依賴改成一個 `META` 物件與 `opts.prevGames`：
  - `META = { firstDate, lastDate, playedCount }`。本機模式由 `DATA.games` 的已完賽場次算出；結果檔模式直接取 JSON 的同名欄位。
  - `render` 裡的 `endDate` 改用 `META.lastDate`；`renderStatic` 裡的 `played[0].date`、`played.length`、最後一場日期改用 `META`。
  - `opts` 在結果檔模式用 `json.opts`；兩種模式都以 `opts.prevGames`（數字或 `null`）判斷與顯示前一季場數。本機模式把 `prev ? prev.games : null` 放進 `opts.prevGames`。
- 結果檔模式的頁尾資料來源文字：「資料來源：中華職棒大聯盟官網逐場成績看板，僅用於計算；網站只公開計算結果，不轉貼原始表格。計算於 <generatedAt 的台北日期 YYYY-MM-DD>，資料更新至 <lastDate>。」
- 本機模式（`sheetCsv` 有值）與示範模式的畫面與數字要和現在完全一樣。
- 和現在一樣，第一頁不呼叫 `VBGSite.setUpdated`。

## 交付時請附

1. 新增／修改了哪些檔，`export-playoff.js` 請貼全文，`index.html` 請說明改了哪些函式。
2. 需要執行才能確認的項目，寫預期行為並標明「未實測」。
3. 你做了、但這份說明沒寫到的決定。
