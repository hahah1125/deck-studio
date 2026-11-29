#!/usr/bin/env node
// 布局契约：左边文件树、中间看板 + 底部输入框、右边页面 + 对话。
// 用法：node tools/e2e-layout.mjs [url]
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

const layout = () =>
  evalIn(`(() => {
    const rect = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
    return {
      rail: rect('.rail'),
      stage: rect('.stage'),
      side: rect('.side'),
      composer: rect('.composer'),
      board: rect('#boardWrap'),
      thumbs: rect('#thumbs'),
      chat: rect('#chatLog'),
      projList: rect('#projList'),
      exportList: rect('#exportList'),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      vw: window.innerWidth,
    };
  })()`);

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  let L = await layout();
  check('三栏都在（左栏/中栏/右栏）', Boolean(L.rail && L.stage && L.side), JSON.stringify({ rail: L.rail?.w, stage: L.stage?.w, side: L.side?.w }));
  check('左栏有文件树', Boolean(L.projList) && (await evalIn('document.querySelectorAll("#projList .projrow").length')) >= 1);
  check('左栏有工程文件（deck.json / outline.md / pages）', (await evalIn('document.querySelectorAll("#fileList .filerow").length')) >= 3);
  check('右栏有页面缩略图', Boolean(L.thumbs) && L.thumbs.w > 100, JSON.stringify(L.thumbs));
  check('右栏只放页面（对话已改为覆盖层）', !L.chat || L.chat.h === 0, JSON.stringify({ h: L.chat?.h }));

  // 输入框在中间正下方
  const stageCenter = L.stage.x + L.stage.w / 2;
  const composerCenter = L.composer.x + L.composer.w / 2;
  check('输入框在中栏底部', Math.abs(composerCenter - stageCenter) < 24, JSON.stringify({ stageCenter, composerCenter }));
  check('输入框贴底（距中栏底部 < 80px）', L.stage.y + L.stage.h - (L.composer.y + L.composer.h) < 80, String(L.stage.y + L.stage.h - (L.composer.y + L.composer.h)));
  check('输入框不是全宽（≤ 800px）', L.composer.w <= 800, String(L.composer.w));

  check('1600 宽无横向溢出', L.overflow === false, `${L.vw}`);

  // 1024 宽仍然成立
  await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await sleep(700);
  L = await layout();
  check('1024 宽无横向溢出', L.overflow === false, `${L.vw}`);
  check('1024 宽中栏仍然比右栏宽', L.stage.w > L.side.w, JSON.stringify({ stage: L.stage.w, side: L.side.w }));
  check('1024 宽输入框仍居中贴底', Math.abs(L.composer.x + L.composer.w / 2 - (L.stage.x + L.stage.w / 2)) < 24, JSON.stringify(L.composer));

  // 导出后工程里出现 exports/ 下的文件
  await evalIn('document.getElementById("exportBtn").click()');
  await sleep(2500);
  const exportRows = await evalIn('document.querySelectorAll("#fileList .filerow[data-path^=\\"exports/\\"]").length');
  check('导出后文件树出现 exports/ 文件', exportRows >= 1, String(exportRows));

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
