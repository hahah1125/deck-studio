#!/usr/bin/env node
// 冒烟：真实浏览器里加载 bundle，跑一遍"选中 → 就地编辑 → 撤销 → 幻灯片视图"，
// 断言渲染结果、截图留档、无 JS 异常。
// 用法：node tools/smoke.mjs [url]   （默认 http://127.0.0.1:8790/?view=board）
import fs from 'node:fs';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';

const ver = await fetch(`${CDP}/json/version`).then((r) => r.json()).catch(() => null);
if (!ver) {
  console.error('浏览器没起：先运行 tools/browser.ps1');
  process.exit(2);
}

const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = () => rej(new Error('CDP 连接失败'));
});

let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    return;
  }
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
  }
};
const send = (method, params = {}, sessionId) =>
  new Promise((res, rej) => {
    const n = ++id;
    pending.set(n, { res, rej });
    ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

const out = [];
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId
  );
  await send('Page.navigate', { url: URL_ }, sessionId);
  await new Promise((r) => setTimeout(r, 1600));

  const evalIn = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };

  const cards = await evalIn('document.querySelectorAll(".card").length');
  const rows = await evalIn('document.querySelectorAll(".orow").length');
  const thumbs = await evalIn('document.querySelectorAll(".thumb").length');
  const title = await evalIn('document.querySelector(".title")?.textContent || ""');

  check('页面无 JS 异常', errors.length === 0, errors.join(' | ').slice(0, 200));
  check('卡片数 = 大纲行数', cards === rows && cards > 0, `cards=${cards} rows=${rows}`);
  check('缩略图数量一致', thumbs === cards, `thumbs=${thumbs}`);
  check('标题已渲染', Boolean(title), title);

  // 交互：选中 → 双击卡片进幻灯片 → 双击标题就地改 → 撤销
  const flow = await evalIn(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const log = {};
    const cards = () => document.querySelectorAll('.card');
    cards()[2].click(); await sleep(80);
    log.active = document.querySelector('.card.is-active')?.dataset.index;

    const preview = cards()[2].querySelector('.card-preview');
    preview.dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(40);
    preview.dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(400);
    log.view = document.querySelector('#viewSeg .is-on')?.dataset.view;
    log.slideShown = Boolean(document.querySelector('.slide-fit .slide'));

    const t = document.querySelector('.slide-fit [data-field=title]');
    log.hasField = Boolean(t);
    if (t) {
      t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await sleep(60);
      log.editable = t.getAttribute('contenteditable');
      t.textContent = '冒烟改过的标题';
      t.dispatchEvent(new Event('blur')); await sleep(200);
    }
    log.afterEdit = __dsState.session.pages[2].title;
    document.getElementById('undoBtn').click(); await sleep(250);
    log.afterUndo = __dsState.session.pages[2].title;
    log.nav = document.querySelector('.slides-nav span')?.textContent;
    document.querySelector('[data-view=board]').click(); await sleep(200);
    return log;
  })()`);

  check('点卡片能选中', flow.active === '2', flow.active);
  check('双击卡片进幻灯片视图', flow.view === 'slides' && flow.slideShown === true, `${flow.view}`);
  check('幻灯片里有可编辑字段', flow.hasField === true);
  check('双击进入编辑', flow.editable === 'plaintext-only', flow.editable);
  check('编辑写回文档', flow.afterEdit === '冒烟改过的标题', flow.afterEdit);
  check('撤销能回原值', flow.afterUndo === '亮点装备', flow.afterUndo);
  check('幻灯片视图可用', /3 \/ 6/.test(flow.nav || ''), flow.nav);
  check('交互过程无新异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));

  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  fs.mkdirSync('docs/screenshots', { recursive: true });
  fs.writeFileSync('docs/screenshots/board-latest.png', Buffer.from(data, 'base64'));
  console.log('screenshot → docs/screenshots/board-latest.png');
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
