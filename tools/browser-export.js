/*
 * 瀏覽器匯出（規格書的備援：手動匯入）
 *
 * 用法：在 Chrome 開任一場成績看板（https://www.cpbl.com.tw/box/index?gameSno=1&year=2026&kindCode=A），
 *       按 F12 → Console，把這整個檔案貼上按 Enter，輸入場次範圍（例如 1-20）。
 *       跑完會下載一個 cpbl-2026-A-001-020.json，把它搬到專案的 data/raw/ 資料夾。
 *
 * 它做的事和頁面自己做的一樣：用頁面上的表單向 /box/getlive 要該場的成績，只是換場次號、一場一場要。
 * 每場間隔 4 秒；資料只存在你的電腦，不會傳到別處。
 * 使用守則（規格書）：只用於計算、不原樣轉貼官方表格、標註來源。回填是一次性的，請分批、不要調短間隔。
 */
(async () => {
  const PAUSE_MS = 4000;
  const KEEP = ['CurtGameDetailJson', 'BattingJson', 'PitchingJson', 'FirstSnoJson'];
  const form = document.querySelector('#MainForm');
  const token = form && form.querySelector('[name="__RequestVerificationToken"]');
  if (!token) { alert('這一頁不是成績看板，請先開一場成績看板再貼上。'); return; }
  const year = form.querySelector('#Year').value, kind = form.querySelector('#KindCode').value;
  const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(prompt('要匯出的場次範圍（建議一次 20–60 場）', '1-20') || '');
  if (!m) return;
  const from = Number(m[1]), to = Number(m[2] || m[1]);
  if (to < from || to - from >= 120) { alert('範圍不對，或一次超過 120 場。'); return; }

  const games = [], title = document.title;
  let stopped = null;
  for (let sno = from; sno <= to; sno++) {
    document.title = `匯出中 ${sno}/${to}`;
    try {
      const body = new URLSearchParams({ __RequestVerificationToken: token.value, GameSno: sno, KindCode: kind, Year: year, PrevOrNext: '', PresentStatus: '' });
      const res = await fetch('/box/getlive', { method: 'POST', body, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const live = await res.json();
      if (!live.Success) throw new Error('伺服器回報失敗');
      const keep = {};
      KEEP.forEach((k) => { keep[k] = live[k] === undefined ? null : live[k]; });
      games.push({ sno, live: keep });
      console.log('場次', sno, 'OK');
    } catch (e) {
      stopped = `場次 ${sno}：${e.message}`; // 一出錯就停，不重試
      break;
    }
    if (sno < to) await new Promise((r) => setTimeout(r, PAUSE_MS));
  }
  document.title = title;
  if (games.length) {
    const pad = (n) => String(n).padStart(3, '0');
    const name = `cpbl-${year}-${kind}-${pad(games[0].sno)}-${pad(games[games.length - 1].sno)}.json`;
    const blob = new Blob([JSON.stringify({ source: location.origin, year: Number(year), kind, exportedAt: new Date().toISOString(), games })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    alert(`已下載 ${name}（${games.length} 場）。` + (stopped ? `\n中途停止：${stopped}` : ''));
  } else alert('沒有取得任何場次。' + (stopped || ''));
})();
