// 导出闭环：构建 pptx → 用我们自己的解析器读回来，断言页数/文本/备注。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import PptxGenJS from 'pptxgenjs';
import { createSession, applyOp, snapshot } from '../bundle/core/session.js';
import { buildPresentation, safeFileName } from '../bundle/app/export.js';
import { readPptxBuffer } from '../bundle/core/pptx.js';
import { deriveBlocks } from '../bundle/core/layouts.js';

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
const checkAsync = async (name, fn) => {
  try {
    await fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
};

function demoDeck() {
  const s = createSession({ title: '珠海航展 2026' });
  applyOp(s, {
    type: 'set_outline',
    pages: [
      { title: '珠海航展 2026', lead: '从看飞机到看体系', layoutHint: 'hero' },
      { title: '一页看懂', lead: '规模创纪录', layoutHint: 'text-only' },
      { title: '两种做法', lead: '结构先行', layoutHint: 'two-col' },
      { title: '亮点装备', lead: '有人/无人协同', layoutHint: 'left-image' },
      { title: '结尾', lead: '三件事', layoutHint: 'text-only' },
    ],
  });
  applyOp(s, {
    type: 'fill_page',
    pageIndex: 1,
    bullets: ['参展企业 1200+ 家', '静态展示 12 万㎡', '首设无人系统展区'],
    notes: '数字只讲三个',
  });
  applyOp(s, { type: 'fill_page', pageIndex: 2, bullets: ['上手快', '风格会漂', '先对齐再细化', '局部可重算'] });
  applyOp(s, {
    type: 'fill_page',
    pageIndex: 3,
    bullets: ['歼-35A 静态展示', '攻击-11 编队飞行'],
    media: [{ caption: '歼-35A 横版', ratio: '16:9' }],
  });
  applyOp(s, { type: 'fill_page', pageIndex: 4, bullets: ['值得关注的三件事'], notes: '收尾留提问时间' });
  return snapshot(s);
}

check('文件名清洗非法字符', () => {
  assert.equal(safeFileName('a/b:c*d?e"f<g>h|i'), 'a b c d e f g h i.pptx');
  assert.equal(safeFileName(''), 'deck.pptx');
});

await checkAsync('导出后用自家解析器能读回同样的页数与文本', async () => {
  const deck = demoDeck();
  const { pptx, filename } = await buildPresentation(deck, PptxGenJS);
  const buf = await pptx.write({ outputType: 'nodebuffer' });
  assert.ok(buf.length > 10_000, `文件太小: ${buf.length}`);
  fs.mkdirSync('.tmp', { recursive: true });
  fs.writeFileSync('.tmp/export-test.pptx', buf);

  const parsed = await readPptxBuffer(buf);
  assert.equal(parsed.count, deck.pages.length, '页数不一致');

  const texts = parsed.slides.map((s) => s.title + ' ' + s.paragraphs.map((p) => p.text).join(' '));
  assert.match(texts[0], /珠海航展 2026/);
  assert.match(texts[1], /一页看懂/);
  assert.match(texts[1], /参展企业 1200\+ 家/);
  assert.match(texts[2], /两种做法/);
  assert.match(texts[3], /亮点装备/);
  assert.ok(filename.endsWith('.pptx'));
});

await checkAsync('备注写进 notesSlide', async () => {
  const deck = demoDeck();
  const { pptx } = await buildPresentation(deck, PptxGenJS);
  const buf = await pptx.write({ outputType: 'nodebuffer' });
  const parsed = await readPptxBuffer(buf);
  assert.match(parsed.slides[1].notes || '', /数字只讲三个/, '第 2 页备注缺失');
  assert.match(parsed.slides[4].notes || '', /收尾留提问时间/, '第 5 页备注缺失');
});

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

await checkAsync('有图时导出真图片；没图时不导出空框', async () => {
  const withImg = demoDeck();
  withImg.pages[3].media[0].src = TINY_PNG;
  const a = await buildPresentation(withImg, PptxGenJS);
  const bufA = await a.pptx.write({ outputType: 'nodebuffer' });
  assert.ok(bufA.toString('latin1').includes('ppt/media/'), '没有把图片写进 pptx');

  const noImg = demoDeck();
  const b = await buildPresentation(noImg, PptxGenJS);
  const bufB = await b.pptx.write({ outputType: 'nodebuffer' });
  const parsed = await readPptxBuffer(bufB);
  assert.doesNotMatch(parsed.slides[3].paragraphs.map((p) => p.text).join(' '), /歼-35A 横版/);
});

await checkAsync('几何与 layouts.js 一致（坐标 + 字号）', async () => {
  const deck = demoDeck();
  const { pptx } = await buildPresentation(deck, PptxGenJS);
  const buf = await pptx.write({ outputType: 'nodebuffer' });

  const { readZip } = await import('../bundle/core/pptx.js');
  const zip = await readZip(buf);
  const xml = zip.get('ppt/slides/slide2.xml').toString('utf8');

  const geo = deriveBlocks(deck.pages[1], deck.theme);
  const title = geo.blocks.find((b) => b.role === 'title');
  const EMU = 914400;
  const expectX = Math.round(title.x * EMU);
  const expectY = Math.round(title.y * EMU);

  const offs = [...xml.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/>/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const match = offs.some(([x, y]) => Math.abs(x - expectX) <= 2 && Math.abs(y - expectY) <= 2);
  assert.ok(match, `没找到标题坐标 ${expectX},${expectY}；文件里有 ${JSON.stringify(offs.slice(0, 5))}`);

  const sz = [...xml.matchAll(/sz="(\d+)"/g)].map((m) => Number(m[1]));
  assert.ok(sz.includes(Math.round(title.sizePt * 100)), `字号应为 ${title.sizePt}pt，实际 ${sz.join(',')}`);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
