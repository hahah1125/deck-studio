// 图表块：校验、HTML/SVG 渲染、pptx 导出。
import assert from 'node:assert/strict';
import { createSession, applyOp, snapshot } from '../bundle/core/session.js';
import { chartModel, chartInnerSVG } from '../bundle/core/chart.js';
import { renderSlideHTML } from '../bundle/core/render-html.js';
import { renderPageSVG } from '../bundle/core/render-svg.js';
import PptxGenJS from 'pptxgenjs';
import { buildPresentation } from '../bundle/app/export.js';
import { readZip } from '../bundle/core/pptx.js';

let pass = 0;
let fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
};

const deckWithChart = (chartType = 'bar') => {
  const s = createSession({ title: '图表测试' });
  applyOp(s, { type: 'set_outline', pages: [{ title: '趋势', lead: '结论', layoutHint: 'text-only' }] });
  applyOp(s, {
    type: 'add_block',
    pageIndex: 0,
    block: {
      kind: 'chart',
      chartType,
      title: '季度出货量',
      labels: ['Q1', 'Q2', 'Q3', 'Q4'],
      values: [12, 18, 25, 31],
      color: 'accent',
      x: 2,
      y: 2,
      w: 7.2,
      h: 4,
    },
  });
  return s;
};

await check('图表数据校验：标签/数值必须对齐', () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A', layoutHint: 'text-only' }] });
  assert.throws(
    () =>
      applyOp(s, {
        type: 'add_block',
        pageIndex: 0,
        block: { kind: 'chart', labels: ['A'], values: [1], x: 1, y: 1, w: 4, h: 3 },
      }),
    /2~12/
  );
});

await check('chartModel：柱状高度与最大值成正比', () => {
  const m = chartModel({ labels: ['a', 'b'], values: [10, 20], chartType: 'bar' }, 720, 400);
  assert.ok(m.bars[1].h > m.bars[0].h);
  assert.ok(m.bars[1].y < m.bars[0].y);
});

await check('HTML 渲染：柱状图有 rect，折线图有 polyline', () => {
  const barPage = snapshot(deckWithChart('bar')).pages[0];
  const linePage = snapshot(deckWithChart('line')).pages[0];
  assert.match(renderSlideHTML(barPage, 'biz'), /class="blk-chart"[\s\S]*<rect/);
  assert.match(renderSlideHTML(linePage, 'biz'), /<polyline/);
});

await check('SVG 渲染：嵌套 svg + 图表元素', () => {
  const page = snapshot(deckWithChart('line')).pages[0];
  const svg = renderPageSVG(page, 'biz');
  assert.match(svg, /<svg x="192"/);
  assert.match(svg, /<polyline/);
});

await check('chartInnerSVG：标题与标签都在', () => {
  const inner = chartInnerSVG({ labels: ['Q1', 'Q2'], values: [1, 2], title: 'T', chartType: 'bar' }, { accent: '#f90', muted: '#999', line: '#333' }, 600, 300);
  assert.match(inner, /T/);
  assert.match(inner, /Q1/);
});

await check('pptx 导出包含原生图表', async () => {
  const deck = snapshot(deckWithChart('bar'));
  const { pptx } = await buildPresentation(deck, PptxGenJS);
  const buf = await pptx.write({ outputType: 'nodebuffer' });
  const zip = await readZip(buf);
  const chartParts = [...zip.keys()].filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
  assert.ok(chartParts.length >= 1, '应有 chart XML');
  const xml = zip.get(chartParts[0]).toString('utf8');
  assert.match(xml, /barChart/);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
