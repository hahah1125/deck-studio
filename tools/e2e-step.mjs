#!/usr/bin/env node
// 逐步模式端到端：出大纲后必须停下等确认；确认后才逐页写内容。
// 用法：node tools/e2e-step.mjs [url]
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1&mode=step';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const TOPIC = process.env.TOPIC || '珠海航展';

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
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1500);

  const modeOn = await evalIn('document.querySelector("#modeSeg [data-mode=step]").classList.contains("is-on")');
  check('URL 参数把模式切成逐步', modeOn === true);

  await evalIn(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(TOPIC)}; document.querySelector('.composer .primary').click(); })()`);

  // 等大纲出来（出现确认按钮）
  let confirmReady = false;
  for (let i = 0; i < 40; i++) {
    await sleep(400);
    confirmReady = await evalIn('Boolean(document.getElementById("confirmOutline"))');
    if (confirmReady) break;
  }
  check('大纲出来后停下等确认', confirmReady);

  const before = await evalIn(`JSON.stringify({
    cards: document.querySelectorAll('.card').length,
    bullets: __dsState.session.pages.filter(p => (p.bullets || []).length).length,
    notes: __dsState.session.pages.filter(p => p.notes).length
  })`);
  const b = JSON.parse(before);
  check('确认前没有正文', b.bullets === 0 && b.notes === 0, before);
  check('确认前已有结构', b.cards >= 3, `${b.cards} 页`);

  await evalIn('document.getElementById("confirmOutline").click()');

  let done = false;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    done = await evalIn(`[...document.querySelectorAll('.chat-log .msg')].some((n) => /完成：|已停止/.test(n.textContent))`);
    if (done) break;
  }
  const after = await evalIn(`JSON.stringify({
    bullets: __dsState.session.pages.filter(p => (p.bullets || []).length).length,
    done: [...document.querySelectorAll('.chat-log .msg')].some((n) => /完成：/.test(n.textContent))
  })`);
  const a = JSON.parse(after);
  check('确认后才写正文', a.done && a.bullets > 0, after);
  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
