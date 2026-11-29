#!/usr/bin/env node
// 探索性测试：像用户一样点，重点找"卡住 / 退不出来 / 越点越乱"。
// 用法：node tools/explore.mjs [url]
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
const dialogs = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  }
  if (m.method === 'Page.javascriptDialogOpening') dialogs.push({ type: m.params.type, message: m.params.message });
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
  const pos = await evalIn(`(() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
  })()`);
  if (!pos || pos.w === 0 || pos.h === 0) return false;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(250);
  return true;
}

async function typeInto(selector, text) {
  await evalIn(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  await send('Input.insertText', { text }, sessionId);
  await sleep(60);
}

async function pressEnter() {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 }, sessionId);
}

const state = () =>
  evalIn(`(() => ({
    busy: Boolean(window.__dsState?.busy),
    pendingMsg: Boolean(document.querySelector('.chat-log .msg.pending')),
    cards: document.querySelectorAll('.card').length,
    projects: document.querySelectorAll('.projrow').length,
    workspaces: document.querySelectorAll('.wsrow:not(.ws-new)').length,
    title: document.querySelector('.topbar .title')?.textContent,
    busyBtn: document.querySelector('.composer .primary')?.disabled || false,
  }))()`);

const bugs = [];
const note = (name, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) bugs.push({ name, detail });
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1600);

  note('初始可交互', (await state()).cards === 6, JSON.stringify(await state()));

  // 1) ＋项目 → 空项目
  await click('#addProjBtn');
  let s = await state();
  note('＋项目 得到一个空项目', s.cards === 0 && s.projects === 2, JSON.stringify(s));

  // 2) 空项目里直接说主题：应该就地开工，不再多建一个空项目
  await typeInto('#input', '测试项目主题');
  await pressEnter();
  await sleep(3500);
  s = await state();
  note('空项目就地生成（不残留空项目）', s.cards >= 3 && s.projects === 2, JSON.stringify(s));

  // 3) 切回旧项目、再切回新项目
  await click('.projrow', 0);
  await sleep(700);
  s = await state();
  note('切回旧项目', s.cards === 6 && /珠海航展/.test(s.title), JSON.stringify(s));
  await click('.projrow', 1);
  await sleep(700);
  s = await state();
  note('切到新项目', s.cards >= 3 && /测试项目主题/.test(s.title), JSON.stringify(s));

  // 4) ＋工作区：内联输入，不弹原生对话框
  await click('#addWsBtn');
  const hasInline = await evalIn('Boolean(document.querySelector(".ws-new-input"))');
  note('＋工作区 用内联输入（不弹原生框）', hasInline === true && dialogs.length === 0, `dialogs=${dialogs.length}`);
  if (hasInline) {
    await typeInto('.ws-new-input', '探索工作区');
    await pressEnter();
    await sleep(500);
    s = await state();
    note('新工作区创建成功', s.workspaces === 2, JSON.stringify({ ws: s.workspaces }));
    note('新工作区里没有项目', (await evalIn('document.querySelector(".proj-empty")?.textContent || ""')).includes('还没有'));

    // 切回原工作区
    await click('.wsrow:not(.ws-new)', 0);
    await sleep(500);
    s = await state();
    note('能切回原工作区', s.workspaces === 2 && s.projects >= 1, JSON.stringify(s));
  }

  // 5) 折叠 / 展开
  await click('#railBtn');
  const collapsed = await evalIn('document.getElementById("app").classList.contains("rail-collapsed")');
  const btnVisible = await evalIn('(() => { const b = document.getElementById("railBtn"); const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()');
  await click('#railBtn');
  const expanded = await evalIn('!document.getElementById("app").classList.contains("rail-collapsed")');
  note('收起后还能展开', collapsed === true && expanded === true && btnVisible === true);

  // 6) 生成中途切项目：不能永久卡住
  await click('.projrow', 0);
  await sleep(500);
  await typeInto('#input', '再做一个新主题');
  await pressEnter();
  await sleep(300);
  const midBusy = (await state()).busy;
  await click('.projrow', 1);
  await sleep(2500);
  s = await state();
  note('生成中切项目不永久卡住', s.busy === false && !s.pendingMsg, `切前 busy=${midBusy}，切后 busy=${s.busy}`);

  // 7) 正常消息后不留 pending（模型可能是慢的，轮询等）
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '这页讲什么'; document.querySelector('.composer .primary').click(); })()`);
  let settled = false;
  for (let k = 0; k < 30; k++) {
    await sleep(400);
    const st = await state();
    if (!st.pendingMsg && !st.busy) {
      settled = true;
      break;
    }
  }
  s = await state();
  note('正常消息后不残留 pending', settled && s.pendingMsg === false, JSON.stringify({ busy: s.busy, pending: s.pendingMsg }));

  note('全程无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 200));
  note('全程无原生对话框', dialogs.length === 0, JSON.stringify(dialogs.slice(0, 2)));

  console.log('\n发现的问题：');
  if (!bugs.length) console.log('  （无）');
  for (const b of bugs) console.log(`  - ${b.name}  ${b.detail}`);
  process.exitCode = bugs.length ? 1 : 0;
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}
