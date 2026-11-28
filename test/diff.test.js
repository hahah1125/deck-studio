// 变更感知：谁改的（user / agent）、改了哪、前后是什么。
import assert from 'node:assert/strict';
import { createServer } from '../mcp/server.js';
import { applyOp } from '../bundle/core/session.js';

const { handle, store } = createServer();
let id = 0;
const rpc = (method, params) => handle({ jsonrpc: '2.0', id: ++id, method, params });
const call = (name, args) => {
  const res = rpc('tools/call', { name, arguments: args });
  if (res.error) return { __error: res.error };
  return JSON.parse(res.result.content[0].text);
};

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
}

check('deck_diff 能区分谁改的、改了哪、前后是什么', () => {
  const s = call('deck_create', { title: 'diff 测试' });
  call('deck_set_outline', { sessionId: s.sessionId, pages: [{ title: 'A' }, { title: 'B' }] });
  // 模拟用户在看板上手改
  applyOp(store.get(s.sessionId), { type: 'update_block', pageIndex: 0, block: 'title', value: '用户手改的标题' }, { actor: 'user' });

  const d = call('deck_diff', { sessionId: s.sessionId, sinceSeq: 0 });
  const actors = d.entries.map((e) => e.actor);
  assert.ok(actors.includes('agent'), '应记录 agent 的改动');
  assert.ok(actors.includes('user'), '应记录用户的改动');
  const userEntry = d.entries.find((e) => e.actor === 'user');
  assert.equal(userEntry.diff.before, 'A');
  assert.equal(userEntry.diff.after, '用户手改的标题');
  assert.equal(userEntry.diff.pageIndex, 0);
});

check('deck_diff 支持 sinceSeq 增量（只返回之后的）', () => {
  const s = call('deck_create', { title: 'diff 增量' });
  call('deck_set_outline', { sessionId: s.sessionId, pages: [{ title: 'A' }] });
  const mid = call('deck_get', { sessionId: s.sessionId }).deck.seq;
  call('deck_update_block', { sessionId: s.sessionId, pageIndex: 0, block: 'title', value: 'B' });
  const d = call('deck_diff', { sessionId: s.sessionId, sinceSeq: mid });
  assert.equal(d.entries.length, 1);
  assert.equal(d.entries[0].diff.after, 'B');
});

check('撤销也会进历史（可追溯谁退的）', () => {
  const s = call('deck_create', { title: 'undo 历史' });
  call('deck_set_outline', { sessionId: s.sessionId, pages: [{ title: 'A' }] });
  call('deck_undo', { sessionId: s.sessionId });
  const d = call('deck_diff', { sessionId: s.sessionId, sinceSeq: 0 });
  assert.ok(d.entries.some((e) => e.type === 'undo'));
});

check('fill_page 的 diff 带前后内容', () => {
  const s = call('deck_create', { title: 'fill diff' });
  call('deck_set_outline', { sessionId: s.sessionId, pages: [{ title: 'A' }] });
  call('deck_fill_page', { sessionId: s.sessionId, pageIndex: 0, lead: '一句话', bullets: ['a', 'b'] });
  call('deck_update_block', { sessionId: s.sessionId, pageIndex: 0, block: 'bullets', value: ['a'] });
  const d = call('deck_diff', { sessionId: s.sessionId, sinceSeq: 0 });
  const entry = d.entries.find((e) => e.type === 'update_block' && e.diff.block === 'bullets');
  assert.deepEqual(entry.diff.before, ['a', 'b']);
  assert.deepEqual(entry.diff.after, ['a']);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
