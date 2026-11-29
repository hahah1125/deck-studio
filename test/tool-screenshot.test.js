// deck_screenshot 工具：MCP 调用返回 SVG，且内容与页面一致。
import assert from 'node:assert/strict';
import { createServer } from '../mcp/server.js';

const { handle } = createServer();
let id = 0;
const rpc = async (method, params) => handle({ jsonrpc: '2.0', id: ++id, method, params });
const call = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  if (!res || res.error) throw new Error(res?.error?.message || 'rpc failed');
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

const created = await call('deck_create', { title: '截图测试' });
const sid = created.sessionId;
await call('deck_set_outline', { sessionId: sid, pages: [{ title: '封面页', lead: '一句话结论', layoutHint: 'hero' }] });

await check('deck_screenshot 返回 SVG', async () => {
  const r = await call('deck_screenshot', { sessionId: sid, pageIndex: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.width, 1280);
  assert.equal(r.height, 720);
  assert.match(r.svg, /^<svg xmlns/);
  assert.match(r.svg, /封面页/);
});

await check('越界页报 not_found', async () => {
  const res = await rpc('tools/call', { name: 'deck_screenshot', arguments: { sessionId: sid, pageIndex: 9 } });
  assert.equal(res.error.data.code, 'not_found');
});

await check('工具清单里有 deck_screenshot', async () => {
  const r = await rpc('tools/list');
  const names = r.result.tools.map((t) => t.name);
  assert.ok(names.includes('deck_screenshot'));
  assert.equal(names.length, 29);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
