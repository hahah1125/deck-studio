#!/usr/bin/env node
// 工作区/项目 + 本地指令路由：
//  - 左栏有"工作区 / 项目"两层，新建项目后能切回
//  - 常见指令（改标题/换主题/加页）由本地路由直接执行，不等模型
// 用法：node tools/e2e-workspace.mjs [url]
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

  const wsRows = await evalIn('document.querySelectorAll(".wsrow").length');
  const projRows = await evalIn('document.querySelectorAll(".projrow").length');
  check('左栏有工作区与项目两层', wsRows >= 1 && projRows >= 1, `${wsRows} 工作区 / ${projRows} 项目`);

  // 本地路由：改标题（应立刻回，不经过模型）
  const t0 = Date.now();
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '把第 3 页的标题改成「本地路由标题」'; document.querySelector('.composer .primary').click(); })()`);
  let reply = '';
  for (let k = 0; k < 20; k++) {
    await sleep(100);
    reply = await evalIn(`(() => { const m = [...document.querySelectorAll('.chat-log .msg.assistant')]; return m.length > 1 ? m[m.length - 1].textContent : ''; })()`);
    if (reply) break;
  }
  const elapsed = Date.now() - t0;
  const title3 = await evalIn('__dsState.session.pages[2].title');
  check('本地路由直接执行（不等模型）', /本地路由标题/.test(reply) && elapsed < 1500, `${elapsed}ms · ${reply.slice(0, 30)}`);
  check('标题确实改了', title3 === '本地路由标题', title3);

  // 本地路由：加一页
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '在第 3 页后加一页'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(400);
  const cardsAfterAdd = await evalIn('document.querySelectorAll(".card").length');
  check('本地路由加页生效', cardsAfterAdd === 7, `${cardsAfterAdd} 页`);

  // 新建项目
  await evalIn('document.getElementById("addProjBtn").click()');
  await sleep(400);
  const projRows2 = await evalIn('document.querySelectorAll(".projrow").length');
  const emptyState = await evalIn('Boolean(document.querySelector(".empty-state")) || document.querySelectorAll(".card").length === 0');
  check('新建项目进列表', projRows2 === 2, `${projRows2} 个项目`);
  check('新项目是空的', emptyState === true);

  // 切回第一个项目
  await evalIn('document.querySelectorAll(".projrow")[0].click()');
  await sleep(600);
  const backCards = await evalIn('document.querySelectorAll(".card").length');
  const backTitle = await evalIn('document.querySelector(".topbar .title").textContent');
  check('切回旧项目内容还在', backCards === 7 && /珠海航展/.test(backTitle), `${backCards} 页 / ${backTitle}`);

  // 刷新后结构保留
  const reloadUrl = URL_.replace(/[?&]fresh=1/, '');
  await send('Page.navigate', { url: reloadUrl }, sessionId);
  await sleep(1800);
  const projRows3 = await evalIn('document.querySelectorAll(".projrow").length');
  check('刷新后工作区/项目还在', projRows3 === 2, `${projRows3} 个项目`);

  // 工程级操作：重命名 / 复制一份 / 删除
  const projCount0 = await evalIn('document.querySelectorAll(".projrow").length');
  await evalIn(`(() => {
    const row = document.querySelectorAll('.projrow')[0];
    row.querySelector('[data-proj-act=rename]').click();
  })()`);
  await sleep(200);
  const hasRename = await evalIn('Boolean(document.querySelector("#projList .file-rename"))');
  check('工程重命名出现输入框', hasRename === true);
  await evalIn(`(() => { const i = document.querySelector('#projList .file-rename'); i.value = '改名的工程'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await sleep(700);
  const renamedLabel = await evalIn('document.querySelectorAll("#projList .pname")[0].textContent');
  check('工程重命名生效', renamedLabel === '改名的工程', renamedLabel);

  await evalIn('document.querySelectorAll(".projrow")[0].querySelector("[data-proj-act=copy]").click()');
  await sleep(900);
  const projCount1 = await evalIn('document.querySelectorAll(".projrow").length');
  const copyTitle = await evalIn('document.querySelector(".topbar .title").textContent');
  check('复制工程生成副本', projCount1 === projCount0 + 1 && /副本/.test(copyTitle), `${projCount0}→${projCount1} / ${copyTitle}`);

  await evalIn(`(() => {
    const row = document.querySelectorAll('.projrow')[document.querySelectorAll('.projrow').length - 1];
    const b = row.querySelector('[data-proj-act=delete]'); b.click(); b.click();
  })()`);
  await sleep(900);
  const projCount2 = await evalIn('document.querySelectorAll(".projrow").length');
  check('两步确认后删除工程', projCount2 === projCount0, `${projCount1}→${projCount2}`);

  // 对话删除页：先问确认，再执行（先切到有内容的工程）
  await evalIn('document.querySelectorAll(".projrow")[0].click()');
  await sleep(800);
  const pagesBefore = await evalIn('__dsState.session.pages.length');
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '删掉第 3 页'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(1200);
  const asked = await evalIn(`[...document.querySelectorAll('.chat-log .msg.note')].some(n => /要删除第 3 页吗/.test(n.textContent))`);
  const notYet = await evalIn('__dsState.session.pages.length');
  check('对话删页先要求确认', asked === true && notYet === pagesBefore, `${notYet}/${pagesBefore}`);

  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '确认'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(1200);
  const afterConfirm = await evalIn('__dsState.session.pages.length');
  check('回复确认后才删除', afterConfirm === pagesBefore - 1, `${pagesBefore}→${afterConfirm}`);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
