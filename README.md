# 中職生態系｜賽季引擎 v1

規格見同資料夾的《中職生態系｜賽季引擎 v1 規格書.docx》。

## 內容

| 路徑 | 用途 |
| --- | --- |
| `engine/engine.js` | 引擎核心：球員能力表、打席合成、單場模擬、剩餘賽季模擬、季後賽資格。瀏覽器與 Node 共用 |
| `engine/backtest.js` | 逐場重建（只讀比賽日以前的資料）、兩條基準線、Brier、挑 k、季後賽曲線、對帳 |
| `config/playoff-2026.json` | 季後賽資格設定（引擎讀設定，不寫死） |
| `tests/engine.test.js` | 規格書測試清單 |
| `tools/run-backtest.js` | 回測指令：挑 k、出報告、產生儀表板設定 |
| `tools/synthetic.js` | 虛構的合成賽季（測試與示範用） |
| `apps-script/Code.gs` | 資料管線：官網逐場看板 → Google Sheet、每日更新、對帳 |
| `dashboard/index.html` | 儀表板第一頁：各隊季後賽機率曲線＋回測結果 |

## 指令

```bash
npm test
```

```bash
npm run demo
```

```bash
npm run backtest
```

`npm run backtest` 讀 `data/games.csv`、`data/batting.csv`、`data/pitching.csv`（Google Sheet 三個分頁各匯出一份）。

儀表板用任何靜態伺服器開 `dashboard/index.html`（例如在本資料夾執行 `python -m http.server 8765`，再開 `http://localhost:8765/dashboard/`）。

## 資料格式（Google Sheet 三個分頁）

- `games`：sno, date, home, away, homeScore, awayScore, park（尚未開打的場次比分留空，會被當成剩餘賽程）
- `batting`：sno, team, pid, name, order, AB, H, 2B, 3B, HR, BB, IBB, HBP, SO, SH, SF（同隊同棒次第一位出現者視為先發）
- `pitching`：sno, team, pid, name, seq, BF, H, HR, BB, IBB, HBP, SO, OUTS（seq 最小者為先發）

## 取得資料（瀏覽器匯出）

官網會擋非瀏覽器的請求（Apps Script 與 curl 都回 404），所以資料改由瀏覽器匯出：

1. 在 Chrome 開任一場成績看板，F12 → Console，貼上 `tools/browser-export.js` 全文，輸入場次範圍。
2. 把下載的 `cpbl-2026-A-xxx-yyy.json` 放進 `data/raw/`。
3. `node tools/import-live.js` 產生 `data/*.csv`（會列出還缺哪些場次）。
4. `npm run backtest` 取得驗收結果與 k。

`apps-script/Code.gs` 保留：欄位對應與單場自我檢查由匯入工具共用；官網若開放，自動抓取可直接恢復。
