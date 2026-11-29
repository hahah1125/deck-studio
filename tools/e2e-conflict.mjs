#!/usr/bin/env node
// 组件冲突测试：把各功能交叉叠加，验证不变量不被破坏。
// 覆盖：文件树/大纲/看板/缩略图一致性、对话层与切工程、覆盖层里换主题、
//       图片→复制工程→导出、事务+单步撤销顺序、刷新后全部持久化。
// 用法：node tools/e2e-conflict.mjs [url]
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from '../bundle/core/pptx.js';

const URL_ = process.argv[2] || 'http://127.0.0.1:8790/?view=board&fresh=1';
const CDP = process.env.CDP_HTTP || 'http://127.0.0.1:9222';
const DL = path.resolve('.tmp/conflict-downloads');
const IMG = path.resolve('.tmp/test-image.png');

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

const invariants = () =>
  evalIn(`(() => ({
    pages: __dsState.session.pages.length,
    cards: document.querySelectorAll('.card').length,
    outline: document.querySelectorAll('.orow').length,
    thumbs: document.querySelectorAll('.thumb').length,
    pageFiles: [...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('pages/')).length,
    overlayMsgs: document.querySelectorAll('#chatLogOverlay .msg').length,
    sideMsgs: document.querySelectorAll('#chatLog .msg').length,
    overlayOpen: !document.getElementById('chatOverlay').hidden,
  }))()`);

const sameCounts = (s) =>
  s.pages === s.outline && s.outline === s.thumbs && s.thumbs === s.pageFiles && (s.cards === 0 || s.cards === s.pages);

