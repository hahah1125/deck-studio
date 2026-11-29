#!/usr/bin/env node
// 版本快照：保存点 → 工程 versions/ 文件 → 恢复 → 撤销 → 刷新仍在。
// 用法：node tools/e2e-versions.mjs [url]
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

const out = [];
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  await evalIn('document.getElementById("versionsBtn").click()');
  await sleep(400);
  check('版本弹层打开', await evalIn('!document.getElementById("versionsPop").hidden'));
  check('初始没有保存点', await evalIn('document.querySelectorAll("#versionList li").length') === 1, await evalIn('document.getElementById("versionList").textContent.trim().slice(0, 20)'));

  const title0 = await evalIn('__dsState.session.pages[0].title');
  await evalIn('document.getElementById("saveVersionBtn").click()');
  await sleep(700);
  const rows = await evalIn('document.querySelectorAll("#versionList li").length');
  const versionFiles = await evalIn(`JSON.stringify([...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('versions/')).length)`);
  check('保存后列表出现保存点', rows === 1, `${rows} 行`);
  check('工程里生成 versions/ 文件', JSON.parse(versionFiles) === 1, versionFiles);

  // 改标题
  await evalIn('document.getElementById("versionsPop").hidden = true');
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '把第 1 页的标题改成「改坏了」'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(900);
  const titleBad = await evalIn('__dsState.session.pages[0].title');
  check('标题已改坏', titleBad === '改坏了', titleBad);

  // 恢复
  await evalIn('document.getElementById("versionsBtn").click()');
  await sleep(400);
  await evalIn('document.querySelector("#versionList [data-restore]").click()');
  await sleep(800);
  const titleRestored = await evalIn('__dsState.session.pages[0].title');
  check('恢复版本把标题改回来', titleRestored === title0, `${titleBad} → ${titleRestored}`);

  // 撤销恢复
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(700);
  const titleUndo = await evalIn('__dsState.session.pages[0].title');
  check('恢复可撤销', titleUndo === '改坏了', titleUndo);

  // 刷新后版本仍在
  const deckId = await evalIn('__dsState.session.id');
  await send('Page.navigate', { url: URL_.replace(/[?&]fresh=1/, '') + `&d=${deckId}` }, sessionId);
  await sleep(2000);
  await evalIn('document.getElementById("versionsBtn").click()');
  await sleep(400);
  const reloadRows = await evalIn('document.querySelectorAll("#versionList li").length');
  const reloadFiles = await evalIn(`[...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('versions/')).length`);
  check('刷新后保存点与文件都在', reloadRows >= 1 && reloadFiles >= 1, `${reloadRows} 行 / ${reloadFiles} 文件`);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
