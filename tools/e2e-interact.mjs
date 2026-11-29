#!/usr/bin/env node
// 交互：中间区域直接拖（编辑中也可）、右键菜单（插入/复制/删除）、底部对话入口样式与点击。
import fs from 'node:fs';

const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';

const ver = await fetch(`${CDP}/json/version`).then((r) => r.json()).catch(() => null);
if (!ver) {
  console.error('浏览器没起：先运行 tools/browser.ps1');
  process.exit(2);
}
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r, j) => (ws.onopen = r) || (ws.onerror = () => j(new Error('CDP'))));
let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || 'exception');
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
const evalIn = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};
const out = [];
const check = (n, ok, d = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${n}${d ? '  ' + d : ''}`);
};

const drag = async (from, dx, dy) => {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + 4, y: from.y + 4, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + dx, y: from.y + dy, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from.x + dx, y: from.y + dy, button: 'left', clickCount: 1 }, sessionId);
  await sleep(900);
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  // 底部对话入口：只读 + 点击打开覆盖层
  check('底部对话入口是只读的', await evalIn('document.getElementById("input").readOnly === true'));
  const pos = await evalIn(`(() => { const r = document.getElementById('input').getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(600);
  check('点底部入口打开对话覆盖层', await evalIn('!document.getElementById("chatOverlay").hidden && document.activeElement.id === "inputOverlay"'));
  await evalIn('document.getElementById("chatClose").click()');
  await sleep(300);

  // 进单页，加文本块
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(700);
  await evalIn('document.getElementById("addTextBlockBtn").click()');
  await sleep(700);

  // 编辑中从中间拖
  await evalIn(`(() => { const el = document.querySelector('.slide [data-custom]'); el.focus(); el.textContent = '中间也能拖'; el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`);
  await sleep(500);
  const mid = await evalIn(`(() => { const el = [...document.querySelectorAll('.slide [data-block-id]')].find(e => e.textContent.includes('中间也能拖')); el.focus(); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const x0 = await evalIn(`Number((__dsState.session.pages[__dsState.active].blocks.find(b => b.text === '中间也能拖') || {}).x)`);
  await drag(mid, 70, 40);
  const after = await evalIn(`JSON.stringify((() => { const b = __dsState.session.pages[__dsState.active].blocks.find(x => x.text === '中间也能拖'); return b ? { x: b.x, text: b.text } : null; })())`);
  const a = JSON.parse(after);
  check('编辑中从中间拖动生效且不丢字', Boolean(a) && a.x > x0 + 0.2 && a.text === '中间也能拖', `${x0} → ${after}`);

  // 右键菜单
  const slidePos = await evalIn(`(() => { const r = document.querySelector('.slide').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 40) }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: slidePos.x, y: slidePos.y, button: 'right', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: slidePos.x, y: slidePos.y, button: 'right', clickCount: 1 }, sessionId);
  await sleep(400);
  check('右键弹出菜单', await evalIn('!document.getElementById("ctxMenu").hidden'));
  const items = await evalIn(`[...document.querySelectorAll('#ctxMenu [data-ctx]')].map(b => b.dataset.ctx).join(',')`);
  check('菜单含插入/复制/删除', /add-text/.test(items) && /dup-page/.test(items) && /del-page/.test(items), items);

  const before = await evalIn('(__dsState.session.pages[__dsState.active].blocks || []).length');
  await evalIn('document.querySelector(\'#ctxMenu [data-ctx="add-text"]\').click()');
  await sleep(800);
  const afterAdd = await evalIn('(__dsState.session.pages[__dsState.active].blocks || []).length');
  check('右键插入文本块', afterAdd === before + 1, `${before} → ${afterAdd}`);

  // 右键块 → 删除块
  const blockPos = await evalIn(`(() => { const el = [...document.querySelectorAll('.slide [data-block-id]')].find(e => e.textContent.includes('中间也能拖')); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 10) }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: blockPos.x, y: blockPos.y, button: 'right', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: blockPos.x, y: blockPos.y, button: 'right', clickCount: 1 }, sessionId);
  await sleep(400);
  const hasDelete = await evalIn('Boolean(document.querySelector(\'#ctxMenu [data-ctx="delete"]\'))');
  await evalIn('document.querySelector(\'#ctxMenu [data-ctx="delete"]\').click()');
  await sleep(800);
  const afterDel = await evalIn('(__dsState.session.pages[__dsState.active].blocks || []).length');
  check('右键删除块', hasDelete === true && afterDel === afterAdd - 1, `${afterAdd} → ${afterDel}`);

  // Esc 关菜单
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: slidePos.x, y: slidePos.y, button: 'right', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: slidePos.x, y: slidePos.y, button: 'right', clickCount: 1 }, sessionId);
  await sleep(300);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await sleep(300);
  check('Esc 关闭右键菜单', await evalIn('document.getElementById("ctxMenu").hidden'));

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
