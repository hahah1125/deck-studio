// Block 模型：冻结布局、几何校验、撤销、持久化、渲染一致性。
import assert from 'node:assert/strict';
import { createSession, applyOp, undo, snapshot } from '../bundle/core/session.js';
import { materialize, getBlocks, validateBlocks, blockText } from '../bundle/core/blocks.js';
import { deriveBlocks } from '../bundle/core/layouts.js';
import { filesFromSession, sessionFromFiles } from '../bundle/core/project.js';
import { renderSlideHTML } from '../bundle/core/render-html.js';
import { renderPageSVG } from '../bundle/core/render-svg.js';

let pass = 0;
let fail = 0;
const check = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
};

const page = {
  id: 'p1',
  title: '标题',
  lead: '结论一句话',
  bullets: ['要点一', '要点二'],
  media: [],
  notes: '',
  layoutHint: 'left-image',
};

check('materialize：把自动布局冻成带坐标的块', () => {
  const blocks = materialize(page, 'biz');
  assert.ok(blocks.length >= 3);
  for (const b of blocks) {
    assert.ok(b.id && b.kind);
    assert.ok(Number.isFinite(b.x) && Number.isFinite(b.y));
    assert.ok(b.w > 0 && b.h > 0);
  }
  const derived = deriveBlocks(page, 'biz').blocks.length;
  assert.equal(blocks.length, derived);
});

check('getBlocks：没有 blocks 时回退自动布局', () => {
  const blocks = getBlocks(page, 'biz');
  assert.equal(blocks.length, deriveBlocks(page, 'biz').blocks.length);
  assert.ok(blocks[0].id.startsWith('auto_'));
});

check('getBlocks：有 blocks 时用冻结的', () => {
  const frozen = materialize(page, 'biz');
  frozen[0].x = 1.5;
  const blocks = getBlocks({ ...page, blocks: frozen }, 'biz');
  assert.equal(blocks[0].x, 1.5);
});

check('validateBlocks：拒绝非法 kind / 超量 / 出界', () => {
  assert.throws(() => validateBlocks([{ kind: 'video', x: 0, y: 0, w: 1, h: 1 }]), /不支持/);
  assert.throws(() => validateBlocks(Array.from({ length: 31 }, () => ({ kind: 'rule' }))), /最多/);
  assert.throws(() => validateBlocks([{ kind: 'rule', x: 20, y: 0, w: 1, h: 1 }]), /超出/);
});

check('set_blocks 可撤销（回到冻结前的自动布局）', () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A', layoutHint: 'text-only' }] });
  const pageId = s.pages[0].id;
  applyOp(s, { type: 'set_blocks', pageIndex: 0, blocks: materialize(s.pages[0], s.theme) });
  assert.ok(Array.isArray(s.pages[0].blocks));

  // 移动一个块
  const moved = s.pages[0].blocks.map((b, i) => (i === 0 ? { ...b, x: b.x + 1 } : b));
  applyOp(s, { type: 'set_blocks', pageIndex: 0, blocks: moved });
  assert.equal(s.pages[0].blocks[0].x, moved[0].x);

  undo(s); // 回到冻结状态
  assert.notEqual(s.pages[0].blocks[0].x, moved[0].x);
  undo(s); // 回到没有 blocks
  assert.equal(s.pages[0].blocks, undefined);
  assert.equal(snapshot(s).pages[0].id, pageId);
});

check('工程文件往返保留 blocks', () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A', layoutHint: 'text-only' }] });
  applyOp(s, { type: 'set_blocks', pageIndex: 0, blocks: materialize(s.pages[0], s.theme) });
  const files = filesFromSession(snapshot(s));
  const back = sessionFromFiles(files);
  assert.ok(Array.isArray(back.pages[0].blocks));
  assert.equal(back.pages[0].blocks.length, s.pages[0].blocks.length);
});

check('渲染使用冻结坐标（HTML 与 SVG 都有新位置）', () => {
  const blocks = materialize(page, 'biz');
  const target = blocks.find((b) => b.kind === 'text');
  target.x = 3.25;
  target.y = 1.5;
  const frozen = { ...page, blocks };
  const html = renderSlideHTML(frozen, 'biz');
  assert.match(html, new RegExp(`left:\\s*${Math.round(3.25 * 96)}px`));
  const svg = renderPageSVG(frozen, 'biz');
  assert.match(svg, /translate\(\s*312/, 'SVG 应使用新坐标');
});

check('add_block：自动布局上新增，撤销回到无 blocks', () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A', layoutHint: 'text-only' }] });
  const { diff } = applyOp(s, { type: 'add_block', pageIndex: 0, block: { kind: 'text', text: '新文本', x: 1, y: 1, w: 4, h: 1 } });
  assert.ok(s.pages[0].blocks.some((b) => b.id === diff.blockId && b.text === '新文本'));
  undo(s);
  assert.equal(s.pages[0].blocks, undefined);
});

check('delete_block：删除后撤销原位恢复', () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A', layoutHint: 'text-only' }] });
  applyOp(s, { type: 'set_blocks', pageIndex: 0, blocks: materialize(s.pages[0], s.theme) });
  const before = snapshot(s).pages[0].blocks.map((b) => b.id);
  const victim = before[1];
  applyOp(s, { type: 'delete_block', pageIndex: 0, blockId: victim });
  assert.ok(!s.pages[0].blocks.some((b) => b.id === victim));
  undo(s);
  assert.deepEqual(s.pages[0].blocks.map((b) => b.id), before);
});

check('blockText：自定义 text 优先', () => {
  const b = { kind: 'text', role: 'title', text: '自定义' };
  assert.equal(blockText({ title: '页面标题' }, b), '自定义');
  assert.equal(blockText({ title: '页面标题' }, { kind: 'text', role: 'title' }), '页面标题');
});

check('表格：合法化并按列截断', () => {
  const [b] = validateBlocks([
    { kind: 'table', headers: ['氧化剂', '比冲'], rows: [['液氧', '1200–2000 s']], x: 1, y: 4, w: 10, h: 2 },
  ]);
  assert.equal(b.kind, 'table');
  assert.equal(b.cols, 2);
  assert.deepEqual(b.rows[0], ['液氧', '1200–2000 s']);
  assert.throws(() => validateBlocks([{ kind: 'table', headers: ['A'], rows: [], x: 1, y: 1, w: 2, h: 1 }]), /至少 2 列/);
});
process.exit(fail ? 1 : 0);
