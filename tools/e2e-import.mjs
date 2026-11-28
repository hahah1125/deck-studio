#!/usr/bin/env node
// 导入端到端：把测试 fixture 塞进文件选择器 → 断言导入成页、聊天有提示。
// 用法：node tools/e2e-import.mjs [url]
import path from 'node:path';
import fs from 'node:fs';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const FIXTURE = path.resolve('test/fixtures/sample-deck.pptx');

if (!fs.existsSync(FIXTURE)) {
  console.error('缺少 fixture：先运行 python test/fixtures/make-pptx.py');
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

const out = [];
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};

const evalIn = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('DOM.enable', {}, sessionId);
  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId
  );
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1500);

  const doc = await send('DOM.getDocument', {}, sessionId);
  const node = await send(
    'DOM.querySelector',
    { nodeId: doc.root.nodeId, selector: '#fileInput' },
    sessionId
  );
  check('页面上有文件入口', Boolean(node.nodeId), String(node.nodeId));

  await send('DOM.setFileInputFiles', { files: [FIXTURE], nodeId: node.nodeId }, sessionId);
  await sleep(1200);

  // 有些环境不会自动触发 change，兜底再派发一次
  const cards = await evalIn('document.querySelectorAll(".card").length');
  if (cards < 3) {
    await evalIn(
      `(() => { const el = document.getElementById('fileInput'); el.dispatchEvent(new Event('change', { bubbles: true })); })()`
    );
    await sleep(1200);
  }

  const after = await evalIn('document.querySelectorAll(".card").length');
  const msgs = await evalIn('[...document.querySelectorAll(".chat-log .msg")].map(n => n.textContent)');
  const title = await evalIn('document.querySelector(".topbar .title").textContent');

  check('导入后出现 3 页', after === 3, `${after} 张卡`);
  check('聊天提示导入完成', msgs.some((m) => /导入完成：3 页/.test(m)), msgs.slice(-1)[0]);
  check('标题取自第一页', /珠海航展/.test(title), title);
  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
