#!/usr/bin/env node
/*
 * 建置公開網站到 _site/（只放前端需要的白名單檔案，原始資料與金鑰一律不放）。
 *   node tools/build-site.js
 * 匯出 build(outDir) 供測試使用。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, '_site');
const FORBIDDEN_RE = /\.csv$|\.env|\.md$|\.docx$/i;

const ROOT_INDEX_HTML = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0; url=dashboard/index.html">
<title>中職生態系｜賽季引擎</title>
</head>
<body>
<p>正在前往儀表板…若未自動跳轉，請點擊<a href="dashboard/index.html">中職生態系儀表板</a>。</p>
</body>
</html>
`;

function build(outDir = DEFAULT_OUT) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  let count = 0;

  function copyFile(src, dest) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    count += 1;
  }

  function writeFile(dest, content) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, 'utf8');
    count += 1;
  }

  // 1. 複製 dashboard/ 整個資料夾，但排除 config.js、config.public.js 與不應公開的檔名
  const dashSrc = path.join(ROOT, 'dashboard');
  const dashDest = path.join(outDir, 'dashboard');
  function copyDashboard(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(dashSrc, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        copyDashboard(full);
      } else if (entry.isFile()) {
        if (rel === 'data/config.js' || rel === 'data/config.public.js') continue;
        if (FORBIDDEN_RE.test(rel)) continue;
        copyFile(full, path.join(dashDest, rel));
      }
    }
  }
  copyDashboard(dashSrc);

  // 用公開版設定取代 dashboard/data/config.js
  copyFile(
    path.join(ROOT, 'dashboard/data/config.public.js'),
    path.join(outDir, 'dashboard/data/config.js')
  );

  // 2. 其他白名單程式檔
  for (const rel of ['content/cheer.js', 'engine/engine.js', 'engine/backtest.js']) {
    copyFile(path.join(ROOT, rel), path.join(outDir, rel));
  }

  // 3. GitHub Pages 根目錄檔：停用 Jekyll 與首頁導向
  writeFile(path.join(outDir, '.nojekyll'), '');
  writeFile(path.join(outDir, 'index.html'), ROOT_INDEX_HTML);

  return count;
}

module.exports = { build };

if (require.main === module) {
  const count = build(DEFAULT_OUT);
  console.log('已建置 ' + path.relative(ROOT, DEFAULT_OUT) + '/（共 ' + count + ' 個檔案）');
}
