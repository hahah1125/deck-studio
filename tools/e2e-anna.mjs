#!/usr/bin/env node
// Anna 适配：?anna=1 模拟宿主（LLM 不支持工具、无外网）。
// 验证：对话走文字 JSON 协议能改稿；联网找图/抓图给出明确降级提示。
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?anna=1&view=board&fresh=1';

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
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  check('Anna 模拟模式启动（稿子已加载）', (await evalIn('__dsState.session.pages.length')) === 6, `${await evalIn('__dsState.session.pages.length')} 页`);

  // 对话走 legacy JSON：改第 3 页标题
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '第 3 页的标题改短一点'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(2000);
  const title3 = await evalIn('__dsState.session.pages[2].title');
  const reply = await evalIn(`[...document.querySelectorAll('#chatLogOverlay .msg.assistant')].slice(-1)[0]?.textContent || ''`);
  check('Anna 下对话能改稿（文字 JSON 协议）', title3 === 'MOCK 短标题' && /改短/.test(reply), `${title3} / ${reply.slice(0, 40)}`);

  // 联网找图：明确降级
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(600);
  await evalIn('document.getElementById("bgBtn").click()');
  await sleep(250);
  await evalIn('document.querySelector(\'#bgMenu [data-bg="search"]\').click()');
  await sleep(600);
  const notes1 = await evalIn(`[...document.querySelectorAll('#chatLogOverlay .msg.note')].map(n => n.textContent).join(' | ')`);
  check('Anna 下联网找图给出降级提示', /当前宿主不支持联网找图|Anna 里联网找图不可用/.test(notes1), notes1.slice(-60));
  check('没有打开搜图弹层', (await evalIn('document.getElementById("imgSearch").hidden')) === true);

  // 抓图动作：明确降级
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '把 https://example.com/a.png 这张图放到第 2 页'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(1200);
  const notes2 = await evalIn(`[...document.querySelectorAll('#chatLogOverlay .msg.note')].map(n => n.textContent).join(' | ')`);
  check('Anna 下抓图动作给出降级提示', /不支持图片抓取|不能由窗口直接抓图/.test(notes2), notes2.slice(-80));

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
