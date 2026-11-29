#!/usr/bin/env node
// 意图通道端到端：模拟"主 agent 推 update_app_view"→ 窗口执行改稿/换主题。
// 本地平台把入口挂在 window.__dsIntent 上，所以可以直接投递。
// 用法：node tools/e2e-intent.mjs [url]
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
  await sleep(1600);

  check('本地入口已挂载', (await evalIn('typeof window.__dsIntent')) === 'function');

  const before = await evalIn('document.querySelectorAll(".card")[1].querySelector(".card-lead")?.textContent || ""');
  check('改稿前是演示内容', /规模创纪录/.test(before), before);

  await evalIn(`window.__dsIntent({ action: 'edit_page', page: 2, instruction: '换成左右对比' })`);

  let changed = false;
  for (let i = 0; i < 30; i++) {
    await sleep(400);
    changed = await evalIn(`/MOCK 结论/.test(document.querySelectorAll('.card')[1].querySelector('.card-lead')?.textContent || '')`);
    if (changed) break;
  }
  check('意图触发单页改写', changed === true);
  const chat = await evalIn('[...document.querySelectorAll(".chat-log .msg")].map((n) => n.textContent).slice(-2)');
  check('聊天里回执了第 2 页', chat.some((m) => /第 2 页已按要求改好/.test(m)), chat.join(' | '));

  // 撤销：意图改稿也走 ops，应该能退
  await evalIn(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))`);
  await sleep(300);
  const afterUndo = await evalIn('document.querySelectorAll(".card")[1].querySelector(".card-lead")?.textContent || ""');
  check('Ctrl+Z 能撤销 agent 的改动', /规模创纪录/.test(afterUndo), afterUndo);

  // 换主题
  await evalIn(`window.__dsIntent({ action: 'restyle', theme: 'warm' })`);
  await sleep(300);
  const theme = await evalIn('JSON.parse(localStorage.getItem("ds.library.v1")||"[]")?.[0]?.theme || ""');
  check('换主题意图生效', theme === 'warm', theme);

  // 越界页
  await evalIn(`window.__dsIntent({ action: 'edit_page', page: 99, instruction: 'x' })`);
  await sleep(200);
  const lastMsg = await evalIn('[...document.querySelectorAll(".chat-log .msg")].pop()?.textContent || ""');
  check('越界页给出明确提示', /不存在/.test(lastMsg), lastMsg);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
