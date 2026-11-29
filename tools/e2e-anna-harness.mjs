#!/usr/bin/env node
// 在 Anna 本地 harness（localhost:5180）里测真实 iframe：加载、无 /api 依赖、改稿、导出、刷新持久化。
// 前置：普通终端里已运行 `anna-app dev --no-llm --port 5180`
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const HARNESS = process.env.ANNA_HARNESS || 'http://127.0.0.1:5180/';

const ver = await fetch(`${CDP}/json/version`).then((r) => r.json()).catch(() => null);
if (!ver) {
  console.error('浏览器没起：先运行 tools/browser.ps1');
  process.exit(2);
}
const harnessUp = await fetch(HARNESS, { signal: AbortSignal.timeout(3000) })
  .then((r) => r.ok)
  .catch(() => false);
if (!harnessUp) {
  console.error(`Anna harness 没起（${HARNESS}）：先在普通终端运行 anna-app dev --no-llm --port 5180`);
  process.exit(2);
}

const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r, j) => (ws.onopen = r) || (ws.onerror = () => j(new Error('CDP'))));
let id = 0;
const pending = new Map();
const errors = [];
const requests = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || 'exception');
  if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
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
const inFrame = (expr) => evalIn(`(() => { const w = document.querySelector('iframe').contentWindow; return (${expr}); })()`);

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Network.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: HARNESS }, sessionId);
  await sleep(1500);

  // 等 app 在 iframe 里启动
  let ready = false;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    try {
      if (await inFrame('Boolean(w.__dsState && w.__dsState.session)')) {
        ready = true;
        break;
      }
    } catch {
      /* iframe 还没好 */
    }
  }
  check('App 在 Anna harness iframe 里启动', ready);
  if (!ready) throw new Error('app 未启动');

  const st = await inFrame(`JSON.stringify({ title: w.__dsState.session.title, pages: w.__dsState.session.pages.length, platform: w.__dsState.platformKind || '' })`);
  check('加载了稿子（不是空壳）', JSON.parse(st).pages > 0, st);

  check('Anna 下没有调用 /api/*', requests.every((u) => !/\/api\/(complete|fetch-image|image-search|health)/.test(u)), requests.filter((u) => /\/api\//.test(u)).slice(0, 3).join(','));

  // 改标题：走本地路由（不需要模型）
  await inFrame(`(() => {
    const d = w.document;
    const i = d.getElementById('input');
    i.value = '把第 1 页的标题改成「Anna Harness 标题」';
    d.querySelector('.composer .primary').click();
  })()`);
  await sleep(1200);
  const title1 = await inFrame(`w.__dsState.session.pages[0].title`);
  check('Anna 里能改稿（本地路由）', title1 === 'Anna Harness 标题', String(title1));

  // 导出：走 anna.files（harness 可能是 mock）
  await inFrame(`(() => { w.document.getElementById('exportBtn').click(); })()`);
  await sleep(2500);
  const exportNote = await inFrame(`[...w.document.querySelectorAll('#chatLogOverlay .msg, .chat-log .msg')].map(n => n.textContent).filter(t => /导出|保存|失败|pptx/i.test(t)).slice(-2).join(' | ')`);
  check('导出有结果（成功或明确报错）', Boolean(exportNote), String(exportNote).slice(0, 120));

  // 刷新后持久化（harness legacy storage 在进程内）
  await send('Page.navigate', { url: HARNESS }, sessionId);
  await sleep(2500);
  let ready2 = false;
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    try {
      if (await inFrame('Boolean(w.__dsState && w.__dsState.session)')) {
        ready2 = true;
        break;
      }
    } catch {
      /* ignore */
    }
  }
  const title2 = ready2 ? await inFrame(`w.__dsState.session.pages[0].title`) : '';
  check('刷新后内容还在（storage）', title2 === 'Anna Harness 标题', String(title2));

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));

  const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  const fs = await import('node:fs');
  fs.mkdirSync('docs/screenshots', { recursive: true });
  fs.writeFileSync('docs/screenshots/anna-harness-app.png', Buffer.from(shot.data, 'base64'));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
