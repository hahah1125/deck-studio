#!/usr/bin/env node
// 素材导入：多选图片 → assets/ → 点素材分配到当前页 → 刷新仍在。
// 用法：node tools/e2e-assets.mjs [url]
import fs from 'node:fs';
import path from 'node:path';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const IMG1 = path.resolve('.tmp/test-image.png');
const IMG2 = path.resolve('.tmp/noise.png');

for (const f of [IMG1, IMG2]) if (!fs.existsSync(f)) {
  console.error(`缺测试图：${f}`);
  process.exit(2);
}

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
  await send('DOM.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  // 多选导入两张素材
  await evalIn('document.getElementById("assetsBtn").click()');
  await sleep(300);
  {
    const doc = await send('DOM.getDocument', {}, sessionId);
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#assetsInput' }, sessionId);
    await send('DOM.setFileInputFiles', { files: [IMG1, IMG2], nodeId: node.nodeId }, sessionId);
  }
  await sleep(2500);

  const assets = await evalIn(`JSON.stringify([...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('assets/')).map(r => r.dataset.path))`);
  const assetPaths = JSON.parse(assets);
  check('两张素材进入 assets/', assetPaths.length === 2, `${assetPaths.length} 个`);
  check('素材库显示在文件树里', assetPaths.every((p) => p.startsWith('assets/')), assets);

  // 点第一张素材 → 分配到当前页
  const before = await evalIn('JSON.stringify(__dsState.session.pages.map(p => Boolean(p.media?.[0]?.src)))');
  await evalIn(`document.querySelector('#fileList .filerow[data-path="${assetPaths[0]}"]').click()`);
  await sleep(900);
  const after = await evalIn('JSON.stringify(__dsState.session.pages.map(p => Boolean(p.media?.[0]?.src)))');
  const assetsAfter = await evalIn(`JSON.stringify([...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('assets/')).length)`);
  const unassigned = await evalIn(`JSON.stringify(Object.values(__dsState.files).filter(f => f.kind === 'binary' && f.assetId).length)`);
  check('点素材能分配到当前页', /true/.test(after) && after !== before, `${before} → ${after}`);
  check('分配后素材库少一张（变成挂页的图片）', JSON.parse(unassigned) === 1 && JSON.parse(assetsAfter) === 2, `未分配=${unassigned} assets文件=${assetsAfter}`);

  // 刷新后：已分配图片仍在，剩余素材还在
  const deckId = await evalIn('__dsState.session.id');
  await send('Page.navigate', { url: URL_.replace(/[?&]fresh=1/, '') + `&d=${deckId}` }, sessionId);
  await sleep(2000);
  const afterReload = await evalIn('JSON.stringify({ media: __dsState.session.pages.map(p => Boolean(p.media?.[0]?.src)), unassigned: Object.values(__dsState.files).filter(f => f.kind === "binary" && f.assetId).length })');
  const r = JSON.parse(afterReload);
  check('刷新后图片与素材都在', /true/.test(JSON.stringify(r.media)) && r.unassigned === 1, afterReload);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
