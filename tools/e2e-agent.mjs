#!/usr/bin/env node
// 工作 agent 端到端：多步任务（整份/逐页）走"计划 → 工具 → 观察"循环。
// 用法：node tools/e2e-agent.mjs [url]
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

  check('agent 入口存在', (await evalIn('typeof window.__dsAgent')) === 'function');
  const libBefore = await evalIn('JSON.parse(localStorage.getItem("ds.library.v1")||"[]").length');
  const leadsBefore = await evalIn('JSON.stringify([__dsState.session.pages[0].lead, __dsState.session.pages[1].lead])');

  // 用对话输入触发（"整份"关键词）
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '帮我把整份稿补上备注'; document.querySelector('.composer .primary').click(); })()`);

  let summary = '';
  for (let k = 0; k < 60; k++) {
    await sleep(400);
    summary = await evalIn(`(() => {
      const msgs = [...document.querySelectorAll('.chat-log .msg.assistant')];
      return msgs.length > 1 ? msgs[msgs.length - 1].textContent : '';
    })()`);
    if (summary && !/收到/.test(summary)) break;
  }

  const notes = await evalIn('[...document.querySelectorAll(".chat-log .msg.note")].map(n => n.textContent)');
  const page1 = await evalIn(`JSON.stringify({ lead: __dsState.session.pages[0].lead || '', notes: __dsState.session.pages[0].notes || '' })`);
  const p1 = JSON.parse(page1);
  const cards = await evalIn('document.querySelectorAll(".card").length');
  const libAfter = await evalIn('JSON.parse(localStorage.getItem("ds.library.v1")||"[]").length');

  check('有逐字回执（第 1 步 / 工具调用）', notes.some((n) => /第 1 步/.test(n)) && notes.some((n) => /write_page/.test(n)), JSON.stringify(notes.slice(0, 3)));
  check('模型给了总结', /已给第 1、2 页补上内容/.test(summary), summary);
  check('工具真的改了页面', p1.lead === 'MOCK agent 结论' && /MOCK agent 备注/.test(p1.notes), page1);
  check('没有新建 session', libAfter === libBefore && cards === 6, `${libAfter} 份 / ${cards} 页`);
  check('步数回执', notes.some((n) => /共执行 \d+ 步/.test(n)), notes.slice(-1)[0]);

  // 事务：一次撤销应把 agent 的多步改动全部退回（回到动手前）
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(600);
  const afterUndo = await evalIn('JSON.stringify([__dsState.session.pages[0].lead, __dsState.session.pages[1].lead])');
  check('一次撤销退回 agent 的全部改动', afterUndo === leadsBefore, `${afterUndo} vs 动手前 ${leadsBefore}`);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
