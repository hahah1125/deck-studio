#!/usr/bin/env node
// 生成链路端到端：真实浏览器 + 已配置的模型（mock 或真模型）。
// 用法：node tools/e2e-gen.mjs [url]
//   没配 key 时直接跳过（退出码 0），并提示原因。
import fs from 'node:fs';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const TOPIC = process.env.TOPIC || '珠海航展';

const health = await fetch(new URL('/api/health', URL_)).then((r) => r.json()).catch(() => ({ llm: false }));
if (!health.llm) {
  console.log('SKIP: 当前服务没配模型 key，生成链路跳过');
  process.exit(0);
}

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

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

const out = [];
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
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
  await new Promise((r) => setTimeout(r, 1500));

  const evalIn = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };

  const story = await evalIn(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (s) => document.querySelector(s);
    const log = { before: document.querySelectorAll('.card').length };
    const input = q('#input');
    input.value = ${JSON.stringify(TOPIC)};
    q('.composer .primary').click();
    const start = Date.now();
    while (Date.now() - start < 30000) {
      await sleep(400);
      const done = [...document.querySelectorAll('.chat-log .msg')].some((n) => /完成：|已停止/.test(n.textContent));
      if (done && !document.querySelector('.chat-log .msg button')) break;
    }
    log.cards = document.querySelectorAll('.card').length;
    log.msgs = [...document.querySelectorAll('.chat-log .msg')].map((n) => n.textContent).slice(-4);
    log.title = q('.topbar .title').textContent;
    log.outlineRows = document.querySelectorAll('.orow').length;
    return log;
  })()`);

  check('生成后出现页面', story.cards >= 3, `${story.cards} 张卡`);
  check('大纲行数与卡片一致', story.outlineRows === story.cards, `${story.outlineRows} vs ${story.cards}`);
  check('聊天里有结构结果', story.msgs.some((m) => /结构出来了/.test(m)), story.msgs.join(' | '));
  check('聊天里有完成', story.msgs.some((m) => /完成：|已停止/.test(m)));
  check('顶栏标题已更新', story.title.includes(TOPIC), story.title);
  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));

  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  fs.mkdirSync('docs/screenshots', { recursive: true });
  fs.writeFileSync('docs/screenshots/generated.png', Buffer.from(data, 'base64'));
  console.log('screenshot → docs/screenshots/generated.png');
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
