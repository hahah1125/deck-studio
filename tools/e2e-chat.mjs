#!/usr/bin/env node
// 对话端到端：一句话改当前稿（不新建）、有模型回话、动作落到页面上、历史可恢复。
// 用法：node tools/e2e-chat.mjs [url]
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

const say = async (text) => {
  const before = await evalIn('document.querySelectorAll(".chat-log .msg.assistant").length');
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = ${JSON.stringify(text)}; document.querySelector('.composer .primary').click(); })()`);
  for (let i = 0; i < 40; i++) {
    await sleep(400);
    const state = await evalIn(`(() => ({
      assistants: document.querySelectorAll('.chat-log .msg.assistant').length,
      pending: Boolean(document.querySelector('.chat-log .msg.pending')),
    }))()`);
    if (state.assistants > before && !state.pending) return;
  }
  throw new Error(`等回复超时：${text}`);
};

const notes = () => evalIn(`[...document.querySelectorAll('.chat-log .msg.note')].map(n => n.textContent).slice(-3)`);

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

  const libBefore = await evalIn('JSON.parse(localStorage.getItem("ds.library.v1")||"[]").length');
  check('初始 1 份稿、6 页', (await evalIn('document.querySelectorAll(".card").length')) === 6 && libBefore === 1, `${libBefore} 份`);

  // 1) 改第 2 页正文
  await say('把第 2 页改成左右对比');
  const m1 = await evalIn(`[...document.querySelectorAll('.chat-log .msg')].map(n => ({role: n.className, text: n.textContent})).slice(-3)`);
  check('模型回了话', m1.some((m) => /assistant/.test(m.role) && /重写第 2 页/.test(m.text)), JSON.stringify(m1.at(-1)));
  const lead2 = await evalIn('document.querySelectorAll(".card")[1].querySelector(".card-lead")?.textContent || ""');
  check('第 2 页正文被改写', /MOCK 结论/.test(lead2), lead2);
  const libAfter = await evalIn('JSON.parse(localStorage.getItem("ds.library.v1")||"[]").length');
  const cards = await evalIn('document.querySelectorAll(".card").length');
  check('没有新建 session', libAfter === 1 && cards === 6, `${libAfter} 份 / ${cards} 页`);
  check('动作有回执', (await notes()).some((n) => /已重写第 2 页/.test(n)), JSON.stringify(await notes()));

  // 2) 改标题
  await say('第 3 页的标题改短一点');
  const title3 = await evalIn('document.querySelectorAll(".card")[2].querySelector(".card-title").textContent');
  check('第 3 页标题被改', title3 === 'MOCK 短标题', title3);

  // 3) 换主题
  await say('换成暖色主题');
  await sleep(300);
  const themeOn = await evalIn('document.querySelector("#themeSeg [data-theme=warm]").classList.contains("is-on")');
  check('主题切到 warm', themeOn === true);

  // 4) 纯提问：不产生动作
  const beforePages = await evalIn('document.querySelectorAll(".card").length');
  await say('这页讲什么');
  const afterPages = await evalIn('document.querySelectorAll(".card").length');
  const lastMsg = await evalIn('[...document.querySelectorAll(".chat-log .msg")].pop().textContent');
  check('提问只回答不动稿', beforePages === afterPages && !/MOCK 结论/.test(lastMsg), lastMsg);

  // 5) 刷新后历史还在
  const msgCount = await evalIn('document.querySelectorAll(".chat-log .msg").length');
  const reloadUrl = URL_.replace(/[?&]fresh=1/, ''); // fresh 会清空本地存储，刷新时要去掉
  await send('Page.navigate', { url: reloadUrl }, sessionId);
  await sleep(1800);
  const afterReload = await evalIn('document.querySelectorAll(".chat-log .msg").length');
  const hasUserText = await evalIn(`[...document.querySelectorAll('.chat-log .msg')].some(n => /把第 2 页改成左右对比/.test(n.textContent))`);
  check('刷新后对话历史还在', afterReload >= msgCount - 2 && hasUserText, `${afterReload} 条`);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
