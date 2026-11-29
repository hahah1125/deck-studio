#!/usr/bin/env node
// 新增/删除块：＋文本 / ＋图片 / ＋线 / 删除块；自定义文字可编辑；撤销；导出含新文字。
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from '../bundle/core/pptx.js';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const DL = path.resolve('.tmp/addblock-downloads');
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
const blocks = () => evalIn('JSON.stringify((__dsState.session.pages[__dsState.active].blocks || []).map(b => ({ id: b.id, kind: b.kind, text: b.text || null, x: b.x, y: b.y })))');

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(700);

  const before = await evalIn('__dsState.session.pages[__dsState.active].blocks ? "yes" : "null"');
  check('初始是自动布局（没有 blocks）', before === 'null', before);

  await evalIn('document.getElementById("addTextBlockBtn").click()');
  await sleep(800);
  const b1 = JSON.parse(await blocks());
  const added = b1.find((b) => b.text === '双击输入文字');
  check('＋文本 加出文本框', Boolean(added), `${b1.length} 块`);

  // 拖动新文本框
  const pos = await evalIn(`(() => {
    const el = [...document.querySelectorAll('.slide [data-block-id]')].find(e => e.textContent.includes('双击输入文字'));
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x + 50, y: pos.y + 40, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x + 50, y: pos.y + 40, button: 'left', clickCount: 1 }, sessionId);
  await sleep(800);
  const moved = JSON.parse(await blocks()).find((b) => b.id === added.id);
  check('新文本框可拖动', moved.x > 1.3, JSON.stringify(moved));

  // 改文字（自定义块 contenteditable）
  await evalIn(`(() => {
    const el = [...document.querySelectorAll('.slide [data-custom]')].find(e => e.textContent.includes('双击输入文字'));
    el.focus();
    el.textContent = '自定义文字：重点结论';
    el.blur();
  })()`);
  await sleep(900);
  const textNow = JSON.parse(await blocks()).find((b) => b.id === added.id)?.text;
  check('自定义文字可编辑并写回', textNow === '自定义文字：重点结论', String(textNow));

  // 编辑中拖动：聚焦文本，用左上握把拖，文字不应丢
  // 编辑中拖动：聚焦文本，用左上握把拖，文字不应丢
  const x0 = await evalIn(`Number((__dsState.session.pages[__dsState.active].blocks.find(b => b.id === '${added.id}') || {}).x)`);
  await evalIn(`(() => {
    const el = [...document.querySelectorAll('.slide [data-custom]')].find(e => e.textContent.includes('自定义文字'));
    el.focus();
    el.textContent = '边打字边拖';
  })()`);
  const gripPos = await evalIn(`(() => {
    const els = [...document.querySelectorAll('.slide [data-block-id]')];
    const idx = els.findIndex(e => e.dataset.blockId === '${added.id}');
    const g = [...document.querySelectorAll('.slide .block-grip')].find(x => Number(x.dataset.index) === idx);
    const r = g.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: gripPos.x, y: gripPos.y, button: 'left', clickCount: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gripPos.x + 40, y: gripPos.y + 30, button: 'left', buttons: 1 }, sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: gripPos.x + 40, y: gripPos.y + 30, button: 'left', clickCount: 1 }, sessionId);
  await sleep(900);
  const editDrag = await evalIn(`JSON.stringify((() => { const b = __dsState.session.pages[__dsState.active].blocks.find(x => x.id === '${added.id}'); return b ? { x: b.x, text: b.text } : null; })())`);
  const ed = JSON.parse(editDrag);
  check('编辑中也能拖动且不丢文字', Boolean(ed) && ed.x > x0 + 0.1 && ed.text === '边打字边拖', `${x0} → ${editDrag}`);
  await evalIn('document.getElementById("addImageBlockBtn").click()');
  await sleep(700);
  await evalIn('document.getElementById("addRuleBlockBtn").click()');
  await sleep(700);
  const b3 = JSON.parse(await blocks());
  check('＋图片 和 ＋线 各加一块', b3.some((b) => b.kind === 'image') && b3.some((b) => b.kind === 'rule'), `${b3.length} 块`);

  // 选中 + 删除
  await evalIn(`(() => {
    const el = document.querySelector('.slide [data-block-id="${added.id}"]');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + 10, clientY: r.top + 10, button: 0 }));
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + 10, clientY: r.top + 10, button: 0 }));
  })()`);
  await sleep(400);
  const delEnabled = await evalIn('document.getElementById("delBlockBtn").disabled === false');
  await evalIn('document.getElementById("delBlockBtn").click()');
  await sleep(800);
  const b4 = JSON.parse(await blocks());
  check('选中后可删除块', delEnabled === true && !b4.some((b) => b.text === '自定义文字：重点结论'), `${b4.length} 块`);

  // 撤销恢复
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(800);
  const b5 = JSON.parse(await blocks());
  check('撤销恢复被删的块', b5.some((b) => b.id === added.id), `${b5.length} 块 / ids=${b5.map((b) => b.id).join(',')}`);

  // 导出包含自定义文字
  await evalIn('document.getElementById("exportBtn").click()');
  let file = null;
  for (let i = 0; i < 30; i++) {
    await sleep(400);
    const files = fs.readdirSync(DL).filter((f) => f.endsWith('.pptx'));
    if (files.length) {
      file = path.join(DL, files[0]);
      break;
    }
  }
  let hasText = false;
  if (file) {
    const zip = await readZip(fs.readFileSync(file));
    const xml = zip.get('ppt/slides/slide1.xml').toString('utf8');
    hasText = xml.includes('边打字边拖');
  }
  check('导出的 pptx 含新增文字', hasText, file ? path.basename(file) : '无文件');

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 160));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
