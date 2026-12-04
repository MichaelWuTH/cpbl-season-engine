# 交接：切片 5 Podcast 與專欄連結頁＋排行修正（給 Antigravity）

2026-12-04 · 交接方：Claude Code · 做完後交回 Claude Code 驗收

本次有三件事，**只能動下表列出的檔案與範圍**：

| 工作 | 檔案 | 可以做什麼 |
| --- | --- | --- |
| A. 排除非跳舞影片 | `config/content.json` | 只在 `exclude.titleKeywords` 陣列**新增**關鍵字，其他欄位一個字都不要動 |
| A. 排除的測試 | `tests/cheer.test.js` | 只能在檔案**最後面新增**測試，不能修改或刪除既有測試 |
| B. 手機導覽列 | `dashboard/shared/vbg.css` | 只能在「共用導覽列」區塊新增一條 media query |
| C. 連結頁 | `dashboard/listen.html` | 新增 |

其他檔案（包含 `dashboard/cheer.html`、`dashboard/index.html`、`content/`、`tools/`、`dashboard/data/`、`dashboard/shared/site.js`）都不要改。**不要執行任何終端機指令**，測試與瀏覽器驗收由 Claude Code 做。

---

## A. 排除非跳舞影片

使用者人工檢查總榜後，判定下列影片不是跳舞內容，不該進排行。賽後表演也先不算。

在 `config/content.json` 的 `exclude.titleKeywords` 新增四個關鍵字（保留原本的「全場精華」「應援歌曲」）：

```
"去你家蹭一下", "台北龍總玩", "UG生活FUN送中", "賽後"
```

在 `tests/cheer.test.js` 最後面新增一組測試：**讀取真實的 `config/content.json`**（用 `fs` 讀、`JSON.parse`），用下面這些真實標題檢查 `C.classify` 的結果。影片物件格式比照檔案裡的 `v(id, channelId, title)` 輔助函式，`channelId` 用真實頻道 ID。

應被排除（`classify` 回傳 `null`）：

| 頻道 ID | 標題 |
| --- | --- |
| UC93Ws4xytT8SawPOePIgqlQ（樂天） | 【去你家蹭一下】首次開箱韓援宿舍閨房！#金佳垠 #廉世彬 #高佳彬 #籃籃 #aby |
| UCz7KmzFeewFNZDVoRdM5I_Q（味全） | 【台北龍總玩EP5】誰是南京復興站的下午茶霸主？權喜原 vs 菲菲征服上班族的胃！ |
| UC1tHuRanhZ8i4fEKSNhhNJQ（統一） | 【UG生活FUN送中】S2 EP19 \| 進擊的匹克球女神 \| Unigirls \| UG女孩 |
| UC1tHuRanhZ8i4fEKSNhhNJQ（統一） | 【UG生活FUN送中】S2 E13 \| 趙娟週一日釣蝦生存戰 \| Unigirls \| UG女孩 |
| UC1tHuRanhZ8i4fEKSNhhNJQ（統一） | 【UG生活FUN送中】S2 EP18 \| UG Give Me Five再出擊！(下) \| Unigirls \| UG女孩 |
| UCVBlrH9PZRWtgrfcrjmXZMA（台鋼） | 【9/26賽後】Wing Stars表演：#安芝儇 |
| UCVBlrH9PZRWtgrfcrjmXZMA（台鋼） | 【9/25賽後】Wing Stars表演：#安芝儇 〈我只在乎你〉 |

仍要保留（`classify` 回傳球隊名稱），確認排除字沒有誤傷：

| 頻道 ID | 標題 | 預期 |
| --- | --- | --- |
| UCVBlrH9PZRWtgrfcrjmXZMA | 【9/27賽前】Wing Stars 開場表演〈NOBODY〉 | 台鋼雄鷹 |
| UCz7KmzFeewFNZDVoRdM5I_Q | 【2026台灣大賽嗨賴】10/18 G2 小龍女全新單曲首發！帶來精彩的開場舞蹈✨ | 味全龍 |
| UCRMJiV43bd2w-g9olgC7zhA | 09/28 富邦五公主 #南珉貞 #李雅英 #李珠珢 #李晧禎 #朴星垠 合體中場舞 你可以不看嗎? | 富邦悍將 |
| UCMNRAapvcYtQks_QmfiTGkA | 【易遊網爪嗨賴】09/19 甜度破表！邊荷律、Saya 帶來超精彩中場舞！CTBC Brothers 中信兄弟 | 中信兄弟 |

測試名稱用「真實設定｜排除：…」「真實設定｜保留：…」開頭。

