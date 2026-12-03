# 交接：切片 4 啦啦隊影片排行頁（給 Antigravity）

2026-12-03 · 交接方：Claude Code · 做完後交回 Claude Code 測試

## 你要做的事

新增 **一個檔案** `dashboard/cheer.html`：啦啦隊影片排行頁。資料已經抓好在 `dashboard/data/cheer.json`，你只負責畫面。

## 動工前先讀

1. `內容頁規格書.md`：重點是 C08（播放方式）、C09（分榜）、C12（頁面組織）、C13（失敗處理）、第 4 節「視覺」與「使用守則」、第 5 節 DoD 6、7。
2. `GLOSSARY.md`：專有名詞。
3. `dashboard/index.html`：第一頁，照它的寫法接共用檔（`<nav id="sitenav">`、`<footer class="site" id="sitefooter">`、引入 `shared/vbg.css` 與 `shared/site.js`）。
4. `dashboard/shared/vbg.css`：色彩、字型、間距、按鈕 `.btn` / `.btn.primary`、`.caption`、`.eyebrow`、`.hidden` 都在這裡。**只用這裡的變數，不要自己訂顏色或字型。**
5. `content/cheer.js`：瀏覽器載入後是 `window.CheerRank`，用 `CheerRank.top(ranking, { team })` 做總榜與隊伍篩選，不要自己重寫排序。

## 資料格式：`dashboard/data/cheer.json`

```
{
  "updatedAt": "2026-12-03T13:41:00.000Z",        // 最後一次成功抓取時間
  "channels": { "<channelId>": { "ok": true, "updatedAt": "..." } },
  "videos": [ ... ],                                // 抓取腳本自己用，頁面不要讀
  "ranking": [                                      // 已依日均觀看排好，含全部候選
    {
      "id": "B98v72Ta_vk",                          // YouTube 影片 ID
      "channelId": "UCVBlrH9PZRWtgrfcrjmXZMA",
      "channelName": "台鋼雄鷹 TSG HAWKS",           // 來源頻道，每支影片都要標
      "team": "台鋼雄鷹",                            // 六隊之一，或 "聯盟"
      "title": "【9/27賽前】Wing Stars 開場表演〈NOBODY〉",
      "publishedAt": "2026-09-27T07:41:19Z",
      "views": 924291,
      "dailyViews": 13743.38,                       // 排序依據
      "embeddable": true                            // false 時不能嵌入，改連到 YouTube
    }
  ]
}
```

六隊名稱（隊伍篩選按鈕用，順序照這個）：中信兄弟、統一7-ELEVEn獅、樂天桃猿、富邦悍將、味全龍、台鋼雄鷹。`team` 為 `"聯盟"` 的影片只出現在總榜（`CheerRank.top` 已處理）。

縮圖網址：`https://i.ytimg.com/vi/<id>/mqdefault.jpg`。
播放器網址：`https://www.youtube-nocookie.com/embed/<id>?autoplay=1&rel=0`。
YouTube 頁面：`https://www.youtube.com/watch?v=<id>`。

## 畫面需求

由上而下：

