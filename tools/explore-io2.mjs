#!/usr/bin/env node
// 导入边界 + 窄桌面探索：加密/超大/超页数文件，以及 1024 宽布局。
// 用法：node tools/explore-io2.mjs [url]
import fs from 'node:fs';
import path from 'node:path';
import PptxGenJS from 'pptxgenjs';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const DIR = path.resolve('.tmp/io2');
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });

// 1) OLE 头（真实加密 pptx 的开头），后接垃圾
const enc = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(4096, 7)]);
fs.writeFileSync(path.join(DIR, 'encrypted.pptx'), enc);

// 2) 20MB 垃圾
fs.writeFileSync(path.join(DIR, 'huge-invalid.pptx'), Buffer.alloc(20 * 1024 * 1024, 0x41));

// 3) 70 页的合法 pptx
const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_WIDE';
for (let i = 0; i < 70; i++) {
  const s = pptx.addSlide();
  s.addText(`第 ${i + 1} 页标题`, { x: 0.6, y: 0.5, w: 8, h: 1, fontSize: 28 });
  s.addText(`第 ${i + 1} 页要点 A`, { x: 0.6, y: 1.8, w: 8, h: 0.5, fontSize: 16 });
  s.addText(`第 ${i + 1} 页要点 B`, { x: 0.6, y: 2.4, w: 8, h: 0.5, fontSize: 16 });
}
const many = await pptx.write({ outputType: 'nodebuffer' });
fs.writeFileSync(path.join(DIR, 'many-slides.pptx'), many);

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

const state = () =>
  evalIn(`(() => ({
    busy: Boolean(window.__dsState?.busy),
    cards: document.querySelectorAll('.card').length,
    lastMsg: [...document.querySelectorAll('.chat-log .msg')].slice(-1)[0]?.textContent?.slice(0, 90) || '',
    title: document.querySelector('.topbar .title')?.textContent,
  }))()`);

async function importFile(p) {
  const doc = await send('DOM.getDocument', {}, sessionId);
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#fileInput' }, sessionId);
  await send('DOM.setFileInputFiles', { files: [p], nodeId: node.nodeId }, sessionId);
  const t0 = Date.now();
  let settled = false;
  while (Date.now() - t0 < 15000) {
    await sleep(300);
    const s = await state();
    if (!s.busy && !/正在导入/.test(s.lastMsg)) {
      settled = true;
      break;
    }
  }
  return { settled, ms: Date.now() - t0, ...(await state()) };
}

const bugs = [];
const note = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) bugs.push(`${name} ${detail}`);
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('DOM.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1600);

  // 1) 加密头
  await evalIn('document.getElementById("importBtn").click()');
  await sleep(200);
  let r = await importFile(path.join(DIR, 'encrypted.pptx'));
  note('加密/非 zip 文件：快速失败且有提示', r.settled && /导入失败/.test(r.lastMsg), `${r.ms}ms ${r.lastMsg}`);

  // 2) 20MB 垃圾
  await evalIn('document.getElementById("importBtn").click()');
  await sleep(200);
  r = await importFile(path.join(DIR, 'huge-invalid.pptx'));
  note('20MB 垃圾文件：不卡死且报错', r.settled && r.ms < 10000 && /导入失败/.test(r.lastMsg), `${r.ms}ms ${r.lastMsg}`);

  // 3) 70 页：应截断到 60 页并导入，而不是整份失败
  await evalIn('document.getElementById("importBtn").click()');
  await sleep(200);
  r = await importFile(path.join(DIR, 'many-slides.pptx'));
  note('70 页导入：截断到 60 页而不是失败', r.settled && r.cards === 60, `${r.ms}ms cards=${r.cards} msg=${r.lastMsg}`);
  note('70 页导入：提示里说明已截断', /截断/.test(r.lastMsg), r.lastMsg);

  // 4) 1024 宽桌面
  await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await sleep(800);
  const layout = await evalIn(`(() => {
    const rect = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left) }; };
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyOverflowX: document.documentElement.scrollWidth > window.innerWidth,
      rail: rect('.rail'),
      board: rect('#boardWrap'),
      chat: rect('.chat'),
      topbar: rect('.topbar'),
      composer: rect('.composer'),
      cards: document.querySelectorAll('.card').length,
      firstCard: rect('.card'),
    };
  })()`);
  const noOverflow = layout.scrollWidth <= layout.innerWidth + 1;
  const chatOk = layout.chat && layout.chat.w >= 200;
  const boardOk = layout.board && layout.board.w >= 300;
  note('1024 宽：无横向溢出', noOverflow, JSON.stringify({ scrollWidth: layout.scrollWidth, innerWidth: layout.innerWidth }));
  note('1024 宽：三栏都在', chatOk && boardOk && layout.rail?.w > 0, JSON.stringify({ rail: layout.rail?.w, board: layout.board?.w, chat: layout.chat?.w }));
  note('1024 宽：卡片可读（宽 >= 200）', (layout.firstCard?.w || 0) >= 200, `cards=${layout.cards} firstCard=${layout.firstCard?.w}`);

  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  fs.writeFileSync('.tmp/width-1024.png', Buffer.from(data, 'base64'));
  console.log('screenshot → .tmp/width-1024.png');

  note('全程无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));

  console.log('\n发现的问题：');
  if (!bugs.length) console.log('  （无）');
  for (const b of bugs) console.log('  - ' + b);
  process.exitCode = bugs.length ? 1 : 0;
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