## B. 手機導覽列

問題：360px 寬時，導覽列放不下「VBG｜中職生態系」品牌字＋三個分頁，第三個分頁「Podcast 與專欄」被擠到畫面外，要橫向滑動才看得到。

修法：在 `vbg.css` 的「共用導覽列」區塊新增一條規則，**寬度 480px 以下隱藏 `.sitenav .brand`**。不要改其他導覽列規則。

## C. Podcast 與專欄連結頁 `dashboard/listen.html`

### 先讀

- `內容頁規格書.md`：C01（連結頁是終點）、C10（連結頁內容）、C11、C12、C13、第 4 節「視覺」、第 5 節 DoD 6、7。
- `交接_排行頁_給Antigravity.md`：上一頁的交接說明，接共用檔的方式、視覺規則、硬性限制都一樣。
- `dashboard/cheer.html`：已驗收通過的排行頁，版面、按鈕、狀態卡、錯誤處理請比照它的寫法與 class 命名。
- `dashboard/shared/vbg.css`、`dashboard/shared/site.js`。

### 資料：`dashboard/data/listen.json`

```
{
  "updatedAt": "2026-12-03T13:46:00.000Z",      // Podcast RSS 最後一次成功抓取；可能為 null
  "podcast": {
    "title": "聽~棒賽的聲音！Voice of Baseball Game",
    "platforms": { "SoundOn": "https://...", "Apple Podcasts": "https://...", "Spotify": "https://..." },
    "updatedAt": "...",
    "episodes": [ { "title": "EP125 …", "link": "https://...", "date": "2026-11-27" } ]   // 最新 5 集，新到舊
  },
  "columns": [ { "url": "https://www.sportsv.net/articles/…", "title": "…", "date": "2026-11-15" } ]   // 最新 5 篇，目前是空陣列
}
```

### 畫面（由上而下）

1. **頁首**：eyebrow「中職生態系｜Podcast 與專欄」；h1「聽我們聊中職：<節目名稱>」；副標一句介紹（兩位工程師用數據聊台灣棒球，每週五更新）。
2. **收聽平台**（`id="podcast"`，頁尾導流按鈕會連到 `listen.html#podcast`）：三個平台各一個按鈕，依 `platforms` 物件順序；第一個用 `.btn.primary`，其餘 `.btn`；全部 `target="_blank" rel="noopener noreferrer"`。
3. **最新 5 集**：清單，每列顯示日期（mono 字型）＋集數標題，標題連到 `link`，另開新分頁。標題最多兩行，超出用省略號。
4. **最新 5 篇專欄**（`id="columns"`）：格式同上，連到 `url`。**目前 `columns` 是空陣列**，這時顯示狀態卡：「專欄清單整理中，先到運動視界看最新文章」，附一個連到 `https://www.sportsv.net/` 的按鈕。
5. **「看這份數據」區塊**：兩個按鈕連回儀表板：「季後賽機率」→ `index.html`、「啦啦隊影片排行」→ `cheer.html`。
6. **頁尾**：讀到資料後呼叫 `VBGSite.setUpdated(data.updatedAt)`。另用 `.caption` 註明：「集數清單來自 SoundOn RSS，每日更新；專欄清單為手動整理。」

### 邊界情況

| 情境 | 預期 |
| --- | --- |
| `listen.json` 讀不到或格式錯 | 頁首顯示錯誤（`.err`）；**收聽平台按鈕仍要能用**：網址寫死一份在頁面裡當備援（用上面 JSON 範例的三個平台，實際網址從 `config/content.json` 的 `podcast.platforms` 複製） |
| `episodes` 是空陣列 | 狀態卡「集數清單暫時無法更新」，附 SoundOn 按鈕 |
| `columns` 是空陣列 | 如上第 4 點 |
| `updatedAt` 為 null | `setUpdated(null)`，頁尾會顯示「尚未成功更新」 |

### 視覺與限制

與排行頁完全相同：只用 `vbg.css` 變數；直角，小按鈕 4px、資料卡 12px；不用陰影、漸層、模糊；淺色與深色模式都要正常；360 / 390 / 412px 不得出現橫向捲動；繁體中文；只用 `textContent` 放資料，不要用 `innerHTML`。

## 交付時請附

1. 改了哪些檔、各改了什麼（`config/content.json` 與 `vbg.css` 請貼出改動的那幾行）。
2. 新增了哪些測試（列名稱）。
3. 需要執行或瀏覽器才能確認的項目，寫預期行為並標明「未實測」。
4. 你做了、但這份說明沒寫到的決定。
