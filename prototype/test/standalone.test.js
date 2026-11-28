// 单文件交付物的冒烟测试：没有服务器、没有网络，纯本地打开也要能用。
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const FILE = path.resolve(__dirname, '..', '..', 'docs', 'deck-studio.html');

const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const html = fs.readFileSync(FILE, 'utf8');
  check('产物存在且内联了样式与脚本', html.includes('<style>') && html.includes('<script>'));
  check('没有外链资源', !/src="\.\/|href="\.\/styles/.test(html));

  const vc = new VirtualConsole(); // 吞掉 file:// 下的 fetch 报错
  const dom = new JSDOM(html, {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const { window } = dom;
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.fetch = () => Promise.reject(new Error('offline'));

  await sleep(120);

  const doc = window.document;
  check('渲染出列表页', /我的演示稿/.test(doc.querySelector('#stage').textContent || ''));
  check('列表页有示例入口', doc.querySelectorAll('#stage .example').length === 4);
  check('模式标为演示', /演示模式/.test(doc.querySelector('#modeChip').textContent || ''));

  doc.querySelectorAll('#stage .example')[1].click();
  await sleep(1500);
  const thumbs = doc.querySelectorAll('.thumb').length;
  check('离线生成 6 页', thumbs === 6, `实际 ${thumbs}`);
  check('封面标题是示例主题', /复利/.test(doc.querySelector('#stage').textContent || ''));

  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  dom.window.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('TEST ERROR', e);
  process.exit(2);
});
