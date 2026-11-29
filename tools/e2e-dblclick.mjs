#!/usr/bin/env node
// 真实鼠标双击编辑：用 CDP Input 派发 mousePressed/Released（带 clickCount），
// 走"点一下选中 → 再双击编辑 → 输入 → 回车提交 → 撤销"的完整用户路径。
// 之前用合成 dblclick 的测试覆盖不到：第一次点击重渲染会换掉节点，浏览器不再补发 dblclick。
// 用法：node tools/e2e-dblclick.mjs [url]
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

  const before = await evalIn('document.querySelectorAll(".card")[1].querySelector(".card-title").textContent');
  const rect = await evalIn(`(() => { const t = document.querySelectorAll('.card')[1].querySelector('.card-title'); const r = t.getBoundingClientRect(); return { x: Math.round(r.left + 24), y: Math.round(r.top + r.height / 2) }; })()`);

  // 第一次单击：选中（触发重渲染）
  await realClick(rect.x, rect.y, 1);
  await sleep(80);
  // 第二次单击：应被判定为双击并进入编辑
  await realClick(rect.x, rect.y, 2);
  await sleep(180);

  const state = await evalIn(`(() => {
    const t = document.querySelectorAll('.card')[1].querySelector('.card-title');
    return { editable: t.getAttribute('contenteditable'), editing: t.classList.contains('editing'), focus: document.activeElement === t };
  })()`);
  check('真双击进入编辑态', state.editable === 'plaintext-only' && state.editing === true, JSON.stringify(state));
  check('焦点在输入框上', state.focus === true);

  await send('Input.insertText', { text: '真鼠标改的标题' }, sessionId);
  await sleep(100);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
  await sleep(250);

  const after = await evalIn('document.querySelectorAll(".card")[1].querySelector(".card-title").textContent');
  check('回车提交并写回卡片', after === '真鼠标改的标题', after);

  const stored = await evalIn(`(async () => {
    const lib = JSON.parse(localStorage.getItem('ds.library.v1') || '[]');
    const raw = localStorage.getItem('ds.deck.' + lib[0].id + '.v1');
    return JSON.parse(raw).pages[1].title;
  })()`);
  check('已落盘', stored === '真鼠标改的标题', stored);

  // 已选中的卡片再双击（不触发重渲染的那条路径）
  const rect2 = await evalIn(`(() => { const t = document.querySelectorAll('.card')[1].querySelector('.card-title'); const r = t.getBoundingClientRect(); return { x: Math.round(r.left + 24), y: Math.round(r.top + r.height / 2) }; })()`);
  await realClick(rect2.x, rect2.y, 1);
  await sleep(60);
  await realClick(rect2.x, rect2.y, 2);
  await sleep(150);
  const state2 = await evalIn(`document.querySelectorAll('.card')[1].querySelector('.card-title').getAttribute('contenteditable')`);
  check('已选中的卡片也能双击编辑', state2 === 'plaintext-only', String(state2));
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await sleep(150);

  // 撤销（点按钮：焦点在 contenteditable 里时，浏览器会把 Ctrl+Z 当编辑器自身撤销）
  // 撤销（点按钮：焦点在 contenteditable 里时，浏览器会把 Ctrl+Z 当编辑器自身撤销）
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(300);
  const undone = await evalIn('document.querySelectorAll(".card")[1].querySelector(".card-title").textContent');
  check('Ctrl+Z 撤销回原文', undone === before, undone);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
