// 无头冒烟测试：在 jsdom 里加载 index.html + app.js，跑一遍"生成 → 改某页 → 撤销"。
// 用法：node test/dom.test.js （需要 prototype 目录先 npm i jsdom）
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
}

async function main() {
  const dom = new JSDOM(html, {
    url: 'http://127.0.0.1:8787/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const { document } = window;

  window.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  window.fetch = (input, init) => fetch(new URL(input, 'http://127.0.0.1:8787/'), init);

  window.eval(appJs);
  document.dispatchEvent(new window.Event('DOMContentLoaded'));

  await sleep(50);
  check('初始化后聊天有欢迎语', document.querySelectorAll('#chatLog .msg').length >= 1);
  check('起点态展示示例入口', /想讲一个什么故事/.test(document.querySelector('#stage').textContent || ''));
  check('起点态有 4 个示例', document.querySelectorAll('#stage .example').length === 4);
  check('对话里有句式模板', document.querySelectorAll('#chatLog .chip-btn').length >= 3);

  // 点示例 → 直接生成（入口在交互里）
  document.querySelectorAll('#stage .example')[0].click();
  await sleep(1600);

  const thumbs = document.querySelectorAll('.thumb').length;
  check('生成出 6 页', thumbs === 6, `实际 ${thumbs}`);
  check('画布渲染了封面标题', /Q4 增长策略/.test(document.querySelector('#stage').textContent || ''));
  check('页码正确', document.querySelector('#pageLabel').textContent.includes('1 / 6'));

  // 切到第 3 页并选中标题
  document.querySelectorAll('.thumb')[2].click();
  await sleep(30);
  check('切页生效', document.querySelector('#pageLabel').textContent.includes('3 / 6'));
  const title = document.querySelector('#stage [data-field="title"]');
  check('第 3 页有可编辑标题', Boolean(title), title ? `「${title.textContent}」` : '');

  // 对话指令：第 3 页改成对比表
  const input = document.querySelector('#input');
  input.value = '把第 3 页改成对比表';
  document.querySelector('#sendBtn').click();
  await sleep(120);
  const compare = document.querySelector('#stage .layout-compare');
  check('第 3 页切成对比版式', Boolean(compare));
  check('对比页有两栏', document.querySelectorAll('#stage .layout-compare .col').length === 2);

  // 撤销
  document.querySelector('#toast button').click();
  await sleep(60);
  check('撤销回到要点版式', Boolean(document.querySelector('#stage .layout-bullets')));

  // 精简
  input.value = '第 3 页精简一点';
  document.querySelector('#sendBtn').click();
  await sleep(100);
  const bullets = [...document.querySelectorAll('#stage .layout-bullets li')].map((n) => n.textContent.trim());
  check('精简后要点变短', bullets.every((b) => b.length <= 16), JSON.stringify(bullets));

  // 焦点绑定：选中第 2 条要点后说"再短一点"，只应影响这一条
  const li = document.querySelectorAll('#stage .layout-bullets li span')[1];
  li.dispatchEvent(new window.FocusEvent('focus'));
  const before = [...document.querySelectorAll('#stage .layout-bullets li')].map((n) => n.textContent.trim());
  input.value = '再短一点';
  document.querySelector('#sendBtn').click();
  await sleep(100);
  const after = [...document.querySelectorAll('#stage .layout-bullets li')].map((n) => n.textContent.trim());
  const changed = before.filter((b, i) => b !== after[i]).length;
  check('焦点指令只改选中的那一条', changed === 1, `改了 ${changed} 条`);
  check('未选中的两条保持不变', after[0] === before[0] && after[2] === before[2]);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  dom.window.close();
  process.exit(failed.length ? 1 : 0);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

main().catch((e) => {
  console.error('TEST ERROR', e);
  process.exit(2);
});
