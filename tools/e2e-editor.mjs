#!/usr/bin/env node
// 给人用的编辑能力：页面工具栏（版式/备注/复制/删除/移除图片）、文件树（新建页/重命名/删除）、保存状态。
// 用法：node tools/e2e-editor.mjs [url]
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

  // 进幻灯片视图
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(600);
  check('进入单页后出现页面工具栏', await evalIn('Boolean(document.querySelector(".page-tools"))'));

  // 版式切换
  await evalIn('document.querySelector("#layoutSeg [data-layout=two-col]").click()');
  await sleep(500);
  const layout = await evalIn('__dsState.session.pages[__dsState.active].layoutHint');
  check('版式切换生效', layout === 'two-col', layout);
  const activeBtn = await evalIn('document.querySelector("#layoutSeg [data-layout=two-col]").classList.contains("is-on")');
  check('版式按钮高亮同步', activeBtn === true);

  // 备注编辑
  await evalIn('document.getElementById("notesBtn").click()');
  await sleep(200);
  const notesVisible = await evalIn('!document.getElementById("notesEditor").hidden');
  await evalIn(`(() => { const t = document.getElementById('notesEditor'); t.value = '这一页讲三个数字'; t.dispatchEvent(new Event('blur')); })()`);
  await sleep(500);
  const notes = await evalIn('__dsState.session.pages[__dsState.active].notes');
  check('备注编辑器可见', notesVisible === true);
  check('备注写回文档', notes === '这一页讲三个数字', notes);

  // 复制 / 删除
  const before = await evalIn('__dsState.session.pages.length');
  await evalIn('document.getElementById("dupPageBtn").click()');
  await sleep(500);
  const afterDup = await evalIn('__dsState.session.pages.length');
  check('复制页生效', afterDup === before + 1, `${before} → ${afterDup}`);
  await evalIn('(function(){ const b = document.getElementById("delPageBtn"); b.click(); b.click(); })()');
  await sleep(500);
  const afterDel = await evalIn('__dsState.session.pages.length');
  check('删除页生效', afterDel === before, `${afterDup} → ${afterDel}`);

  // 文件树：新建页
  await evalIn('document.getElementById("addPageBtn").click()');
  await sleep(500);
  const afterAdd = await evalIn('__dsState.session.pages.length');
  check('文件树 ＋ 新建页', afterAdd === before + 1, `${before} → ${afterAdd}`);

  // 文件树：重命名页文件
  const pageRow = await evalIn(`(() => {
    const rows = [...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('pages/'));
    return rows[rows.length - 1]?.dataset.path || '';
  })()`);
  await evalIn(`(() => {
    const rows = [...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('pages/'));
    const row = rows[rows.length - 1];
    row.querySelector('[data-file-act=rename]').click();
  })()`);
  await sleep(250);
  const hasInput = await evalIn('Boolean(document.querySelector("#fileList .file-rename"))');
  check('重命名出现输入框', hasInput === true);
  await evalIn(`(() => { const i = document.querySelector('#fileList .file-rename'); i.value = '文件改名页'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await sleep(600);
  const renamed = await evalIn('__dsState.session.pages[__dsState.session.pages.length - 1].title');
  check('重命名写回页标题', renamed === '文件改名页', renamed);

  // 文件树：删除页
  await evalIn(`(() => {
    const rows = [...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('pages/'));
    const row = rows[rows.length - 1];
    const b = row.querySelector('[data-file-act=delete]'); b.click(); b.click();
  })()`);
  await sleep(600);
  const afterFileDel = await evalIn('__dsState.session.pages.length');
  check('文件树删除页生效', afterFileDel === before, `${afterAdd} → ${afterFileDel}`);

  // 保存状态
  const saveText = await evalIn('document.getElementById("saveState").textContent');
  check('顶栏显示保存状态', /保存中|已保存/.test(saveText), saveText);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
