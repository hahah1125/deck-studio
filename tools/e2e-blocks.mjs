#!/usr/bin/env node
// Block 模型 + 排版模式：冻结布局、拖动块、撤销、导出几何一致；Esc 从单页回看板。
// 用法：node tools/e2e-blocks.mjs [url]
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from '../bundle/core/pptx.js';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const DL = path.resolve('.tmp/blocks-downloads');
fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });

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
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  // 进单页
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(700);
  check('单页里有排版按钮', await evalIn('Boolean(document.getElementById("layoutModeBtn"))'));

  const beforeBlocks = await evalIn('__dsState.session.pages[__dsState.active].blocks ? "yes" : "null"');
  check('进入前没有冻结 blocks', beforeBlocks === 'null', beforeBlocks);

  await evalIn('document.getElementById("layoutModeBtn").click()');
  await sleep(700);

  const info = await evalIn(`JSON.stringify({
    blocks: (__dsState.session.pages[__dsState.active].blocks || []).length,
    handles: document.querySelectorAll('.block-handle').length,
    layoutClass: Boolean(document.querySelector('.slide.layout-mode')),
  })`);
  const i = JSON.parse(info);
  check('进入排版模式后冻结 blocks 并显示手柄', i.blocks >= 2 && i.handles === i.blocks && i.layoutClass, info);

  // 拖动第一个块
  const rectBefore = await evalIn(`JSON.stringify((__dsState.session.pages[__dsState.active].blocks || []).map(b => ({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h })))`);
  const pos = await evalIn(`(() => {
    const el = document.querySelector('.slide [data-block-id]');
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(30, r.width / 3)), y: Math.round(r.top + r.height / 2) };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x + 60, y: pos.y + 40, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x + 60, y: pos.y + 40, button: 'left', clickCount: 1 }, sessionId);
  await sleep(800);

  const rectAfter = await evalIn(`JSON.stringify((__dsState.session.pages[__dsState.active].blocks || []).map(b => ({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h })))`);
  const a0 = JSON.parse(rectBefore)[0];
  const a1 = JSON.parse(rectAfter)[0];
  check('拖动改变了块坐标', a1.x > a0.x + 0.1 && a1.y > a0.y + 0.05, `${JSON.stringify(a0)} → ${JSON.stringify(a1)}`);

  // 撤销回原坐标
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(600);
  const rectUndo = await evalIn(`JSON.stringify((__dsState.session.pages[__dsState.active].blocks || []).map(b => ({ x: b.x, y: b.y })))`);
  const u0 = JSON.parse(rectUndo)[0];
  check('撤销恢复块坐标', Math.abs(u0.x - a0.x) < 0.01 && Math.abs(u0.y - a0.y) < 0.01, rectUndo);

  // 再拖一次，导出检查几何
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x + 50, y: pos.y + 30, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x + 50, y: pos.y + 30, button: 'left', clickCount: 1 }, sessionId);
  await sleep(800);
  const finalRect = JSON.parse(await evalIn(`JSON.stringify(__dsState.session.pages[__dsState.active].blocks[0])`));

  await evalIn('document.getElementById("exportBtn").click()');
  let file = null;
  for (let k = 0; k < 30; k++) {
    await sleep(400);
    const files = fs.readdirSync(DL).filter((f) => f.endsWith('.pptx'));
    if (files.length) {
      file = path.join(DL, files[0]);
      break;
    }
  }
  let emuOk = false;
  if (file) {
    const zip = await readZip(fs.readFileSync(file));
    const xml = zip.get('ppt/slides/slide1.xml').toString('utf8');
    const ex = Math.round(finalRect.x * 914400);
    const ey = Math.round(finalRect.y * 914400);
    emuOk = [...xml.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/g)].some((m) => Math.abs(Number(m[1]) - ex) <= 2 && Math.abs(Number(m[2]) - ey) <= 2);
  }
  check('导出的 pptx 采用新坐标', emuOk, file ? path.basename(file) : '无文件');

  // Esc：从单页回看板
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await sleep(600);
  const view = await evalIn('document.querySelector("#viewSeg .is-on")?.dataset.view');
  check('Esc 从单页回看板', view === 'board', String(view));

  // 看板里 Esc 不应有副作用
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await sleep(300);
  const stillBoard = await evalIn('document.querySelector("#viewSeg .is-on")?.dataset.view');
  check('看板里 Esc 无副作用', stillBoard === 'board', String(stillBoard));

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 200));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
