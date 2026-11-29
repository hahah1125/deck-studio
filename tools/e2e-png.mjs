#!/usr/bin/env node
// Canvas 截图端到端：window.__dsScreenshot 产出的 PNG 有内容、颜色正确；点按钮能下载。
// 用法：node tools/e2e-png.mjs [url]
import fs from 'node:fs';
import path from 'node:path';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const DL = path.resolve('.tmp/png-downloads');

fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });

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
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId
  );
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1600);

  check('截图入口存在', (await evalIn('typeof window.__dsScreenshot')) === 'function');

  const probe = await evalIn(`(async () => {
    const url = await window.__dsScreenshot(0);
    if (!url) return { error: 'null' };
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const corner = [...ctx.getImageData(2, 2, 1, 1).data.slice(0, 3)];
    const all = ctx.getImageData(0, 0, img.width, img.height).data;
    let ink = 0;
    for (let i = 0; i < all.length; i += 4) {
      if (Math.abs(all[i] - corner[0]) + Math.abs(all[i+1] - corner[1]) + Math.abs(all[i+2] - corner[2]) > 24) ink++;
    }
    return { prefix: url.slice(0, 22), length: url.length, w: img.width, h: img.height, corner, inkRatio: ink / (img.width * img.height) };
  })()`);

  check('输出是 PNG dataURL', String(probe.prefix || '').startsWith('data:image/png'), probe.prefix);
  check('尺寸 1280×720', probe.w === 1280 && probe.h === 720, `${probe.w}×${probe.h}`);
  check('不是空白图', (probe.length || 0) > 5000, `${probe.length} 字符`);
  check('背景色是主题底色', JSON.stringify(probe.corner) === '[15,27,51]', JSON.stringify(probe.corner));
  check('画面里有文字（非底色像素 > 1%）', probe.inkRatio > 0.01, `${(probe.inkRatio * 100).toFixed(1)}%`);

  // 点按钮下载
  await evalIn(`document.querySelectorAll('.card')[0].querySelector('[data-act=png]').click()`);
  let file = null;
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    const files = fs.readdirSync(DL).filter((f) => f.endsWith('.png'));
    if (files.length) {
      file = path.join(DL, files[0]);
      break;
    }
  }
  check('点按钮能下载 PNG', Boolean(file), file ? path.basename(file) : '没有文件');
  if (file) {
    const size = fs.statSync(file).size;
    check('下载文件有内容', size > 5000, `${(size / 1024).toFixed(0)}KB`);
  }

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
