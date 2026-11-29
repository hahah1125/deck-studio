#!/usr/bin/env node
// 直接拖：悬停出手柄，拖动改位置/缩放；无需模式；Esc 回看板；导出几何一致。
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

const drag = async (from, dx, dy) => {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + 2, y: from.y + 2, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + dx, y: from.y + dy, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from.x + dx, y: from.y + dy, button: 'left', clickCount: 1 }, sessionId);
  await sleep(900);
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(700);

  const before = await evalIn('__dsState.session.pages[__dsState.active].blocks ? "yes" : "null"');
  check('拖动前没有冻结 blocks', before === 'null', before);

  const handles = await evalIn('document.querySelectorAll(".block-handle").length');
  check('块上已有缩放手柄（悬停可见）', handles >= 3, `${handles} 个`);

  // 直接拖标题（不需要进任何模式）
  const from = await evalIn(`(() => {
    const el = [...document.querySelectorAll('.slide [data-block-id]')].find(e => e.textContent.includes('珠海航展 2026'));
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) };
  })()`);
  await drag(from, 70, 50);

  const blocks = await evalIn('JSON.stringify((__dsState.session.pages[__dsState.active].blocks || []).map(b => ({ role: b.role, x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.w.toFixed(2) })))');
  const list = JSON.parse(blocks);
  const title = list.find((b) => b.role === 'title');
  check('直接拖动改了坐标', Boolean(title) && title.x > 1.2 && title.y > 3.0, blocks);

  // 拖右下角手柄放大
  const handle = await evalIn(`(() => { const h = document.querySelectorAll('.block-handle')[1]; const r = h.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const w0 = await evalIn('Number((__dsState.session.pages[__dsState.active].blocks[1] || {}).w)');
  await drag(handle, 60, 0);
  const w1 = await evalIn('Number((__dsState.session.pages[__dsState.active].blocks[1] || {}).w)');
  check('拖手柄改了尺寸', w1 > w0 + 0.1, `${w0} → ${w1}`);

  // 撤销：先退回拖动后、再回到自动布局
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(700);
  const wUndo = await evalIn('Number((__dsState.session.pages[__dsState.active].blocks[1] || {}).w)');
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(700);
  const afterUndo = await evalIn('__dsState.session.pages[__dsState.active].blocks ? "yes" : "null"');
  check('撤销退回缩放前、再退到自动布局', Math.abs(wUndo - w0) < 0.01 && afterUndo === 'null', `${w0} → ${wUndo} / ${afterUndo}`);

  // 再拖一次并导出，检查 pptx 几何
  await drag(from, 50, 30);
  const finalRect = JSON.parse(await evalIn(`JSON.stringify((() => { const b = __dsState.session.pages[__dsState.active].blocks.find(x => x.role === 'title'); return { x: b.x, y: b.y }; })())`));

  await evalIn('document.getElementById("exportBtn").click()');
  let file = null;
  for (let i = 0; i < 30; i++) {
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

  // 重置版式
  await evalIn('document.getElementById("viewSeg [data-view=slides]") && document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(600);
  const resetBtn = await evalIn('Boolean(document.getElementById("resetLayoutBtn"))');
  if (resetBtn) {
    await evalIn('document.getElementById("resetLayoutBtn").click()');
    await sleep(600);
  }
  const afterReset = await evalIn('__dsState.session.pages[__dsState.active].blocks ? "yes" : "null"');
  check('重置版式回到自动布局', resetBtn === true && afterReset === 'null', `${resetBtn}/${afterReset}`);

  // Esc 回看板
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await sleep(600);
  const view = await evalIn('document.querySelector("#viewSeg .is-on")?.dataset.view');
  check('Esc 从单页回看板', view === 'board', String(view));

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 200));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
