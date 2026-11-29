#!/usr/bin/env node
// 真实鼠标编辑路径：双击卡片 → 幻灯片视图 → 双击字段就地编辑 → 输入 → 回车 → 撤销。
// 用 CDP Input 派发真实鼠标/键盘事件（合成 dblclick 覆盖不到重渲染换节点的问题）。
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

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  const evalIn = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };

  const at = async (selector) =>
    evalIn(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);

  const click = async (p, count) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: count }, sessionId);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: count }, sessionId);
    await sleep(120);
  };

  const before = await evalIn('__dsState.session.pages[1].title');
  check('初始标题', Boolean(before), before);

  // 1) 双击卡片 → 幻灯片视图
  const cardPos = await at('.card:nth-child(2) .card-preview');
  await click(cardPos, 1);
  await sleep(60);
  await click(cardPos, 2);
  await sleep(500);
  const view = await evalIn('document.querySelector("#viewSeg .is-on")?.dataset.view');
  check('双击卡片进入幻灯片视图', view === 'slides', String(view));

  // 2) 双击标题字段 → 编辑
  const titlePos = await at('.slide-fit [data-field=title]');
  check('幻灯片里有标题字段', Boolean(titlePos));
  await click(titlePos, 1);
  await sleep(60);
  await click(titlePos, 2);

  const editState = await evalIn(`(() => {
    const t = document.querySelector('.slide-fit [data-field=title]');
    return { editable: t?.getAttribute('contenteditable'), focus: document.activeElement === t };
  })()`);
  check('双击进入编辑态', editState.editable === 'plaintext-only', JSON.stringify(editState));
  check('焦点在字段上', editState.focus === true);

  // 3) 输入 → 回车提交
  await send('Input.insertText', { text: '真鼠标改的标题' }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
  await sleep(400);
  const after = await evalIn('__dsState.session.pages[1].title');
  check('回车提交写回文档', after === '真鼠标改的标题', after);

  // 4) 再生效一次：Escape 取消不写入
  const titlePos2 = await at('.slide-fit [data-field=title]');
  await click(titlePos2, 1);
  await sleep(60);
  await click(titlePos2, 2);
  await send('Input.insertText', { text: '不该保存' }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await sleep(400);
  const afterEsc = await evalIn('__dsState.session.pages[1].title');
  check('Escape 取消不写入', afterEsc === '真鼠标改的标题', afterEsc);

  // 5) 撤销
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(400);
  const undone = await evalIn('__dsState.session.pages[1].title');
  check('撤销回原文', undone === before, undone);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
