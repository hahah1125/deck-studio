#!/usr/bin/env node
// 前端体检：多分辨率下检查横向溢出、文字过小、按钮过小、关键元素重叠。
// 用法：node tools/e2e-ui-audit.mjs [url]
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const SIZES = [
  [1024, 768],
  [1280, 800],
  [1440, 900],
  [1600, 900],
];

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
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};

const AUDIT = `(() => {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
  const overlap = (a, b) => a.x < b.r - 1 && b.x < a.r - 1 && a.y < b.b - 1 && b.y < a.b - 1;
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };

  // 横向溢出
  const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;

  // 字号过小（可见文本）
  const tiny = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el)) continue;
    if (el.closest('.thumb') || el.closest('.slide-holder')) continue; // 预览是缩放画布，不按屏幕字号算
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (!own) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 11) tiny.push({ tag: el.tagName.toLowerCase(), cls: el.className || '', fs, text: el.textContent.trim().slice(0, 16) });
  }

  // 按钮过小
  const smallBtns = [];
  for (const el of document.querySelectorAll('button')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 24) smallBtns.push({ text: el.textContent.trim().slice(0, 12), h: Math.round(r.height) });
  }

  // 顶栏按钮互相重叠
  const topBtns = [...document.querySelectorAll('.topbar button, .topbar select')].filter(visible).map((el) => ({ el, r: rect(el), t: (el.textContent || el.id || '').trim().slice(0, 10) }));
  const topOverlaps = [];
  for (let i = 0; i < topBtns.length; i++) for (let j = i + 1; j < topBtns.length; j++) if (overlap(topBtns[i].r, topBtns[j].r)) topOverlaps.push(topBtns[i].t + '×' + topBtns[j].t);

  // 工具栏按钮重叠
  const tools = [...document.querySelectorAll('.page-tools > *')].filter(visible).map((el) => ({ r: rect(el), t: (el.textContent || '').trim().slice(0, 10) }));
  const toolOverlaps = [];
  for (let i = 0; i < tools.length; i++) for (let j = i + 1; j < tools.length; j++) if (overlap(tools[i].r, tools[j].r)) toolOverlaps.push(tools[i].t + '×' + tools[j].t);

  // 底部对话入口 vs 单页导航
  const entry = document.querySelector('.composer-wrap .composer');
  const nav = document.querySelector('.slides-nav');
  const entryNavOverlap = entry && nav ? overlap(rect(entry), rect(nav)) : false;

  // 三栏是否互相压住
  const rail = document.querySelector('.rail');
  const stage = document.querySelector('.stage');
  const side = document.querySelector('.side');
  const railStage = rail && stage ? overlap(rect(rail), rect(stage)) : false;
  const stageSide = stage && side ? overlap(rect(stage), rect(side)) : false;

  // 顶栏是否超出视口
  const top = document.querySelector('.topbar');
  const topClipped = top ? top.scrollWidth > top.clientWidth + 2 : false;

  return JSON.stringify({ overflowX, tiny: tiny.slice(0, 6), tinyCount: tiny.length, smallBtns: smallBtns.slice(0, 6), smallBtnCount: smallBtns.length, topOverlaps, toolOverlaps, entryNavOverlap, railStage, stageSide, topClipped });
})()`;

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(800);

  for (const [w, h] of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
    await sleep(700);
    const a = JSON.parse(await evalIn(AUDIT));
    check(`${w}×${h} 无横向溢出`, !a.overflowX);
    check(`${w}×${h} 无过小文字（<11px）`, a.tinyCount === 0, a.tiny.map((t) => `${t.cls || t.tag}:${t.fs}`).join(','));
    check(`${w}×${h} 无过小按钮（<24px）`, a.smallBtnCount === 0, a.smallBtns.map((b) => `${b.text}:${b.h}`).join(','));
    check(`${w}×${h} 顶栏无重叠`, a.topOverlaps.length === 0, a.topOverlaps.join(','));
    check(`${w}×${h} 顶栏不裁切`, !a.topClipped);
    check(`${w}×${h} 工具栏无重叠`, a.toolOverlaps.length === 0, a.toolOverlaps.join(','));
    check(`${w}×${h} 对话入口不压单页导航`, !a.entryNavOverlap);
    check(`${w}×${h} 三栏互不遮挡`, !a.railStage && !a.stageSide);
  }

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 120));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
