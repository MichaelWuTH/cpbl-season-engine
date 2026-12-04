'use strict';
// 內容頁規格書 DoD 5：部署到 GitHub Pages 的網站只放前端需要的檔案；原始逐場資料（data/）與金鑰一律不上網站。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../tools/build-site.js');

const ROOT = path.join(__dirname, '..');
function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  }).sort();
}
function freshBuild() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  build(out);
  return { out, files: listFiles(out) };
}

test('網站｜三頁與共用檔、頁面需要的程式都在', () => {
  const { files } = freshBuild();
  for (const f of ['index.html', '.nojekyll', 'dashboard/index.html', 'dashboard/cheer.html', 'dashboard/listen.html',
    'dashboard/shared/vbg.css', 'dashboard/shared/site.js', 'dashboard/data/cheer.json', 'dashboard/data/listen.json',
    'dashboard/data/config.js', 'dashboard/data/demo.js', 'dashboard/data/playoff.json', 'content/cheer.js', 'engine/engine.js', 'engine/backtest.js']) {
    assert.ok(files.includes(f), '缺少 ' + f);
  }
});
test('網站｜只放白名單內的資料夾：不含原始資料、測試、工具、報告、設定與說明文件', () => {
  const { files } = freshBuild();
  const tops = [...new Set(files.map((f) => f.split('/')[0]))].sort();
  assert.deepEqual(tops, ['.nojekyll', 'content', 'dashboard', 'engine', 'index.html']);
  assert.deepEqual(files.filter((f) => f.startsWith('content/')), ['content/cheer.js']);
  assert.ok(!files.some((f) => /\.csv$|\.env|\.md$|\.docx$/.test(f)), '不該有 csv、.env、md、docx');
});
test('網站｜第一頁設定換成公開版：不指向任何 CSV，改讀計算結果檔', () => {
  const { out } = freshBuild();
  const cfg = fs.readFileSync(path.join(out, 'dashboard/data/config.js'), 'utf8');
  assert.ok(!/\.csv/.test(cfg), '公開版設定不能出現 CSV 路徑');
  const sandbox = { window: {} };
  new Function('window', cfg)(sandbox.window);
  assert.equal(sandbox.window.CPBL_CONFIG.resultJson, 'data/playoff.json');
  assert.ok(fs.existsSync(path.join(out, 'dashboard/data/playoff.json')), '網站要有第一頁的計算結果檔');
  // 本機版設定不受影響
  assert.match(fs.readFileSync(path.join(ROOT, 'dashboard/data/config.js'), 'utf8'), /\.csv/);
});
test('網站｜根目錄首頁導向儀表板第一頁', () => {
  const { out } = freshBuild();
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(html, /http-equiv="refresh"[^>]*url=dashboard\/index\.html/i);
  assert.match(html, /href="dashboard\/index\.html"/);
});
test('網站｜重複建置會先清空輸出資料夾，不殘留舊檔', () => {
  const { out } = freshBuild();
  fs.writeFileSync(path.join(out, 'stale.txt'), 'x');
  build(out);
  assert.ok(!fs.existsSync(path.join(out, 'stale.txt')));
});