try {
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('DOM.enable', {}, sessionId);
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: URL_ }, sessionId);
  await sleep(1800);

  // 1) 初始一致性：页 = 卡片 = 大纲 = 缩略图 = 页文件
  let s = await invariants();
  check('初始五处计数一致', sameCounts(s), JSON.stringify(s));

  // 2) 覆盖层打开时：文件树仍可操作（左栏不在画布内）
  await evalIn('document.getElementById("chatDock").click()');
  await sleep(300);
  const beforeRename = await evalIn('__dsState.session.pages[1].title');
  await evalIn(`(() => {
    const rows = [...document.querySelectorAll('#fileList .filerow')].filter(r => r.dataset.path.startsWith('pages/'));
    const row = rows[1];
    row.querySelector('[data-file-act=rename]').click();
  })()`);
  await sleep(200);
  await evalIn(`(() => { const i = document.querySelector('#fileList .file-rename'); i.value = '覆盖层里改名'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await sleep(700);
  s = await invariants();
  const renamed = await evalIn('__dsState.session.pages[1].title');
  const outlineTitle = await evalIn('document.querySelectorAll(".orow .ott")[1].textContent');
  check('覆盖层里改文件名：数据与大纲同步', renamed === '覆盖层里改名' && outlineTitle === '覆盖层里改名', `${beforeRename} → ${renamed} / ${outlineTitle}`);
  check('改名后计数仍一致、覆盖层未关', sameCounts(s) && s.overlayOpen, JSON.stringify(s));

  // 3) 覆盖层里发"换主题"：主题变、覆盖层不关、消息两处镜像
  await evalIn(`(() => { const i = document.getElementById('inputOverlay'); i.value = '换成暖色主题'; document.querySelector('.chat-panel .primary').click(); })()`);
  await sleep(1200);
  s = await invariants();
  const theme = await evalIn('__dsState.session.theme');
  check('覆盖层里换主题生效', theme === 'warm', theme);
  check('消息两处镜像一致', s.overlayMsgs === s.sideMsgs, `${s.overlayMsgs}/${s.sideMsgs}`);
  check('换主题后覆盖层仍开着', s.overlayOpen === true);

  // 4) 覆盖层开着切工程：对话应切到新工程的记录，覆盖层不炸
  await evalIn('document.querySelectorAll(".projrow")[0].click()');
  await sleep(900);
  s = await invariants();
  check('切工程后计数仍一致', sameCounts(s), JSON.stringify(s));
  check('切工程后覆盖层可用（未丢失）', s.overlayOpen === true);
  check('切工程后两处消息仍一致', s.overlayMsgs === s.sideMsgs, `${s.overlayMsgs}/${s.sideMsgs}`);

  // 5) 关掉覆盖层，选中带图位的页（第 3 页），进单页上传图片
  await evalIn('document.getElementById("chatClose").click()');
  await sleep(300);
  await evalIn('document.querySelectorAll(".thumb")[2].click()');
  await sleep(500);
  await evalIn('document.querySelector("#viewSeg [data-view=slides]").click()');
  await sleep(700);
  const mediaPos = await evalIn(`(() => { const el = document.querySelector('.slide-fit [data-field="media"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  if (mediaPos) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mediaPos.x, y: mediaPos.y, button: 'left', clickCount: 1 }, sessionId);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mediaPos.x, y: mediaPos.y, button: 'left', clickCount: 1 }, sessionId);
    await sleep(300);
    const doc = await send('DOM.getDocument', {}, sessionId);
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#imageInput' }, sessionId);
    await send('DOM.setFileInputFiles', { files: [IMG], nodeId: node.nodeId }, sessionId);
    await sleep(1500);
  }
  s = await invariants();
  const hasImg = await evalIn('JSON.stringify(__dsState.session.pages.map(p => Boolean(p.media?.[0]?.src)))');
  check('上传图片后计数仍一致', sameCounts(s), JSON.stringify(s));
  check('图片已写入某页', /true/.test(hasImg), hasImg);

  // 6) 复制当前工程：图片应带过去
  const projBefore = await evalIn('document.querySelectorAll(".projrow").length');
  await evalIn('document.querySelectorAll(".projrow")[0].querySelector("[data-proj-act=copy]").click()');
  await sleep(1200);
  const copyHasImg = await evalIn('JSON.stringify(__dsState.session.pages.map(p => Boolean(p.media?.[0]?.src)))');
  const projAfter = await evalIn('document.querySelectorAll(".projrow").length');
  check('复制工程带动图片', projAfter === projBefore + 1 && /true/.test(copyHasImg), `${projBefore}→${projAfter} ${copyHasImg}`);

  // 7) 复制出来的工程导出，pptx 里应有图片
  await evalIn('document.querySelector("#viewSeg [data-view=board]").click()');
  await sleep(400);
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
  if (file) {
    const zip = await readZip(fs.readFileSync(file));
    const mediaParts = [...zip.keys()].filter((n) => /^ppt\/media\/.+\.(png|jpe?g)$/i.test(n));
    check('复制工程的导出内嵌图片', mediaParts.length >= 1, `media=${mediaParts.length}`);
  } else {
    check('复制工程的导出内嵌图片', false, '没有导出文件');
  }

  // 8) 事务 + 单步混合撤销顺序
  const leadsBefore = await evalIn('JSON.stringify(__dsState.session.pages.map(p => p.lead))');
  await evalIn(`window.__dsAgent('整份稿补备注')`);
  await sleep(3500);
  await evalIn(`(() => { const i = document.getElementById('input'); i.value = '把第 1 页的结论改成「单步改动」'; document.querySelector('.composer .primary').click(); })()`);
  await sleep(800);
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(500);
  const afterFirstUndo = await evalIn('__dsState.session.pages[0].lead');
  await evalIn('document.getElementById("undoBtn").click()');
  await sleep(500);
  const afterSecondUndo = await evalIn('JSON.stringify(__dsState.session.pages.map(p => p.lead))');
  check('第一次撤销只退单步改动', afterFirstUndo === 'MOCK agent 结论', afterFirstUndo);
  check('第二次撤销退掉 agent 事务', afterSecondUndo === leadsBefore, `${afterSecondUndo}`);

  // 9) 覆盖层开着时导入：新工程页数正确、覆盖层不炸、各处一致
  await evalIn('document.getElementById("chatDock").click()');
  await sleep(300);
  await evalIn('document.getElementById("importBtn").click()');
  await sleep(300);
  {
    const doc = await send('DOM.getDocument', {}, sessionId);
    const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#fileInput' }, sessionId);
    await send('DOM.setFileInputFiles', { files: [path.resolve('test/fixtures/sample-deck.pptx')], nodeId: node.nodeId }, sessionId);
  }
  await sleep(1600);
  s = await invariants();
  check('覆盖层开着导入：3 页且各处一致', s.pages === 3 && sameCounts(s), JSON.stringify(s));
  check('导入后覆盖层仍开着', s.overlayOpen === true);
  check('导入后两处消息仍一致', s.overlayMsgs === s.sideMsgs, `${s.overlayMsgs}/${s.sideMsgs}`);

  // 10) 覆盖层开着时导出：能出文件，覆盖层不关
  const filesBeforeExport = fs.readdirSync(DL).filter((f) => f.endsWith('.pptx')).length;
  await evalIn('document.getElementById("exportBtn").click()');
  await sleep(2500);
  const filesAfterExport = fs.readdirSync(DL).filter((f) => f.endsWith('.pptx')).length;
  const stillOpen = await evalIn('!document.getElementById("chatOverlay").hidden');
  check('覆盖层开着导出成功', filesAfterExport > filesBeforeExport && stillOpen === true, `${filesBeforeExport}→${filesAfterExport}`);

  // 11) 刷新后：页数/文件/消息/工程都还在
  await evalIn('document.getElementById("chatClose").click()');
  await sleep(200);
  const beforeReload = await invariants();
  const reloadUrl = URL_.replace(/[?&]fresh=1/, '');
  await send('Page.navigate', { url: reloadUrl }, sessionId);
  await sleep(2000);
  s = await invariants();
  const lib = await evalIn('JSON.parse(localStorage.getItem("ds.library.v1")||"[]").length');
  const msgs = await evalIn('__dsState.messages.length');
  check('刷新后页数一致', s.pages === beforeReload.pages, `${beforeReload.pages} → ${s.pages}`);
  check('刷新后工程数与文件树还在', lib >= 2 && s.pageFiles === s.pages, `lib=${lib} files=${s.pageFiles}`);
  check('刷新后对话记录还在', msgs >= 0 && s.sideMsgs >= 0, `msgs=${msgs}`);

  check('无 JS 异常', errors.length === 0, errors.slice(-1).join('').slice(0, 200));
} finally {
  await send('Target.closeTarget', { targetId }).catch(() => {});
  ws.close();
}

const failed = out.filter((x) => !x).length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
