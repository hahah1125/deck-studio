#!/usr/bin/env node
// 冲突测试第二组：并发、双标签页、覆盖层撤销、容量边界、agent 覆盖手改。
// 用法：node tools/e2e-conflict2.mjs [url]
import fs from 'node:fs';
import path from 'node:path';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const DL = path.resolve('.tmp/conflict2-downloads');
const IMG = path.resolve('.tmp/noise.png');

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

async function openPage(url) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('DOM.enable', {}, sessionId);
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url }, sessionId);
  await sleep(1800);
  return { targetId, sessionId };
}

const mkEval = (sessionId) => async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};

const out = [];
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};
const info = (name, detail = '') => console.log(`ℹ ${name}${detail ? '  ' + detail : ''}`);

const pageA = await openPage(URL_);
const evalA = mkEval(pageA.sessionId);
const INV = `JSON.stringify({
  pages: __dsState.session.pages.length,
  cards: document.querySelectorAll('.card').length,
  outline: document.querySelectorAll('.orow').length,
  thumbs: document.querySelectorAll('.thumb').length,
  files: [...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('pages/')).length,
})`;
const consistent = async (ev) => {
  const s = JSON.parse(await ev(INV));
  return s.pages === s.outline && s.outline === s.thumbs && s.thumbs === s.files && (s.cards === 0 || s.cards === s.pages);
};

try {
  // 1) 导出与导入同时进行
  await evalA('document.getElementById("exportBtn").click()');
  await sleep(120);
  await evalA('document.getElementById("importBtn").click()');
  await sleep(250);
  {
    const doc = await send('DOM.getDocument', {}, pageA.sessionId);
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#fileInput' }, pageA.sessionId);
    await send('DOM.setFileInputFiles', { files: [path.resolve('test/fixtures/sample-deck.pptx')], nodeId: node.nodeId }, pageA.sessionId);
  }
  await sleep(3000);
  const afterBoth = await evalA(INV);
  const filesNow = fs.readdirSync(DL).filter((f) => f.endsWith('.pptx')).length;
  check('导入与导出同时：都完成且状态一致', filesNow >= 1 && (await consistent(evalA)) && JSON.parse(afterBoth).pages === 3, `files=${filesNow} ${afterBoth}`);
  check('并发后覆盖层/输入未卡死', (await evalA('window.__dsState.busy === false')) === true);

  // 2) 覆盖层开着按 Ctrl+Z
  await evalA('document.getElementById("chatDock").click()');
  await sleep(200);
  await evalA(`(() => { const i = document.getElementById('inputOverlay'); i.value = '把第 1 页的标题改成「撤销测试标题」'; document.querySelector('.chat-panel .primary').click(); })()`);
  await sleep(800);
  const titleAfterEdit = await evalA('__dsState.session.pages[0].title');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90 }, pageA.sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90 }, pageA.sessionId);
  await sleep(500);
  const titleAfterUndo = await evalA('__dsState.session.pages[0].title');
  const overlayStill = await evalA('!document.getElementById("chatOverlay").hidden');
  check('覆盖层里 Ctrl+Z 能撤销且层不关', titleAfterEdit === '撤销测试标题' && titleAfterUndo !== '撤销测试标题' && overlayStill, `${titleAfterEdit} → ${titleAfterUndo}`);

  // 3) 容量边界：连续给多页放图，触发 220KB 提示
  await evalA('document.getElementById("chatClose").click()');
  await sleep(200);
  await evalA('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(600);
  const setImg = async (idx) => {
    await evalA(`document.querySelector("#viewSeg [data-view=slides]").click()`);
    await sleep(250);
    await evalA(`document.querySelectorAll(".thumb")[${idx}]?.click()`);
    await sleep(300);
    // 先切成带图位的版式，否则没有可点的图位
    await evalA(`document.querySelector('#layoutSeg [data-layout=left-image]')?.click()`);
    await sleep(350);
    const pos = await evalA(`(() => { const el = document.querySelector('.slide-fit [data-field="media"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
    if (!pos) return false;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, pageA.sessionId);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, pageA.sessionId);
    await sleep(250);
    const doc = await send('DOM.getDocument', {}, pageA.sessionId);
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#imageInput' }, pageA.sessionId);
    await send('DOM.setFileInputFiles', { files: [IMG], nodeId: node.nodeId }, pageA.sessionId);
    await sleep(1200);
    return true;
  };
  let placed = 0;
  for (const idx of [2, 1, 0]) if (await setImg(idx)) placed += 1;
  const sizeWarn = await evalA(`[...document.querySelectorAll('.chat-log .msg.note')].some(n => /接近 Anna/.test(n.textContent))`);
  const sizeKB = await evalA('Math.round(JSON.stringify(__dsState.files).length / 1024)');
  check('连续放图后触发容量提示', placed === 3 && sizeWarn === true, `placed=${placed} size≈${sizeKB}KB warned=${sizeWarn}`);
  info('工程体积', `${sizeKB}KB（Anna 单值上限 256KB）`);

  // 4) agent 跑到一半用户手动改同一页（已知缺口：会被覆盖）
  await evalA('document.querySelector("#viewSeg [data-view=board]").click()');
  await sleep(300);
  await evalA(`(() => {
    window.__origFetch = window.fetch;
    window.fetch = (u, o) => String(u).includes('/api/complete')
      ? new Promise((res) => setTimeout(() => res(window.__origFetch(u, o)), 1200))
      : window.__origFetch(u, o);
  })()`);
  await evalA(`window.__dsAgent('整份稿补备注')`);
  await sleep(1600); // agent 还在跑
  await evalA(`(() => { const i = document.getElementById('input'); i.value = '把第 1 页的结论改成「用户手改」'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(500);
  await evalA('window.fetch = window.__origFetch');
  for (let i = 0; i < 30; i++) {
    await sleep(400);
    if (await evalA('!document.querySelector(".chat-log .msg.pending") && !window.__dsState.busy')) break;
  }
  const finalLead = await evalA('__dsState.session.pages[0].lead');
  info('agent 与手改冲突', `最终第 1 页结论 = ${JSON.stringify(finalLead)}（已知缺口：agent 会覆盖手改，deck_diff 未接）`);
  check('冲突后状态一致、无异常', (await consistent(evalA)) === true, finalLead);

  // 5) 双标签页：两个页面改同一工程，最后写赢
  const deckId = await evalA('__dsState.session.id');
  const base = URL_.replace(/[?&]fresh=1/, '').split('?')[0];
  const pageB = await openPage(`${base}?d=${deckId}`);
  const evalB = mkEval(pageB.sessionId);
  const sameDeck = deckId === (await evalB('__dsState.session.id'));
  check('两个标签页打开同一工程', sameDeck === true, `${deckId}`);

  await evalA(`(() => { const i = document.getElementById('input'); i.value = '把第 2 页的标题改成「A 标签改的」'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(700);
  await evalB(`(() => { const i = document.getElementById('input'); i.value = '把第 2 页的结论改成「B 标签改的」'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(900);
  // A 刷新，看到的是最后写入者的版本
  await send('Page.navigate', { url: URL_.replace(/[?&]fresh=1/, '') }, pageA.sessionId);
  await sleep(1800);
  const afterReload = await evalA('JSON.stringify({ title: __dsState.session.pages[1].title, lead: __dsState.session.pages[1].lead })');
  info('双标签最后写赢', afterReload);
  check('双标签后页面仍可正常加载', (await consistent(evalA)) === true, afterReload);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 200));
} finally {
  await send('Target.closeTarget', { targetId: pageA.targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
