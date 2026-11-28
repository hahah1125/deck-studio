// 读成品 pptx：解析、分页读、导入本体。解析是异步的（浏览器/Node 通用）。
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../mcp/server.js';
import { readPptxFile } from '../bundle/core/pptx.js';
import { LIMITS } from '../bundle/core/schema.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'sample-deck.pptx');

const { handle } = createServer();
let id = 0;
const rpc = async (method, params) => handle({ jsonrpc: '2.0', id: ++id, method, params });
const call = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  if (!res || res.error) return { __error: res?.error };
  return JSON.parse(res.result.content[0].text);
};

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
}

/* ---------- 直接解析 ---------- */
await check('解析 pptx：3 页', async () => {
  const parsed = await readPptxFile(FIXTURE);
  assert.equal(parsed.count, 3);
});

await check('解析 pptx：标题与段落', async () => {
  const s = (await readPptxFile(FIXTURE)).slides;
  assert.equal(s[0].title, '珠海航展 2026');
  assert.deepEqual(
    s[1].paragraphs.map((p) => p.text),
    ['参展企业 1200+ 家', '静态展示 12 万㎡', '首设无人系统展区']
  );
});

await check('解析 pptx：备注', async () => {
  const s = (await readPptxFile(FIXTURE)).slides;
  assert.equal(s[0].notes, '开场先给结论，二十秒讲完');
});

/* ---------- 工具：分段读 ---------- */
await check('pptx_read：全文', async () => {
  const r = await call('pptx_read', { path: FIXTURE });
  assert.equal(r.total, 3);
  assert.equal(r.slides.length, 3);
});

await check('pptx_read：只读第 2 页', async () => {
  const r = await call('pptx_read', { path: FIXTURE, from: 1, to: 1 });
  assert.equal(r.slides.length, 1);
  assert.equal(r.slides[0].title, '一页看懂');
});

await check('pptx_read：坏文件报 invalid_arg', async () => {
  const r = await call('pptx_read', { path: path.join(HERE, 'fixtures', 'nope.pptx') });
  assert.equal(r.__error.data.code, 'invalid_arg');
});

/* ---------- 工具：导入本体 ---------- */
let sessionId;
await check('deck_import_pptx：导入成 3 页', async () => {
  const r = await call('deck_import_pptx', { path: FIXTURE });
  assert.equal(r.ok, true);
  assert.equal(r.pages, 3);
  assert.equal(r.phase, 'content');
  sessionId = r.sessionId;
});

await check('导入后内容可在本体里读', async () => {
  const d = (await call('deck_get', { sessionId })).deck;
  assert.equal(d.title, '珠海航展 2026');
  assert.equal(d.pages[1].title, '一页看懂');
  assert.equal(d.pages[1].bullets.length, 3);
  assert.equal(d.pages[0].layoutHint, 'hero');
});

await check('导入后仍满足本体约束（长度/条数）', async () => {
  const d = (await call('deck_get', { sessionId })).deck;
  for (const p of d.pages) {
    assert.ok([...p.title].length <= LIMITS.title, `标题超长: ${p.title}`);
    assert.ok(p.bullets.length <= LIMITS.bullets);
    p.bullets.forEach((b) => assert.ok([...b].length <= LIMITS.bullet, `要点超长: ${b}`));
  }
});

await check('deck_get_page：逐页读', async () => {
  const r = await call('deck_get_page', { sessionId, pageIndex: 2 });
  assert.equal(r.page.title, '亮点装备');
  assert.equal(r.total, 3);
});

await check('导入的稿子可以继续用工具改，且可撤销', async () => {
  const before = (await call('deck_get_page', { sessionId, pageIndex: 1 })).page.bullets.length;
  await call('deck_update_block', { sessionId, pageIndex: 1, block: 'bullets', value: ['只剩一条'] });
  assert.equal((await call('deck_get_page', { sessionId, pageIndex: 1 })).page.bullets.length, 1);
  await call('deck_undo', { sessionId });
  assert.equal((await call('deck_get_page', { sessionId, pageIndex: 1 })).page.bullets.length, before);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
