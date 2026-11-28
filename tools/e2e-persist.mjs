#!/usr/bin/env node
// 持久化端到端：改一个字 → 刷新页面 → 内容还在；文档列表增长。
// 用法：node tools/e2e-persist.mjs [url]
import fs from 'node:fs';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';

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
  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId
  );

  // 干净的起点
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1200);
  await evalIn('localStorage.clear()');
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1400);

  const before = await evalIn('document.querySelectorAll(".card").length');
  check('首次打开有演示稿并落盘', before > 0, `${before} 张卡`);

  const edited = await evalIn(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const t = document.querySelectorAll('.card')[1].querySelector('.card-title');
    t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await sleep(40);
    t.textContent = '刷新后应该还在';
    t.dispatchEvent(new Event('blur'));
    await sleep(200);
    return document.querySelectorAll('.card')[1].querySelector('.card-title').textContent;
  })()`);
  check('编辑已提交', edited === '刷新后应该还在', edited);

  // 刷新
  await send('Page.reload', {}, sessionId);
  await sleep(1600);
  const after = await evalIn('document.querySelectorAll(".card")[1]?.querySelector(".card-title")?.textContent || ""');
  check('刷新后内容仍在', after === '刷新后应该还在', after);

  const libCount = await evalIn('JSON.parse(localStorage.getItem("ds.library.v1")||"[]").length');
  check('文档索引存在', libCount >= 1, `${libCount} 份`);

  const options = await evalIn('document.querySelectorAll("#deckSel option").length');
  check('顶栏能切换文档', options >= 1, `${options} 个选项`);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
