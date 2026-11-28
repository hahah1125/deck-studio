// 把 prototype 打包成"双击就能看"的单文件 HTML，输出到 docs/deck-studio.html
// 用法：node prototype/build-standalone.js
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'deck-studio.html');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

// 内联 JS 里若出现 </script> 会提前闭合标签
const safeJs = js.replace(/<\/script/gi, '<\\/script');

let out = html
  .replace('<link rel="stylesheet" href="./styles.css" />', `<style>\n${css}\n</style>`)
  .replace('<script src="./app.js"></script>', `<script>\n${safeJs}\n</script>`);

// 单文件模式下没有本地代理，标记为离线演示
out = out.replace(
  '<span class="badge">prototype</span>',
  '<span class="badge">single-file demo</span>'
);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, out, 'utf8');
console.log(`wrote ${path.relative(ROOT, OUT)}  ${(Buffer.byteLength(out) / 1024).toFixed(1)} KB`);
