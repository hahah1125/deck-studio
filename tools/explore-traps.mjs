#!/usr/bin/env node
// 压力探索：慢模型下生成中切项目、模型报错时是否永久卡住。
// 用法：node tools/explore-traps.mjs [url]
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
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

async function click(selector, index = 0) {
  const pos = await evalIn(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  if (!pos) return false;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(200);
  return true;
}

const state = () =>
  evalIn(`(() => ({
    busy: Boolean(window.__dsState?.busy),
    pending: Boolean(document.querySelector('.chat-log .msg.pending')),
    cards: document.querySelectorAll('.card').length,
    projects: document.querySelectorAll('.projrow').length,
    title: document.querySelector('.topbar .title')?.textContent,
    lastMsg: [...document.querySelectorAll('.chat-log .msg')].slice(-1)[0]?.textContent?.slice(0, 80) || '',
    undoDisabled: document.getElementById('undoBtn')?.disabled,
  }))()`);

const bugs = [];
const note = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) bugs.push(`${name} ${detail}`);
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1600);

  const before = await state();

  // 1) 慢生成中途切项目
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '慢速生成主题'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(800); // 大纲调用还在飞
  const mid = await state();
  await click('.projrow', 0); // 切走
  await sleep(3000);
  const after = await state();
  note('生成中切项目后不卡住', after.busy === false && after.pending === false, `mid.busy=${mid.busy} → after.busy=${after.busy}`);
  note('切回去的稿子没被写坏', after.cards === before.cards || after.cards > 0, `cards=${after.cards}`);

  // 2) 切回被中断的项目，看它状态是否一致（不无限 pending）
  await click('.projrow', 1);
  await sleep(1200);
  const resumed = await state();
  note('被中断的项目可再次打开', resumed.busy === false, JSON.stringify(resumed));

  // 3) 模型报错：让上游不可用（把 API key 置空的服务在另一个端口；这里直接打错地址测超时/错误）
  //    改为直接请求一个不存在的路径来模拟失败
  await evalIn(`(() => { window.__origFetch = window.fetch; window.fetch = (u, o) => (String(u).includes('/api/complete') ? Promise.resolve(new Response(JSON.stringify({ error: 'boom' }), { status: 500, headers: { 'Content-Type': 'application/json' } })) : window.__origFetch(u, o)); })()`);
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '这页讲什么'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(1200);
  const failed = await state();
  note('模型报错时给出提示且不卡住', failed.busy === false && failed.pending === false && /出错了|失败/.test(failed.lastMsg), JSON.stringify(failed));
  await evalIn('window.fetch = window.__origFetch');

  note('全程无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));

  console.log('\n发现的问题：');
  if (!bugs.length) console.log('  （无）');
  for (const b of bugs) console.log('  - ' + b);
  process.exitCode = bugs.length ? 1 : 0;
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
