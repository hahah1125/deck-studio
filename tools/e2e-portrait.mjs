#!/usr/bin/env node
// 竖图进 16:9 图位：导出的 pptx 里图片本身应为 16:9（预览 cover，不被拉扁）。
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from '../bundle/core/pptx.js';

const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const DL = path.resolve('.tmp/portrait-dl');
fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });

function jpegSize(buf) {
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) {
      i += 1;
      continue;
    }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    i += 2 + len;
  }
  return null;
}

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
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  await evalIn('document.querySelectorAll(".thumb")[2].click()');
  await sleep(400);
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(700);
  const pos = await evalIn(`(() => { const el = document.querySelector('.slide-fit [data-field="media"]'); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(300);
  const doc = await send('DOM.getDocument', {}, sessionId);
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#imageInput' }, sessionId);
  await send('DOM.setFileInputFiles', { files: [path.resolve('.tmp/portrait.png')], nodeId: node.nodeId }, sessionId);
  await sleep(1500);

  const dom = await evalIn(`JSON.stringify((() => { const img = document.querySelector('.slide-fit [data-field="media"] img'); return { fit: getComputedStyle(img).objectFit, ratio: +(img.getBoundingClientRect().width / img.getBoundingClientRect().height).toFixed(2) }; })())`);
  check('预览是 cover（按框裁切）', JSON.parse(dom).fit === 'cover', dom);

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
  if (!file) {
    check('导出文件存在', false);
  } else {
    const zip = await readZip(fs.readFileSync(file));
    const parts = [...zip.keys()].filter((n) => /^ppt\/media\/.+\.(jpe?g|png)$/i.test(n));
    let ratio = null;
    let dims = null;
    for (const part of parts) {
      const buf = zip.get(part);
      if (/\.jpe?g$/i.test(part)) {
        dims = jpegSize(buf);
      } else {
        const w = buf.readUInt32BE(16);
        const h = buf.readUInt32BE(20);
        dims = { w, h };
      }
      if (dims) {
        ratio = dims.w / dims.h;
        break;
      }
    }
    const ok = Boolean(dims) && Math.abs(ratio - 16 / 9) < 0.06;
    check('pptx 内图片按 16:9 裁切（不再拉扁）', ok, dims ? `${dims.w}×${dims.h} ratio=${ratio?.toFixed(2)}` : '无图');
  }

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
