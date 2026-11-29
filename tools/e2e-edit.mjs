#!/usr/bin/env node
// 编辑类操作端到端：换主题、复制页、删除页、撤销、最后一页保护。
// 用法：node tools/e2e-edit.mjs [url]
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

  const base = await evalIn('document.querySelectorAll(".card").length');
  check('初始有 6 页', base === 6, String(base));

  // 换主题
  await evalIn('document.querySelector("#themeSeg [data-theme=warm]").click()');
  await sleep(250);
  const themeOn = await evalIn('document.querySelector("#themeSeg [data-theme=warm]").classList.contains("is-on")');
  const storedTheme = await evalIn('JSON.parse(localStorage.getItem("ds.library.v1")||"[]")[0]?.theme');
  check('主题切到 warm 且已落盘', themeOn === true && storedTheme === 'warm', String(storedTheme));

  // 复制第 2 页
  const srcTitle = await evalIn('__dsState.session.pages[1].title');
  await evalIn('document.querySelectorAll(".card")[1].querySelector("[data-act=dup]").click()');
  await sleep(300);
  const afterDup = await evalIn('document.querySelectorAll(".card").length');
  const dupTitle = await evalIn('__dsState.session.pages[2].title');
  check('复制页后 7 页', afterDup === 7, String(afterDup));
  check('复制出来的是同一页', dupTitle === srcTitle, `${dupTitle} vs ${srcTitle}`);

  // 删除刚复制的那页
  await evalIn('(function(){ const b = document.querySelectorAll(".card")[2].querySelector("[data-act=del]"); b.click(); b.click(); })()');
  await sleep(300);
  const afterDel = await evalIn('document.querySelectorAll(".card").length');
  check('删除后回到 6 页', afterDel === 6, String(afterDel));

  // 撤销删除
  await evalIn('window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }))');
  await sleep(300);
  const afterUndo = await evalIn('document.querySelectorAll(".card").length');
  check('Ctrl+Z 恢复删除的页', afterUndo === 7, String(afterUndo));

  // 删到只剩 1 页，再删应被拒绝
  const shrink = await evalIn(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 10; i++) {
      const cards = document.querySelectorAll('.card');
      if (cards.length <= 1) break;
      const b = cards[cards.length - 1].querySelector('[data-act=del]'); b.click(); b.click();
      await sleep(120);
    }
    const before = document.querySelectorAll('.card').length;
    const b0 = document.querySelector('.card [data-act=del]'); b0.click(); b0.click();
    await sleep(200);
    return {
      before,
      after: document.querySelectorAll('.card').length,
      msg: [...document.querySelectorAll('.chat-log .msg')].pop()?.textContent || ''
    };
  })()`);
  check('删到只剩 1 页时停住', shrink.before === 1 && shrink.after === 1, JSON.stringify(shrink));
  check('并给出提示', /只剩一页/.test(shrink.msg), shrink.msg);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
