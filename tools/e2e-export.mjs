#!/usr/bin/env node
// 导出端到端：真实浏览器点"导出 .pptx" → 等文件落地 → 用自家解析器读回来校验。
// 用法：node tools/e2e-export.mjs [url]
import fs from 'node:fs';
import path from 'node:path';
import { readPptxBuffer } from '../bundle/core/pptx.js';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const DL = path.resolve('.tmp/downloads');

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
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    return;
  }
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

const out = [];
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId
  );
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1500);

  const pages = await send(
    'Runtime.evaluate',
    { expression: 'document.querySelectorAll(".card").length', returnByValue: true },
    sessionId
  );
  const cardCount = pages.result.value;

  await send('Runtime.evaluate', { expression: 'document.getElementById("exportBtn").click()' }, sessionId);

  let file = null;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const files = fs.readdirSync(DL).filter((f) => f.endsWith('.pptx'));
    if (files.length) {
      file = path.join(DL, files[0]);
      break;
    }
  }

  check('点导出后有文件落地', Boolean(file), file ? path.basename(file) : '没有文件');
  check('文件名是 .pptx', Boolean(file && file.endsWith('.pptx')));

  if (file) {
    const buf = fs.readFileSync(file);
    const parsed = await readPptxBuffer(buf);
    check('文件能被解析', parsed.count > 0, `${parsed.count} 页 / ${(buf.length / 1024).toFixed(0)}KB`);
    check('页数与看板一致', parsed.count === cardCount, `${parsed.count} vs ${cardCount}`);
    check('第一页有标题文本', Boolean(parsed.slides[0].title), parsed.slides[0].title);
  }

  check('导出过程无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
