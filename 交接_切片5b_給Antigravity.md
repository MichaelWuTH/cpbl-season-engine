# 交接：切片 5b 總觀看排行＋讀取修正（給 Antigravity）

2026-12-04 · 交接方：Claude Code · 做完後交回 Claude Code 驗收

**只能動下表列出的檔案與範圍。不要執行任何終端機指令**，測試與瀏覽器驗收由 Claude Code 做。`tests/`、`config/`、`tools/`、`content/fetcher.js`、`dashboard/data/`、`dashboard/shared/` 都不要改。

| 工作 | 檔案 | 可以做什麼 |
| --- | --- | --- |
| A. 總觀看排序 | `content/cheer.js` | 只改 `top()` |
| B. 排行頁切換 | `dashboard/cheer.html` | 改 |
| C. 讀取不吃舊快取 | `dashboard/cheer.html`、`dashboard/listen.html`、`dashboard/index.html` | 只改 `fetch(...)` 呼叫 |
| D. 直接開檔的白話提示 | 同上三頁 | 改錯誤處理 |
| E. KKBOX 備援 | `dashboard/listen.html` | 改備援平台 |

---

## A. `top()` 支援總觀看排序

`tests/cheer.test.js` 最後面已有 6 個「總觀看排行｜…」測試（Claude Code 寫的，目前 3 個失敗），請讓它們全部通過，且既有測試不能壞。規則：

- `top(ranked, { sort: 'views' })`：依 `views` 由高到低；同分比 `dailyViews` 高的在前；再同分比 `id` 字典序小的在前。
- 沒給 `sort`（或其他值）時維持原本行為：沿用傳入的順序（已是日均排序）。
- 球隊篩選、`limit`、`rank` 重編照舊；不可修改傳入陣列（先複製再排序）。

## B. 排行頁加「日均觀看／總觀看數」切換

- 球隊篩選按鈕上方或旁邊加一組兩個切換按鈕：「日均觀看」（預設）、「總觀看數」，樣式比照現有篩選按鈕，用 `aria-pressed`。
- 狀態記在網址 hash，與球隊並存：`#team=味全龍&sort=views`；沒有 `sort` 或值不認得就是日均。重新整理、上一頁要能還原。
- 切到總觀看數時：清單用 `CheerRank.top(allRanking, { team, sort: 'views' })`；長條圖的長度、刻度、最右欄數字與欄名都改用 `views`（欄名「總觀看」），縮圖清單的數字標示也改成「總觀看 N」。頁首 h1 的「最熱門」改用該排序下的第一名。
- 在圖上方用 `.caption` 說明目前口徑：日均＝「觀看數 ÷ 上傳天數，近 3～90 天上傳的影片」；總觀看＝「目前累計觀看數，近 3～90 天上傳的影片；越早上傳越佔優勢」。
- 篩選後的空狀態、錯誤處理照舊。

## C. 讀資料不吃瀏覽器舊快取

問題：使用者重抓資料後，瀏覽器仍顯示舊排行（伺服器沒給快取標頭，瀏覽器自行快取了 `data/cheer.json`）。

修法：三頁讀資料的 `fetch(url)` 都改為 `fetch(url, { cache: 'no-cache' })`（index.html 第 169 行的 `get` 函式、cheer.html 的 `data/cheer.json`、listen.html 的 `data/listen.json`）。

## D. 直接用檔案開啟時的白話提示

問題：使用者在檔案總管直接雙擊 html（網址是 `file://`），看到英文錯誤「Failed to parse URL from data/listen.json」。

修法：三頁在 `fetch` 之前檢查 `location.protocol === 'file:'`，是的話不要 fetch，直接走原本的錯誤路徑，訊息改成：

> 這個頁面要透過網頁伺服器開啟才讀得到資料。請在專案資料夾執行 `python -m http.server 8765`，再用瀏覽器開 `http://localhost:8765/dashboard/<本頁檔名>`。

`<本頁檔名>` 寫死成各頁的檔名。其他錯誤（HTTP 失敗、JSON 格式錯）維持中文訊息，但拿掉 listen.html 結尾那句「（若在本機檢視…勿使用 file://）」，因為已有專門提示。錯誤路徑的其他行為（備援按鈕、狀態卡、頁尾「尚未成功更新」）不變。

## E. KKBOX

`config/content.json` 的 `podcast.platforms` 已新增第四個平台 `"KKBOX": "https://kkbox.fm/0t0iRd"`（排在 Spotify 後面）。listen.html 的靜態備援按鈕與 `FALLBACK_PLATFORMS` 都補上 KKBOX（`.btn`、另開分頁、`rel="noopener noreferrer"`）。

## 視覺與限制

同前兩頁：只用 `vbg.css` 變數；直角，小按鈕 4px、資料卡 12px；不用陰影、漸層、模糊；淺色與深色都要正常；360 / 390 / 412px 不得橫向捲動；繁體中文；資料只用 `textContent`，不用 `innerHTML`。

## 交付時請附

1. 改了哪些檔、各改了什麼（`top()` 請貼出完整函式）。
2. 需要執行或瀏覽器才能確認的項目，寫預期行為並標明「未實測」。
3. 你做了、但這份說明沒寫到的決定。
