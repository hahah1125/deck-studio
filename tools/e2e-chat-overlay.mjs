#!/usr/bin/env node
// 对话层：盖住画布 88%、点外部收起成右侧竖条、Ctrl+J 随时召唤、消息两处镜像。
// 用法：node tools/e2e-chat-overlay.mjs [url]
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

const geom = () =>
  evalIn(`(() => {
    const r = (s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      if (b.width < 2 || b.height < 2) return null; // 隐藏（含父级 display:none）时为 0
      return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) };
    };
    return { stage: r('.stage'), panel: r('.chat-panel'), overlay: r('#chatOverlay'), dock: r('.chat-dock') };
  })()`);

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  let g = await geom();
  check('默认只有右侧竖条，没有面板', g.dock && !g.panel, JSON.stringify({ dock: !!g.dock, panel: !!g.panel }));

  // 打开
  await evalIn('document.getElementById("chatDock").click()');
  await sleep(300);
  g = await geom();
  const ratio = g.panel.w / g.stage.w;
  check('面板覆盖画布约 88%', Math.abs(ratio - 0.88) < 0.05, ratio.toFixed(2));
  check('面板四周留边（能看到被盖住的画布）', g.panel.x > g.stage.x + 10 && g.panel.y > g.stage.y + 10);
  check('打开后竖条隐藏', !g.dock);

  // 先收起，写草稿，再召唤：草稿应带进去
  await evalIn('document.getElementById("chatOverlay").dispatchEvent(new MouseEvent("click", { bubbles: true }))');
  await sleep(250);
  await evalIn('document.getElementById("input").value = "草稿ABC"');
  await evalIn('document.getElementById("chatDock").click()');
  await sleep(300);
  const draftOpen = await evalIn('document.getElementById("inputOverlay").value');
  check('草稿带进面板', draftOpen === '草稿ABC', draftOpen);

  // 在面板里发消息 → 两处都出现
  await evalIn('(() => { const i = document.getElementById("inputOverlay"); i.value = "把第 2 页的结论改成「覆盖层测试」"; document.querySelector(".chat-panel .primary").click(); })()');
  await sleep(1500);
  const both = await evalIn(`JSON.stringify({
    overlay: [...document.querySelectorAll('#chatLogOverlay .msg')].map(n => n.textContent).slice(-2),
    side: [...document.querySelectorAll('#chatLog .msg')].map(n => n.textContent).slice(-2),
    lead: __dsState.session.pages[1].lead,
  })`);
  const b = JSON.parse(both);
  check('面板里出现用户消息与回执', b.overlay.length >= 2, JSON.stringify(b.overlay));
  check('右栏镜像同一消息', b.side.join('|') === b.overlay.join('|'), JSON.stringify(b.side));
  check('指令实际生效', b.lead === '覆盖层测试', b.lead);

  // 点面板外收起
  await evalIn('(() => { const o = document.getElementById("chatOverlay"); o.dispatchEvent(new MouseEvent("click", { bubbles: true })); })()');
  await sleep(300);
  g = await geom();
  check('点外部收起成竖条', !g.panel && g.dock, JSON.stringify({ panel: !!g.panel, dock: !!g.dock }));

  // Ctrl+J 召唤 / 收起
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'j', code: 'KeyJ', modifiers: 2, windowsVirtualKeyCode: 74 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'j', code: 'KeyJ', modifiers: 2, windowsVirtualKeyCode: 74 }, sessionId);
  await sleep(300);
  g = await geom();
  check('Ctrl+J 召唤', !!g.panel);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 }, sessionId);
  await sleep(300);
  g = await geom();
  check('Esc 收起', !g.panel && !!g.dock);

  // 关闭状态下有新消息 → 未读点
  await evalIn('(() => { const i = document.getElementById("input"); i.value = "换成暖色主题"; document.querySelector(".composer-wrap .primary").click(); })()');
  await sleep(1200);
  const dot = await evalIn('!document.querySelector("#chatDock .dot").hidden');
  check('关闭时新消息亮未读点', dot === true);
  await evalIn('document.getElementById("chatDock").click()');
  await sleep(200);
  const dotAfter = await evalIn('document.querySelector("#chatDock .dot").hidden');
  check('打开后清未读', dotAfter === true);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
