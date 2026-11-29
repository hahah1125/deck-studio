#!/usr/bin/env node
// 背景：文件导入 / 清除 / 应用到所有页 / 联网找图（fetch 桩）。
import fs from 'node:fs';
import path from 'node:path';

const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const IMG = path.resolve('.tmp/test-image.png');
const DATA = `data:image/png;base64,${fs.readFileSync(IMG).toString('base64')}`;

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
  await send('DOM.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(700);

  // 背景菜单
  await evalIn('document.getElementById("bgBtn").click()');
  await sleep(300);
  const menuItems = await evalIn(`[...document.querySelectorAll('#bgMenu [data-bg]')].map(b=>b.dataset.bg).join(',')`);
  check('背景菜单包含导入/找图/清除/应用全部', /import/.test(menuItems) && /search/.test(menuItems) && /clear/.test(menuItems) && /all/.test(menuItems), menuItems);

  // 文件导入
  await evalIn('document.querySelector(\'#bgMenu [data-bg="import"]\').click()');
  await sleep(300);
  {
    const doc = await send('DOM.getDocument', {}, sessionId);
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#bgInput' }, sessionId);
    await send('DOM.setFileInputFiles', { files: [IMG], nodeId: node.nodeId }, sessionId);
  }
  await sleep(1500);
  const bg1 = await evalIn(`JSON.stringify({ has: Boolean(__dsState.session.pages[__dsState.active].background), dom: Boolean(document.querySelector('.slide .slide-bg')) })`);
  check('导入图片设为背景', JSON.parse(bg1).has && JSON.parse(bg1).dom, bg1);

  // 清除
  await evalIn('document.getElementById("bgBtn").click()');
  await sleep(250);
  await evalIn('document.querySelector(\'#bgMenu [data-bg="clear"]\').click()');
  await sleep(700);
  check('清除背景', JSON.parse(await evalIn('JSON.stringify(__dsState.session.pages[__dsState.active].background || null)')) === null);

  // 再次导入并应用到所有页
  await evalIn('document.getElementById("bgBtn").click()');
  await sleep(250);
  await evalIn('document.querySelector(\'#bgMenu [data-bg="import"]\').click()');
  await sleep(300);
  {
    const doc = await send('DOM.getDocument', {}, sessionId);
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#bgInput' }, sessionId);
    await send('DOM.setFileInputFiles', { files: [IMG], nodeId: node.nodeId }, sessionId);
  }
  await sleep(1300);
  await evalIn('document.getElementById("bgBtn").click()');
  await sleep(250);
  await evalIn('document.querySelector(\'#bgMenu [data-bg="all"]\').click()');
  await sleep(700);
  const allBg = await evalIn('(__dsState.session.pages.filter(p => p.background && p.background.src).length)');
  check('应用到所有页', allBg === 6, `${allBg} 页`);

  // 联网找图（fetch 桩）
  await evalIn(`(() => {
    window.__origFetch = window.fetch;
    const DATA = ${JSON.stringify(DATA)};
    window.fetch = (u, o) => {
      const url = String(u);
      if (url.startsWith('/api/image-search')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, items: [
          { title: '测试图 A', thumb: DATA, url: 'https://example.com/a.png', license: 'CC0', source: 'https://example.com/a' },
        ] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      if (url === '/api/fetch-image') {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, dataUrl: DATA }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return window.__origFetch(u, o);
    };
  })()`);

  await evalIn('document.getElementById("bgBtn").click()');
  await sleep(250);
  await evalIn('document.querySelector(\'#bgMenu [data-bg="search"]\').click()');
  await sleep(400);
  check('联网找图弹层打开', await evalIn('!document.getElementById("imgSearch").hidden'));
  await evalIn(`(() => { const i = document.getElementById('imgSearchInput'); i.value = '测试'; document.getElementById('imgSearchGo').click(); })()`);
  await sleep(800);
  const cards = await evalIn('document.querySelectorAll("#imgSearchResults .res-card").length');
  check('搜索返回结果卡片', cards === 1, `${cards} 张`);
  await evalIn('(() => { const s = document.getElementById("imgSearchMode"); s.value = "background"; })()');
  await evalIn('document.querySelector("#imgSearchResults [data-use]").click()');
  await sleep(1200);
  const bg2 = await evalIn('JSON.stringify({ has: Boolean(__dsState.session.pages[__dsState.active].background), source: __dsState.session.pages[__dsState.active].background?.source || "" })');
  check('用搜索结果设为背景并记录来源', JSON.parse(bg2).has && /example\.com/.test(JSON.parse(bg2).source), bg2);

  await evalIn('window.fetch = window.__origFetch');
  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
