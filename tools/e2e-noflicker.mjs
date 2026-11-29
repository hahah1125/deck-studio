#!/usr/bin/env node
// 增量渲染验证：改一页时，其他卡片/大纲/缩略图的 DOM 节点必须被复用（不闪、不丢滚动）。
// 用法：node tools/e2e-noflicker.mjs [url]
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

const out = [];
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};
const evalIn = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};

async function realClick(x, y, count) {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: count }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: count }, sessionId);
}

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId
  );
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1600);

  // 记住第 1 张卡、第 1 行大纲、第 1 张缩略图的节点
  await evalIn(`(() => {
    window.__refs = {
      card0: document.querySelectorAll('.card')[0],
      row0: document.querySelectorAll('.orow')[0],
      thumb0: document.querySelectorAll('.thumb')[0],
      scroll: 0,
    };
    const wrap = document.getElementById('boardWrap');
    wrap.scrollTop = 120;
    window.__refs.scroll = wrap.scrollTop;
  })()`);

  // 改第 3 张卡的标题（真鼠标双击）
  const rect = await evalIn(`(() => { const t = document.querySelectorAll('.card')[2].querySelector('.card-title'); const r = t.getBoundingClientRect(); return { x: Math.round(r.left + 24), y: Math.round(r.top + r.height / 2) }; })()`);
  await realClick(rect.x, rect.y, 1);
  await sleep(70);
  await realClick(rect.x, rect.y, 2);
  await sleep(150);
  await send('Input.insertText', { text: '增量渲染测试' }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
  await sleep(350);

  const result = await evalIn(`(() => ({
    title3: document.querySelectorAll('.card')[2].querySelector('.card-title').textContent,
    card0Same: window.__refs.card0 === document.querySelectorAll('.card')[0],
    row0Same: window.__refs.row0 === document.querySelectorAll('.orow')[0],
    thumb0Same: window.__refs.thumb0 === document.querySelectorAll('.thumb')[0],
    scrollSame: document.getElementById('boardWrap').scrollTop === window.__refs.scroll,
    card0Text: document.querySelectorAll('.card')[0].querySelector('.card-title').textContent,
  }))()`);

  check('第 3 页标题已改', result.title3 === '增量渲染测试', result.title3);
  check('第 1 张卡片节点被复用（未重刷）', result.card0Same === true);
  check('第 1 行大纲节点被复用', result.row0Same === true);
  check('第 1 张缩略图节点被复用', result.thumb0Same === true);
  check('看板滚动位置没被重置', result.scrollSame === true);
  check('其他页内容未受影响', /珠海航展/.test(result.card0Text), result.card0Text);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
