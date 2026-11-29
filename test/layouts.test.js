// 版式几何的约束测试：块必须在画布内、标题不被压、两栏均分。
import assert from 'node:assert/strict';
import {
  LAYOUTS,
  SLIDE,
  deriveBlocks,
  estimateLines,
  estimateTextHeightIn,
  splitBullets,
} from '../bundle/core/layouts.js';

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
  layoutHint: 'text-only',
  title: '珠海航展 2026：从"看飞机"到"看体系"',
  lead: '规模创纪录，但真正的变化在"体系"',
  bullets: ['参展企业 1200+ 家，境外展商占 35%', '静态展示 12 万㎡，每天 3 场飞行表演', '首设"无人系统"独立展区'],
  media: [{ caption: '歼-35A 静态展示 · 横版', ratio: '16:9' }],
};

check('五种版式都能出块', () => {
  for (const l of LAYOUTS) {
    const r = deriveBlocks({ ...page, layoutHint: l }, 'biz');
    assert.ok(r.blocks.length >= 2, `${l} 块太少`);
  }
});

check('所有块都在画布内', () => {
  for (const l of LAYOUTS) {
    const r = deriveBlocks({ ...page, layoutHint: l }, 'biz');
    for (const b of r.blocks) {
      assert.ok(b.x >= 0 && b.y >= 0, `${l} 负坐标`);
      assert.ok(b.x + b.w <= SLIDE.widthIn + 0.001, `${l} 超出右边界 ${b.role} ${b.x + b.w}`);
      assert.ok(b.y + b.h <= SLIDE.heightIn + 0.001, `${l} 超出下边界 ${b.role} ${b.y + b.h}`);
    }
  }
});

check('封面标题与副标题不重叠', () => {
  const r = deriveBlocks({ ...page, layoutHint: 'hero' }, 'biz');
  const title = r.blocks.find((b) => b.role === 'title');
  const lead = r.blocks.find((b) => b.role === 'lead');
  assert.ok(title && lead);
  assert.ok(lead.y >= title.y + title.h - 0.2, `副标题压到标题: ${lead.y} < ${title.y + title.h}`);
});

check('正文块不与标题/结论重叠（text-only）', () => {
  const r = deriveBlocks({ ...page, layoutHint: 'text-only' }, 'biz');
  const title = r.blocks.find((b) => b.role === 'title');
  const lead = r.blocks.find((b) => b.role === 'lead');
  const body = r.blocks.find((b) => b.role === 'bullets');
  assert.ok(body.y >= lead.y + lead.h - 0.05, '正文压到结论');
  assert.ok(body.y > title.y + title.h, '正文压到标题');
});

check('两栏均分且各不超过 4 条', () => {
  const [l, r] = splitBullets(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  assert.ok(l.length <= 4 && r.length <= 4);
  assert.ok(Math.abs(l.length - r.length) <= 1);
});

check('两栏块水平不重叠', () => {
  const r = deriveBlocks({ ...page, layoutHint: 'two-col' }, 'biz');
  const cols = r.blocks.filter((b) => b.role === 'col-bullets');
  assert.equal(cols.length, 2);
  assert.ok(cols[0].x + cols[0].w <= cols[1].x + 0.001, '两栏重叠');
});

check('图文布局：有图时图不与文字重叠', () => {
  const withImg = { ...page, media: [{ src: 'data:image/png;base64,AAAA', caption: 'x', ratio: '16:9' }] };
  for (const l of ['left-image', 'right-image']) {
    const r = deriveBlocks({ ...withImg, layoutHint: l }, 'biz');
    const img = r.blocks.find((b) => b.kind === 'image');
    const body = r.blocks.find((b) => b.role === 'bullets');
    assert.ok(img && body, `${l} 缺图或正文`);
    const overlap = img.x < body.x + body.w && body.x < img.x + img.w;
    assert.ok(!overlap, `${l} 图与文重叠`);
  }
});


check('估算行数随长度增长', () => {
  const w = 600;
  const f = 24;
  assert.ok(estimateLines('短', w, f) <= estimateLines('长得多的一段文字内容在这里', w, f));
});

check('长文本高度估算随之变大', () => {
  const a = estimateTextHeightIn('一句话', 5, 20, 1.5);
  const b = estimateTextHeightIn('一句话'.repeat(8), 5, 20, 1.5);
  assert.ok(b > a);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