1. **頁首**：eyebrow「中職生態系｜啦啦隊影片排行」；h1 一句結論，例如「近 90 天最熱門：<第 1 名隊名>〈<標題>〉」；副標寫期間與樣本（候選幾支、排序依據是日均觀看）。
2. **隊伍篩選**：一排按鈕，「總榜」＋六隊。目前選中的用 `aria-pressed="true"` 並有明顯樣式（強調色只能用 `--stitch-red` 或 `--bat-peach`）。選擇記在網址 hash（例如 `#team=味全龍`），重新整理後保留。
3. **播放器區**（一開始隱藏）：點任一支影片後才出現，在頁內播放 iframe（16:9，寬度 100%）。**播放器旁邊或正下方固定放導流入口**：用 `VBGSite.gatewayLinks()` 產生「聽 VBG Podcast」「讀運動視界專欄」兩個按鈕。手機寬度下，播放時導流按鈕要一直看得到（例如放在播放器正下方，不要被推到很遠）。
4. **橫條圖**：目前篩選的前 20 名，以日均觀看畫水平橫條（inline SVG 或純 CSS 都可以）。橫條填色 `--stitch-red`，不用陰影、漸層、圓角。軸標與數字用 `--mono` 字型。點橫條等同點那支影片。
5. **縮圖榜單**：緊接在圖表下方，同樣前 20 名。每列：名次、縮圖、標題、來源頻道（`channelName`）、上架日期、日均觀看（四捨五入、千分位）。**只放縮圖，不預先嵌入任何播放器。**點縮圖或標題開始播放；`embeddable` 為 false 的那支改成另開新分頁連到 YouTube 頁面，並標示「在 YouTube 觀看」。
6. **頁尾**：`site.js` 會自動放導流入口；你只要在資料讀到後呼叫 `VBGSite.setUpdated(data.updatedAt)`，超過 3 天它會自己變紅字。頁尾另用 `.caption` 註明資料來源：「資料來源：7 個中職官方 YouTube 頻道（YouTube Data API），每日更新；日均觀看＝觀看數 ÷ 上架天數，只排上架 3～90 天的影片。」

## 邊界情況（一定要處理）

| 情境 | 預期 |
| --- | --- |
| 某隊在候選範圍內沒有影片（目前樂天只有 3 支，篩選後可能更少） | 顯示提示文字「這隊近 90 天沒有符合條件的影片」，並放一個切回總榜的按鈕 |
| `cheer.json` 讀不到或格式錯 | 頁首顯示錯誤訊息（`.err`），不要整頁空白；`setUpdated(null)` 讓頁尾顯示「尚未成功更新」 |
| `embeddable: false` | 不嵌入，連到 YouTube |
| 標題很長 | 最多兩行，超出用省略號，不能撐破版面 |

## 硬性限制

- **只新增 `dashboard/cheer.html`。** 不要修改 `content/`、`tools/`、`tests/`、`config/`、`engine/`、`dashboard/shared/`、`dashboard/index.html`、`dashboard/data/`。如果你認為共用檔需要改，寫在交付說明裡，不要直接改。
- 單一 HTML 檔：markup、樣式、腳本在同一檔（共用檔用 `<link>` / `<script src>` 引入）。不加任何套件、框架或建置步驟。
- 用 `fetch('data/cheer.json')` 讀資料。要用 HTTP 伺服器開，不能直接點兩下用 `file://` 開：在專案根目錄執行 `python -m http.server 8765`，開 `http://localhost:8765/dashboard/cheer.html`。
- 視覺依 design.md（已整理進 `shared/vbg.css`）：預設直角；標籤與小按鈕 4px、資料卡 12px；不用陰影、漸層、模糊；只有 bat-peach 與 stitch-red 兩個色彩動作，其餘黑白灰；淺色與深色模式都要正常。
- 手機寬度 360 / 390 / 412px 都**不能出現橫向捲動**。
- 繁體中文介面。

## 你自己先確認（交付前）

- [ ] `npm test` 仍然 87 個全過（你不該動到任何測試對象）。
- [ ] 總榜 20 列、橫條圖 20 條，第 1 名與 `cheer.json` 的 `ranking[0]` 相同。
- [ ] 切到每一隊都正常；切到一支影片都沒有的情況會顯示提示與回總榜按鈕（可以暫時把 hash 改成 `#team=不存在的隊` 測）。
- [ ] 點影片：頁內播放，導流按鈕看得到；點另一支會換片，不會疊兩個播放器。
- [ ] 360px 寬沒有橫向捲動；深色模式文字看得清楚。
- [ ] 網頁原始碼裡沒有任何 API 金鑰（本來就不需要）。

## 交付時請附

1. 改了哪些檔（應該只有 `dashboard/cheer.html`）。
2. 上面檢查清單每一項的結果。
3. 你做了、但這份說明沒寫到的決定。
4. 你覺得共用檔需要改的地方（如果有）。

交回後由 Claude Code 做驗收：跑測試、檢查限制有沒有被違反、手機寬度與深色模式截圖、對照規格書 DoD 6、7。
