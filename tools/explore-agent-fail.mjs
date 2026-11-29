#!/usr/bin/env node
// agent 失败路径探索：坏 JSON、未知工具、工具报错、中途网络错误、步数上限。
// 用覆盖 window.fetch 来脚本化模型响应（不需要改 mock）。
// 用法：node tools/explore-agent-fail.mjs [url]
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

const state = () =>
  evalIn(`(() => ({
    busy: Boolean(window.__dsState?.busy),
    pending: Boolean(document.querySelector('.chat-log .msg.pending')),
    cards: document.querySelectorAll('.card').length,
    msgs: [...document.querySelectorAll('.chat-log .msg')].slice(-4).map(n => [n.className.replace('msg ',''), n.textContent.slice(0, 90)]),
  }))()`);

const bugs = [];
const note = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) bugs.push(`${name} ${detail}`);
};

/** 覆盖 fetch：按顺序返回脚本化响应；'FAIL' 表示 500 */
async function scriptModel(responses) {
  await evalIn(`(() => {
    window.__origFetch = window.__origFetch || window.fetch;
    window.__script = ${JSON.stringify(responses)};
    window.fetch = (u, o) => {
      if (!String(u).includes('/api/complete')) return window.__origFetch(u, o);
      const step = window.__script.shift();
      if (step === 'FAIL') return Promise.resolve(new Response(JSON.stringify({ error: 'boom' }), { status: 500, headers: { 'Content-Type': 'application/json' } }));
      const body = typeof step === 'string' ? { text: step, model: 'scripted' } : { model: 'scripted', toolCalls: [], ...step };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    };
  })()`);
}
const restoreModel = () => evalIn('window.fetch = window.__origFetch');

async function runAgent(goal, ms = 4000) {
  await evalIn(`window.__dsAgent(${JSON.stringify(goal)})`);
  let settled = false;
  for (let k = 0; k < ms / 300; k++) {
    await sleep(300);
    const s = await state();
    if (!s.busy && !s.pending) {
      settled = true;
      break;
    }
  }
  return { settled, s: await state() };
}

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1600);

  // 1) 模型只回文字（工具调用协议下应当当成回复）
  await scriptModel(['这不是 JSON']);
  let r = await runAgent('整份稿补备注');
  const badJsonMsg = r.s.msgs.map((m) => m[1]).join(' | ');
  note('纯文字回复：不卡住', r.settled && !r.s.busy, JSON.stringify({ settled: r.settled }));
  note('纯文字回复：原样显示', /这不是 JSON/.test(badJsonMsg), badJsonMsg.slice(-80));

  // 2) 未知工具
  await scriptModel([{ toolCalls: [{ id: '1', name: 'rm_rf', arguments: '{}' }] }]);
  r = await runAgent('整份稿补备注');
  note('未知工具：停下并有提示', r.settled && /不存在/.test(r.s.msgs.map((m) => m[1]).join(' ')), JSON.stringify(r.s.msgs.slice(-2)));

  // 3) 工具报错（页不存在）→ 错误回灌，模型收尾
  await scriptModel([
    { toolCalls: [{ id: '1', name: 'write_page', arguments: JSON.stringify({ page: 99, lead: 'x' }) }] },
    { text: '页号错了，我停下。' },
  ]);
  r = await runAgent('整份稿补备注');
  note('工具报错：停下并提示', r.settled && /页不存在|失败/.test(r.s.msgs.map((m) => m[1]).join(' ')), JSON.stringify(r.s.msgs.slice(-2)));

  // 4) 中途网络错误
  await scriptModel([{ toolCalls: [{ id: '1', name: 'get_state', arguments: '{}' }] }, 'FAIL']);
  r = await runAgent('整份稿补备注');
  note('中途网络错误：停下并提示', r.settled && /模型|失败|超时/.test(r.s.msgs.map((m) => m[1]).join(' ')), JSON.stringify(r.s.msgs.slice(-2)));

  // 5) 步数上限
  await scriptModel(Array.from({ length: 14 }, () => ({ toolCalls: [{ id: '1', name: 'get_state', arguments: '{}' }] })));
  r = await runAgent('整份稿补备注', 15000);
  const lastMsg = r.s.msgs.slice(-1)[0]?.[1] || '';
  note('步数上限：有收尾说明', r.settled && /上限|步/.test(lastMsg), lastMsg);

  await restoreModel();
  note('全程无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));

  console.log('\n发现的问题：');
  if (!bugs.length) console.log('  （无）');
  for (const b of bugs) console.log('  - ' + b);
  process.exitCode = bugs.length ? 1 : 0;
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
