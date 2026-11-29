#!/usr/bin/env node
// 对话入口与图片：点底部输入框直接开对话；"找图"不再让模型说没能力；给链接能抓图。
// 用法：node tools/e2e-chat-image.mjs [url]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const IMG = path.resolve('.tmp/test-image.png');

const ver = await fetch(`${CDP}/json/version`).then((r) => r.json()).catch(() => null);
if (!ver) {
  console.error('浏览器没起：先运行 tools/browser.ps1');
  process.exit(2);
}

const png = fs.readFileSync(IMG);
const server = http.createServer((req, res) => {
  if (req.url === '/img.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(png);
  } else {
    res.writeHead(404).end('no');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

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

  // 点底部输入框 → 直接开对话（覆盖层），焦点在覆盖层输入框
  const pos = await evalIn(`(() => { const r = document.getElementById('input').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(600);
  const opened = await evalIn(`JSON.stringify({
    open: !document.getElementById('chatOverlay').hidden,
    focused: document.activeElement?.id,
    hasHistory: document.querySelectorAll('#chatLogOverlay .msg').length > 0,
  })`);
  const o = JSON.parse(opened);
  check('点底部输入框直接弹出对话历史', o.open === true && o.hasHistory === true, opened);
  check('焦点落在对话输入框', o.focused === 'inputOverlay', String(o.focused));

  // "找几张图"：本地路由直接回可执行方案，不问模型
  await evalIn(`(() => { const i = document.getElementById('inputOverlay'); i.value = '从本地导入几张图片'; document.querySelector('.chat-panel .primary').click(); })()`);
  await sleep(1200);
  const reply = await evalIn(`(() => { const msgs = [...document.querySelectorAll('#chatLogOverlay .msg.assistant')]; return msgs.length ? msgs[msgs.length - 1].textContent : ''; })()`);
  check('导入图片回复给出可操作方案', /图片/.test(reply) && /链接|素材|导入/.test(reply), reply.slice(0, 90));
  check('不再出现"没有图片能力"', !/没有图片搜索|没能力|无法帮你找图/.test(reply));

  // 给链接 → 服务端抓图并放到指定页
  const before = await evalIn('__dsState.session.pages[1].media?.[0]?.src ? "yes" : "no"');
  await evalIn(`(() => { const i = document.getElementById('inputOverlay'); i.value = '把 http://127.0.0.1:${port}/img.png 这张图放到第 2 页'; document.querySelector('.chat-panel .primary').click(); })()`);
  await sleep(2000);
  const after = await evalIn(`JSON.stringify({ has: Boolean(__dsState.session.pages[1].media?.[0]?.src), source: __dsState.session.pages[1].media?.[0]?.source || '' })`);
  const a = JSON.parse(after);
  check('URL 抓图放到第 2 页', before === 'no' && a.has === true, after);
  check('记录了来源', /127\.0\.0\.1/.test(a.source), a.source);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
  server.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
