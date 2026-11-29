// 新增工具：改标题、复制页、改版式、设图、导出 pptx、工程文件读写。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from '../mcp/server.js';

const { handle } = createServer();
let id = 0;
const rpc = async (method, params) => handle({ jsonrpc: '2.0', id: ++id, method, params });
const call = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  if (!res || res.error) throw new Error(`${name}: ${res?.error?.message}`);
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

const SRC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

const created = await call('deck_create', { title: '工具测试' });
const sid = created.sessionId;
await call('deck_set_outline', {
  sessionId: sid,
  pages: [
    { title: '封面', lead: '一句话', layoutHint: 'hero' },
    { title: '要点页', lead: '结论', layoutHint: 'text-only' },
  ],
});
await call('deck_fill_page', { sessionId: sid, pageIndex: 1, bullets: ['a', 'b'], notes: 'n' });

await check('deck_set_title', async () => {
  const r = await call('deck_set_title', { sessionId: sid, title: '改过的工程' });
  assert.equal(r.title, '改过的工程');
});

await check('deck_duplicate_page：复制插到后面', async () => {
  const r = await call('deck_duplicate_page', { sessionId: sid, pageIndex: 0 });
  assert.equal(r.pages, 3);
  const deck = (await call('deck_get', { sessionId: sid })).deck;
  assert.equal(deck.pages[1].title, '封面');
  assert.equal(deck.pages[2].title, '要点页');
});

await check('deck_set_layout', async () => {
  await call('deck_set_layout', { sessionId: sid, pageIndex: 2, layoutHint: 'two-col' });
  const deck = (await call('deck_get', { sessionId: sid })).deck;
  assert.equal(deck.pages[2].layoutHint, 'two-col');
});

await check('deck_set_image：写入 data URI', async () => {
  await call('deck_set_image', { sessionId: sid, pageIndex: 2, src: SRC, caption: '测试图' });
  const deck = (await call('deck_get', { sessionId: sid })).deck;
  assert.equal(deck.pages[2].media[0].caption, '测试图');
  assert.match(deck.pages[2].media[0].src, /^data:image\/png/);
});

await check('deck_set_image：太大要拒绝', async () => {
  const huge = 'data:image/jpeg;base64,' + 'A'.repeat(91000);
  await assert.rejects(() => call('deck_set_image', { sessionId: sid, pageIndex: 2, src: huge }), /太大/);
});

await check('deck_files / deck_read_file / deck_write_file', async () => {
  const files = (await call('deck_files', { sessionId: sid })).files;
  const paths = files.map((f) => f.path);
  assert.ok(paths.includes('deck.json'));
  assert.ok(paths.includes('outline.md'));
  const pagePath = paths.find((p) => p.startsWith('pages/'));
  assert.ok(pagePath);

  const read = await call('deck_read_file', { sessionId: sid, path: pagePath });
  assert.equal(read.kind, 'json');

  await call('deck_write_file', {
    sessionId: sid,
    path: pagePath,
    content: { title: '文件写标题', lead: 'L', bullets: ['x'], notes: 'n' },
  });
  const deck = (await call('deck_get', { sessionId: sid })).deck;
  assert.equal(deck.pages[0].title, '文件写标题');
  assert.deepEqual(deck.pages[0].bullets, ['x']);
});

await check('deck_write_file 不允许写任意路径', async () => {
  await assert.rejects(
    () => call('deck_write_file', { sessionId: sid, path: 'assets/x.png', content: {} }),
    /只能写/
  );
});

await check('deck_export_pptx：真的落盘', async () => {
  const out = path.resolve('.tmp', 'tools-export.pptx');
  fs.rmSync(out, { force: true });
  const r = await call('deck_export_pptx', { sessionId: sid, path: out });
  assert.ok(fs.existsSync(out), '文件应该存在');
  assert.ok(r.bytes > 5000, `文件太小: ${r.bytes}`);
  assert.equal(r.pages, 3);
});

await check('deck_attach_image：base64 写入', async () => {
  await call('deck_attach_image', {
    sessionId: sid,
    pageIndex: 1,
    dataBase64: SRC.split(',')[1],
    mime: 'image/png',
    caption: '附加图',
  });
  const deck = (await call('deck_get', { sessionId: sid })).deck;
  assert.equal(deck.pages[1].media[0].caption, '附加图');
});

await check('deck_attach_image：非图片 mime 拒绝', async () => {
  await assert.rejects(
    () => call('deck_attach_image', { sessionId: sid, pageIndex: 1, dataBase64: 'AA==', mime: 'text/plain' }),
    /image/
  );
});

await check('deck_fetch_image：抓取 + 内网/非图片防护', async () => {
  const http = await import('node:http');
  const png = Buffer.from(SRC.split(',')[1], 'base64');
  const server = http.createServer((req, res) => {
    if (req.url === '/img.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png);
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('not an image');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 默认禁止内网
    await assert.rejects(() => call('deck_fetch_image', { sessionId: sid, pageIndex: 0, url: `${base}/img.png` }), /内网/);

    process.env.DECK_ALLOW_PRIVATE = '1';
    const ok = await call('deck_fetch_image', { sessionId: sid, pageIndex: 0, url: `${base}/img.png`, caption: '抓来的图' });
    assert.equal(ok.ok, true);
    assert.match(ok.notice, /版权/, '应提示版权');
    assert.match(ok.source, /^http:\/\/127\.0\.0\.1/, '应记录来源 URL');
    const deck = (await call('deck_get', { sessionId: sid })).deck;
    assert.equal(deck.pages[0].media[0].caption, '抓来的图');
    assert.match(deck.pages[0].media[0].src, /^data:image\/png/);
    assert.equal(deck.pages[0].media[0].source, `${base}/img.png`, '来源应写进页面数据');

    await assert.rejects(() => call('deck_fetch_image', { sessionId: sid, pageIndex: 0, url: `${base}/x.txt` }), /不是图片/);
    await assert.rejects(() => call('deck_fetch_image', { sessionId: sid, pageIndex: 0, url: 'file:///etc/passwd' }), /http/);
  } finally {
    delete process.env.DECK_ALLOW_PRIVATE;
    server.close();
  }
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
