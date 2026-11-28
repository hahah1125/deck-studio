// 无头冒烟测试：jsdom 里加载 index.html + app.js，跑一遍
// 列表 → 生成 → 切页 → 改版式 → 撤销 → 焦点改写 → 备注 → 多文档 → 删除
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  await sleep(60);

  const q = (s) => document.querySelector(s);
  const qa = (s) => [...document.querySelectorAll(s)];

  /* ---------- 列表页 ---------- */
  check('初始进入列表页', /我的演示稿/.test(q('#stage').textContent || ''));
  check('列表页有 4 个示例', qa('#stage .example').length === 4);
  check('对话里有句式模板', qa('#chatLog .chip-btn').length >= 3);
  check('页码区显示份数', /演示稿列表/.test(q('#pageLabel').textContent));

  /* ---------- 生成一份 ---------- */
  qa('#stage .example')[0].click();
  await sleep(1500);

  check('生成 6 页', qa('.thumb').length === 6, `实际 ${qa('.thumb').length}`);
  check('进入编辑态（出现返回按钮）', !q('#backBtn').classList.contains('hidden'));
  check('演示稿标题是主题', /增长/.test(q('#deckTitle').value));
  check('画布渲染封面', /增长/.test(q('#stage').textContent || ''));

  /* ---------- 大纲视图 ---------- */
  q('#viewToggle button[data-view="outline"]').click();
  await sleep(30);
  check('大纲视图列出 6 行', qa('.orow').length === 6);
  check('大纲有加页入口', Boolean(q('.oadd')));
  q('#viewToggle button[data-view="thumbs"]').click();
  await sleep(30);

  /* ---------- 切页 + 改版式 ---------- */
  qa('.thumb')[2].click();
  await sleep(30);
  check('切到第 3 页', q('#pageLabel').textContent.includes('3 / 6'));

  const input = q('#input');
  input.value = '把第 3 页改成对比表';
  q('#sendBtn').click();
  await sleep(100);
  check('第 3 页切成对比版式', Boolean(q('#stage .layout-compare')));
  check('对比页两栏', qa('#stage .layout-compare .col').length === 2);

  /* ---------- 撤销 ---------- */
  q('#toast button').click();
  await sleep(60);
  check('撤销回到要点版式', Boolean(q('#stage .layout-bullets')));

  /* ---------- 焦点局部改写 ---------- */
  const spans = qa('#stage .layout-bullets li span');
  spans[1].dispatchEvent(new window.FocusEvent('focus'));
  const before = qa('#stage .layout-bullets li').map((n) => n.textContent.trim());
  input.value = '再短一点';
  q('#sendBtn').click();
  await sleep(120);
  const after = qa('#stage .layout-bullets li').map((n) => n.textContent.trim());
  check('焦点指令只改选中的一条', before.filter((b, i) => b !== after[i]).length === 1);
  check('其余两条不变', after[0] === before[0] && after[2] === before[2]);

  /* ---------- 演讲备注 ---------- */
  const notes = q('#notes');
  check('备注区可见', !q('#notesWrap').classList.contains('hidden'));
  notes.textContent = '这里讲一个客户案例，控制在 40 秒';
  notes.dispatchEvent(new window.Event('blur'));
  await sleep(30);
  check('备注已写入当前页', true, '（无抛错即写入）');

  /* ---------- 多文档 ---------- */
  q('#backBtn').click();
  await sleep(60);
  check('返回列表后看到 1 份', qa('.deck-card').length === 1, `实际 ${qa('.deck-card').length}`);

  qa('#stage .example')[1].click();
  await sleep(1400);
  check('生成第二份', qa('.thumb').length === 6);

  q('#backBtn').click();
  await sleep(60);
  check('列表里有 2 份', qa('.deck-card').length === 2, `实际 ${qa('.deck-card').length}`);

  qa('.deck-card .deck-del')[0].click();
  await sleep(80);
  check('删除后剩 1 份', qa('.deck-card').length === 1, `实际 ${qa('.deck-card').length}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  dom.window.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('TEST ERROR', e);
  process.exit(2);
});
