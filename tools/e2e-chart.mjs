#!/usr/bin/env node
// 图表：UI 插入柱状/折线、渲染、拖动、撤销、导出为原生 pptx chart。
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from '../bundle/core/pptx.js';

const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const DL = path.resolve('.tmp/chart-dl');
fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });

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

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(700);

  check('有「＋图表」按钮', await evalIn('Boolean(document.getElementById("addChartBlockBtn"))'));
  await evalIn('document.getElementById("addChartBlockBtn").click()');
  await sleep(300);
  check('图表弹层打开', await evalIn('!document.getElementById("chartModal").hidden'));

  await evalIn(`(() => {
    document.getElementById('chartType').value = 'line';
    document.getElementById('chartTitle').value = '季度出货量';
    document.getElementById('chartLabels').value = 'Q1,Q2,Q3,Q4';
    document.getElementById('chartValues').value = '12,18,25,31';
    document.getElementById('chartAdd').click();
  })()`);
  await sleep(900);

  const st = await evalIn(`JSON.stringify((() => {
    const b = (__dsState.session.pages[__dsState.active].blocks || []).find(x => x.kind === 'chart');
    return b ? { type: b.chartType, n: b.values.length, title: b.title, dom: Boolean(document.querySelector('.blk-chart svg polyline, .blk-chart svg rect')) } : null;
  })())`);
  const s = JSON.parse(st);
  check('插入折线图并渲染', Boolean(s) && s.type === 'line' && s.n === 4 && s.dom, st);

  // 拖动
  const pos = await evalIn(`(() => { const el = document.querySelector('.blk-chart'); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + 30), y: Math.round(r.top + 30) }; })()`);
  const x0 = await evalIn(`Number((__dsState.session.pages[__dsState.active].blocks.find(b => b.kind === 'chart') || {}).x)`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x + 40, y: pos.y + 30, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x + 40, y: pos.y + 30, button: 'left', clickCount: 1 }, sessionId);
  await sleep(800);
  const x1 = await evalIn(`Number((__dsState.session.pages[__dsState.active].blocks.find(b => b.kind === 'chart') || {}).x)`);
  check('图表可拖动', x1 > x0 + 0.1, `${x0} → ${x1}`);

  // 导出：原生 chart
  await evalIn('document.getElementById("exportBtn").click()');
  let file = null;
  for (let i = 0; i < 30; i++) {
    await sleep(400);
    const f = fs.readdirSync(DL).filter((x) => x.endsWith('.pptx'));
    if (f.length) {
      file = path.join(DL, f[0]);
      break;
    }
  }
  let hasChart = false;
  if (file) {
    const zip = await readZip(fs.readFileSync(file));
    hasChart = [...zip.keys()].some((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
  }
  check('导出包含原生图表', hasChart, file ? path.basename(file) : '无文件');

  // 撤销：先退拖动，再退插入
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(400);
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(600);
  const afterUndo = await evalIn(`JSON.stringify((__dsState.session.pages[__dsState.active].blocks || []).filter(b => b.kind === 'chart').length)`);
  check('撤销移除图表', JSON.parse(afterUndo) === 0, afterUndo);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
