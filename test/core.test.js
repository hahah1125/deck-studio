// 本体 + 工具 + MCP 的协议测试。不打网络、不起进程。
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

/* ---------- 协议 ---------- */
check('initialize 返回协议与能力', () => {
  const r = rpc('initialize', {});
  assert.equal(r.result.protocolVersion, '2024-11-05');
  assert.ok(r.result.capabilities.tools);
});

check('tools/list 暴露本体操作', () => {
  const r = rpc('tools/list', {});
  const names = r.result.tools.map((t) => t.name);
  for (const n of ['deck_create', 'deck_set_outline', 'deck_fill_page', 'deck_update_block', 'deck_undo']) {
    assert.ok(names.includes(n), `缺少 ${n}`);
  }
});

check('describe 兼容 Executa（Anna 可直接用）', () => {
  const r = rpc('describe', {});
  assert.equal(r.result.name, 'deck-studio');
  assert.ok(r.result.tools.length > 5);
});

/* ---------- 正常流程 ---------- */
let sessionId;
check('deck_create', () => {
  const r = call('deck_create', { title: '珠海航展 2026', brief: { scene: 'report', pages: 6 } });
  assert.equal(r.ok, true);
  assert.match(r.sessionId, /^s/);
  sessionId = r.sessionId;
});

check('deck_set_outline：只写结构，phase=outline', () => {
  const r = call('deck_set_outline', {
    sessionId,
    pages: [
      { title: '珠海航展 2026', layoutHint: 'hero' },
      { title: '一页看懂' },
      { title: '亮点装备', layoutHint: 'left-image' },
      { title: '飞行表演' },
      { title: '产业信号', layoutHint: 'two-col' },
      { title: '结尾' },
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.phase, 'outline');
  assert.equal(r.stats.pages, 6);
});

check('有 lead 但没写正文时，phase 仍是 outline', () => {
  const created = call('deck_create', { title: 'phase 语义' });
  call('deck_set_outline', {
    sessionId: created.sessionId,
    pages: [{ title: '封面', lead: '一句话' }, { title: '第二页' }],
  });
  const d = call('deck_get', { sessionId: created.sessionId }).deck;
  assert.equal(d.phase, 'outline');
  assert.equal(d.pages[0].filled, false);
});

check('deck_fill_page：写一页后 phase=filling', () => {
  const r = call('deck_fill_page', {
    sessionId,
    pageIndex: 2,
    lead: '重点不是新机型，是有人/无人协同',
    bullets: ['歼-35A 首次公开静态展示', '攻击-11 与歼-20 编队飞行', '无人僚机概念实物首秀'],
    media: [{ caption: '歼-35A 静态展示 · 横版', ratio: '16:9' }],
    notes: '先讲协同，再讲机型',
  });
  assert.equal(r.ok, true);
  assert.equal(r.phase, 'filling');
});

check('deck_get 读回内容一致', () => {
  const r = call('deck_get', { sessionId });
  const p = r.deck.pages[2];
  assert.equal(p.bullets.length, 3);
  assert.equal(p.media[0].caption, '歼-35A 静态展示 · 横版');
  assert.equal(p.filled, true);
});

/* ---------- 约束：模型改不坏 ---------- */
check('标题超长被拒绝（too_long）', () => {
  const r = call('deck_update_block', { sessionId, pageIndex: 1, block: 'title', value: '这是一个明显超过二十四个字限制的标题用来测试约束是否生效' });
  assert.equal(r.__error.data.code, 'too_long');
});

check('要点超过上限（8 条）被拒绝（too_many）', () => {
  const r = call('deck_update_block', { sessionId, pageIndex: 1, block: 'bullets', value: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] });
  assert.equal(r.__error.data.code, 'too_many');
});

check('6 条要点允许写入（放宽后）', () => {
  const r = call('deck_update_block', { sessionId, pageIndex: 1, block: 'bullets', value: ['a', 'b', 'c', 'd', 'e', 'f'] });
  assert.ok(r && !r.__error, JSON.stringify(r).slice(0, 80));
  const got = call('deck_get', { sessionId });
  assert.equal(got.deck.pages[1].bullets.length, 6);
});

check('主题枚举外被拒绝', () => {
  const r = call('deck_set_theme', { sessionId, theme: 'cyberpunk' });
  assert.equal(r.__error.data.code, 'invalid_arg');
});

check('非法页序号被拒绝（not_found）', () => {
  const r = call('deck_fill_page', { sessionId, pageIndex: 99, lead: 'x' });
  assert.equal(r.__error.data.code, 'not_found');
});

/* ---------- 撤销与重排 ---------- */
check('update_block 后 undo 恢复原文', () => {
  const before = call('deck_get', { sessionId }).deck.pages[1].title;
  call('deck_update_block', { sessionId, pageIndex: 1, block: 'title', value: '一眼看懂的航展' });
  assert.equal(call('deck_get', { sessionId }).deck.pages[1].title, '一眼看懂的航展');
  call('deck_undo', { sessionId });
  assert.equal(call('deck_get', { sessionId }).deck.pages[1].title, before);
});

check('reorder 后可撤销回原顺序', () => {
  const titles = () => call('deck_get', { sessionId }).deck.pages.map((p) => p.title);
  const before = titles();
  call('deck_reorder', { sessionId, from: 0, to: 2 });
  assert.notDeepEqual(titles(), before);
  call('deck_undo', { sessionId });
  assert.deepEqual(titles(), before);
});

check('delete_page 后可撤销恢复', () => {
  const n = call('deck_get', { sessionId }).deck.pages.length;
  call('deck_delete_page', { sessionId, pageIndex: 0 });
  assert.equal(call('deck_get', { sessionId }).deck.pages.length, n - 1);
  call('deck_undo', { sessionId });
  assert.equal(call('deck_get', { sessionId }).deck.pages.length, n);
});

/* ---------- 自查 ---------- */
check('deck_validate 报出空页', () => {
  const r = call('deck_validate', { sessionId });
  assert.ok(r.issues.some((i) => i.code === 'empty_page'));
});

check('未知工具报错而不是静默', () => {
  const r = call('deck_nope', {});
  assert.equal(r.__error.data.code, 'unknown_tool');
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
