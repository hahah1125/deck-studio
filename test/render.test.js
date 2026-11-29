// 渲染与自检：SVG 输出、折行、溢出检测。
import assert from 'node:assert/strict';
import { createSession, applyOp, inspect } from '../bundle/core/session.js';
import { renderPageSVG, wrapText } from '../bundle/core/render-svg.js';
import { validateMedia } from '../bundle/core/schema.js';
import { renderSlideHTML } from '../bundle/core/render-html.js';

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
  title: '一页看懂',
  lead: '规模创纪录，但变化在"体系"',
  bullets: ['参展企业 1200+ 家', '静态展示 12 万㎡', '首设无人系统展区'],
  media: [],
  notes: '',
};

check('SVG 尺寸与背景正确', () => {
  const svg = renderPageSVG(page, 'biz');
  assert.match(svg, /width="1279\.\d+"/);
  assert.match(svg, /height="720"/);
  assert.match(svg, /fill="#0f1b33"/);
});

check('SVG 含标题与要点文字', () => {
  const svg = renderPageSVG(page, 'biz');
  assert.match(svg, /一页看懂/);
  assert.match(svg, /参展企业 1200\+ 家/);
});

check('SVG 没有 NaN 坐标', () => {
  const svg = renderPageSVG(page, 'biz');
  assert.ok(!/NaN/.test(svg), '出现了 NaN');
});

check('有图时渲染成图片，不留空框', () => {
  const svg = renderPageSVG(
    {
      ...page,
      layoutHint: 'left-image',
      media: [{ src: 'data:image/png;base64,iVBORw0KGgo=', caption: '歼-35A 横版', ratio: '16:9' }],
    },
    'biz'
  );
  assert.match(svg, /<image/);
  assert.doesNotMatch(svg, /stroke-dasharray/);
});

check('没图时不画空图框', () => {
  const svg = renderPageSVG(
    { ...page, layoutHint: 'left-image', media: [{ caption: '歼-35A 横版', ratio: '16:9' }] },
    'biz'
  );
  assert.doesNotMatch(svg, /stroke-dasharray/);
});

check('wrapText 按宽度折行（中文）', () => {
  const lines = wrapText('这是一段很长很长的中文文字用来测试折行是否正确', 100, 20);
  assert.ok(lines.length > 1, `应折成多行，实际 ${lines.length}`);
  assert.ok(lines.every((l) => [...l].length * 20 <= 120), '每行宽度超限');
});

check('wrapText 尊重换行符', () => {
  const lines = wrapText('第一行\n第二行', 500, 20);
  assert.deepEqual(lines, ['第一行', '第二行']);
});

check('溢出检测：塞超长要点会报 overflow', () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A' }] });
  applyOp(s, { type: 'fill_page', pageIndex: 0, bullets: ['短', '短', '短'] });
  assert.ok(!inspect(s).some((i) => i.code === 'overflow'), '正常内容不该报溢出');

  // 绕过校验直接塞超长内容，验证检测器本身有效
  s.pages[0].bullets = Array.from({ length: 20 }, () => '很长的要点'.repeat(10));
  const issues = inspect(s);
  const ov = issues.find((i) => i.code === 'overflow');
  assert.ok(ov, `应报 overflow，实际 ${JSON.stringify(issues)}`);
  assert.equal(ov.pageIndex, 0);
});

const SRC = 'data:image/png;base64,iVBORw0KGgo=';

check('有 src 时渲染真实图片而不是占位框', () => {
  const svg = renderPageSVG({ ...page, layoutHint: 'left-image', media: [{ caption: '图', ratio: '16:9', src: SRC }] }, 'biz');
  assert.match(svg, /<image href="data:image\/png;base64/);
  assert.ok(!/图片占位/.test(svg), '不该再出现占位文案');
});

check('网络图片在 HTML 里带来源与版权提示', () => {
  const html = renderSlideHTML(
    { ...page, layoutHint: 'left-image', media: [{ caption: '图', ratio: '16:9', src: SRC, source: 'https://example.com/a.jpg' }] },
    'biz'
  );
  assert.match(html, /title="来源：https:\/\/example\.com\/a\.jpg（网络图片，请确认版权）"/);
});

check('validateMedia：接受合法 src、拒绝非 data 与超大图', () => {
  assert.deepEqual(validateMedia([{ caption: '图', src: SRC }])[0].src, SRC);
  assert.throws(() => validateMedia([{ caption: '图', src: 'https://x/y.png' }]), /data:image/);
  const huge = 'data:image/jpeg;base64,' + 'A'.repeat(90001);
  assert.throws(() => validateMedia([{ caption: '图', src: huge }]), /太大/);
});

console.log(`\n${pass}/${pass + fail} passed`);

check('表格渲染成 SVG 网格与文字', () => {
  const svg = renderPageSVG(
    {
      ...page,
      blocks: [
        { id: 't1', kind: 'table', headers: ['氧化剂', '比冲'], rows: [['液氧', '1200–2000 s'], ['吸气', '1000–1600 s']], cols: 2, x: 1, y: 4, w: 10, h: 2.4 },
      ],
    },
    'biz'
  );
  assert.match(svg, /氧化剂/);
  assert.match(svg, /1200–2000 s/);
});
process.exit(fail ? 1 : 0);
