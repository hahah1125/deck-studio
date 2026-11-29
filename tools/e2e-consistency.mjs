#!/usr/bin/env node
// 一致性：顶部下拉与「工程」列表必须同源；历史孤儿稿会被补挂到工作区。
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';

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

  const counts = () =>
    evalIn(`JSON.stringify({
      options: document.querySelectorAll('#deckSel option').length,
      projects: document.querySelectorAll('.projrow').length,
      titles: [...document.querySelectorAll('#deckSel option')].map(o => o.textContent),
    })`);

  let c = JSON.parse(await counts());
  check('初始：下拉与工程列表数量一致', c.options === c.projects, JSON.stringify(c));

  // 新做一份（裸主题）
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '一致性测试新稿'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(3500);
  c = JSON.parse(await counts());
  check('新建后两边仍一致', c.options === c.projects && c.options === 2, JSON.stringify(c));

  // 注入一个"库里存在但没挂工作区"的孤儿稿，刷新后应被补挂
  await evalIn(`(() => {
    const lib = JSON.parse(localStorage.getItem('ds.library.v1') || '[]');
    lib.push({ id: 'deck_orphan1', title: '孤儿稿', theme: 'biz', pages: 3, updatedAt: Date.now() });
    localStorage.setItem('ds.library.v1', JSON.stringify(lib));
  })()`);
  const deckId = await evalIn('__dsState.session.id');
  await send('Page.navigate', { url: URL_.replace(/[?&]fresh=1/, '') + `&d=${deckId}` }, sessionId);
  await sleep(2000);
  c = JSON.parse(await counts());
  check('孤儿稿补挂后两边一致且包含它', c.options === c.projects && c.titles.includes('孤儿稿'), JSON.stringify(c));

  const persisted = await evalIn(`JSON.stringify((JSON.parse(localStorage.getItem('ds.workspaces.v1') || '[]')[0]?.decks) || [])`);
  check('补挂结果写回工作区存储', /deck_orphan1/.test(persisted), persisted);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
