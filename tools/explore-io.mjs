#!/usr/bin/env node
// 导入/导出探索：空稿导出、坏文件导入、导入中切项目、重复导出、生成中导出。
// 用法：node tools/explore-io.mjs [url]
import fs from 'node:fs';
import path from 'node:path';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const DL = path.resolve('.tmp/io-downloads');
const BAD = path.resolve('.tmp/not-a-pptx.pptx');

fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });
fs.mkdirSync(path.dirname(BAD), { recursive: true });
fs.writeFileSync(BAD, '这不是 pptx，只是一段文本');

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
  if (m.method === 'Page.javascriptDialogOpening') errors.push(`dialog:${m.params.type}`);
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

async function click(selector, index = 0) {
  const pos = await evalIn(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2), w: Math.round(r.width) }; })()`);
  if (!pos || pos.w === 0) return false;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(300);
  return true;
}

const state = () =>
  evalIn(`(() => ({
    busy: Boolean(window.__dsState?.busy),
    pending: Boolean(document.querySelector('.chat-log .msg.pending')),
    cards: document.querySelectorAll('.card').length,
    lastMsg: [...document.querySelectorAll('.chat-log .msg')].slice(-1)[0]?.textContent?.slice(0, 70) || '',
    title: document.querySelector('.topbar .title')?.textContent,
  }))()`);

const files = () => fs.readdirSync(DL).filter((f) => f.endsWith('.pptx'));

async function importFile(p) {
  const doc = await send('DOM.getDocument', {}, sessionId);
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#fileInput' }, sessionId);
  if (!node.nodeId) return false;
  await send('DOM.setFileInputFiles', { files: [p], nodeId: node.nodeId }, sessionId);
  await sleep(900);
  return true;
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
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1600);

  // 1) 空稿导出：应被明确拒绝，而不是产出一个空 pptx
  await click('#addProjBtn');
  let s = await state();
  const emptyCards = s.cards;
  const filesBefore = files().length;
  await click('#exportBtn');
  await sleep(1500);
  s = await state();
  const emptyFiles = files().length;
  note('空稿导出被明确拒绝', emptyCards === 0 && emptyFiles === filesBefore && /没有页|加一页/.test(s.lastMsg), `files=${emptyFiles} msg=${s.lastMsg}`);

  // 2) 坏文件导入
  await evalIn('document.getElementById("importBtn").click()');
  await sleep(200);
  const okImport = await importFile(BAD);
  s = await state();
  note('坏文件导入给出可读错误', okImport && /导入失败|不是有效|无效/.test(s.lastMsg) && !s.busy, `msg=${s.lastMsg}`);

  // 3) 正常导入
  const good = path.resolve('test/fixtures/sample-deck.pptx');
  await evalIn('document.getElementById("importBtn").click()');
  await sleep(200);
  await importFile(good);
  s = await state();
  note('正常导入成功', s.cards === 3 && /导入完成/.test(s.lastMsg), JSON.stringify(s));

  // 4) 导入后切项目：导入的稿子应保留在列表
  const projBefore = await evalIn('document.querySelectorAll(".projrow").length');
  await click('.projrow', 0);
  await sleep(800);
  const projAfter = await evalIn('document.querySelectorAll(".projrow").length');
  note('导入的稿子留在项目列表', projAfter === projBefore, `${projBefore} → ${projAfter}`);

  // 5) 重复导出（连点两次）
  const beforeFiles = files().length;
  await click('#exportBtn');
  await sleep(300);
  await click('#exportBtn');
  await sleep(2500);
  const afterFiles = files().length;
  note('连点导出不会卡住', (await state()).busy === false, `files ${beforeFiles} → ${afterFiles}`);

  // 6) 生成中导出：应被拒绝而不是产出半成品
  await evalIn(`(() => { window.__origFetch = window.fetch; window.fetch = (u, o) => String(u).includes('/api/complete') ? new Promise((res) => setTimeout(() => window.__origFetch(u, o).then(res), 2500)) : window.__origFetch(u, o); })()`);
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '慢速导出测试'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(600);
  const midBusy = (await state()).busy;
  await click('#exportBtn');
  await sleep(300);
  const during = await state();
  await sleep(6000);
  await evalIn('window.fetch = window.__origFetch');
  note('生成中导出被拦下', midBusy === true && /正在生成/.test(during.lastMsg), `busy=${midBusy} msg=${during.lastMsg}`);

  note('全程无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));

  console.log('\n发现的问题：');
  if (!bugs.length) console.log('  （无）');
  for (const b of bugs) console.log('  - ' + b);
  process.exitCode = bugs.length ? 1 : 0;
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
