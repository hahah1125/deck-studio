#!/usr/bin/env node
// 图片链路端到端：双击卡片 → 幻灯片视图 → 点图位选图 → 压缩写回 → 看板/幻灯片显示 → 导出 pptx 内嵌。
// 用法：node tools/e2e-image.mjs [url]
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from '../bundle/core/pptx.js';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const IMG = path.resolve('.tmp/test-image.png');
const DL = path.resolve('.tmp/img-downloads');

fs.rmSync(DL, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });
if (!fs.existsSync(IMG)) {
  console.error('缺测试图：先运行 node tools/make-image.mjs .tmp/test-image.png');
  process.exit(2);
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

async function realClick(selector, index = 0, count = 1) {
  const pos = await evalIn(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + Math.min(r.width/2, 120)), y: Math.round(r.top + Math.min(r.height/2, 80)) }; })()`);
  if (!pos) return false;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: count }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: count }, sessionId);
  await sleep(200);
  return true;
}

const out = [];
const check = (name, ok, detail = '') => {
  out.push(ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? '  ' + detail : ''}`);
};

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('DOM.enable', {}, sessionId);
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  check('看板卡片是真实幻灯片', (await evalIn('document.querySelectorAll(".card-preview .slide").length')) === 6);

  // 双击第 3 张卡（左图页）→ 幻灯片视图
  const pos = await evalIn(`(() => { const el = document.querySelectorAll('.card')[2].querySelector('.card-preview'); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(150);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 2 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 2 }, sessionId);
  await sleep(600);
  const inSlides = await evalIn('Boolean(document.querySelector(".slide-fit"))');
  check('双击卡片进入幻灯片视图', inSlides === true);

  // 点图位 → 文件输入
  const media = await evalIn(`(() => { const el = document.querySelector('.slide-fit [data-field="media"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  check('幻灯片里有可点图位', Boolean(media), JSON.stringify(media));
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: media.x, y: media.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: media.x, y: media.y, button: 'left', clickCount: 1 }, sessionId);
  await sleep(400);

  const doc = await send('DOM.getDocument', {}, sessionId);
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#imageInput' }, sessionId);
  await send('DOM.setFileInputFiles', { files: [IMG], nodeId: node.nodeId }, sessionId);
  await sleep(1500);

  const src = await evalIn('window.__dsState.session.pages[2].media?.[0]?.src?.slice(0, 30) || ""');
  const imgCount = await evalIn('document.querySelectorAll(".slide-fit img").length');
  const note = await evalIn('[...document.querySelectorAll(".chat-log .msg.note")].pop()?.textContent || ""');
  check('图片已写入 session', /^data:image\/jpeg;base64/.test(src), src);
  check('幻灯片里显示真实图片', imgCount === 1, `img=${imgCount}`);
  check('聊天有回执', /已换图/.test(note), note);

  const size = await evalIn('window.__dsState.session.pages[2].media[0].src.length');
  check('压缩到 90KB 以内', size <= 90000, `${Math.round(size / 1024)}KB`);

  // 回看板：预览里也应显示图片
  await evalIn('document.querySelector("#viewSeg [data-view=board]").click()');
  await sleep(600);
  const boardImg = await evalIn('document.querySelectorAll(".card")[2].querySelectorAll(".card-preview img").length');
  check('看板预览里也有图片', boardImg === 1);

  // 导出，检查 pptx 里真的内嵌了图片
  await evalIn('document.getElementById("exportBtn").click()');
  let file = null;
  for (let i = 0; i < 30; i++) {
    await sleep(400);
    const fs2 = fs.readdirSync(DL).filter((f) => f.endsWith('.pptx'));
    if (fs2.length) {
      file = path.join(DL, fs2[0]);
      break;
    }
  }
  check('导出文件落地', Boolean(file), file ? path.basename(file) : 'none');
  if (file) {
    const zip = await readZip(fs.readFileSync(file));
    const mediaParts = [...zip.keys()].filter((n) => /^ppt\/media\/.+\.(png|jpe?g)$/i.test(n));
    check('pptx 里内嵌了图片', mediaParts.length >= 1, `media parts=${mediaParts.length}`);
  }

  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  fs.mkdirSync('docs/screenshots', { recursive: true });
  fs.writeFileSync('docs/screenshots/board-wysiwyg.png', Buffer.from(data, 'base64'));
  console.log('screenshot → docs/screenshots/board-wysiwyg.png');

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
