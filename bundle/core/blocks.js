// Block 模型：一页 = 一组块（文本/图片/分隔线），每块带绝对坐标（英寸）。
// 页面没有 blocks 时，仍然用 layouts.js 自动排版（向后兼容）。
import { deriveBlocks, fitBulletsSize } from './layouts.js';

const BLOCK_KINDS = ['text', 'image', 'rule', 'chart', 'table'];
const CHART_TYPES = ['bar', 'line'];
const MAX_POINTS = 12;

function normalizeChart(b) {
  const chartType = CHART_TYPES.includes(b.chartType) ? b.chartType : 'bar';
  const labels = Array.isArray(b.labels) ? b.labels.slice(0, MAX_POINTS).map((s) => [...String(s)].slice(0, 20).join('')) : [];
  const values = Array.isArray(b.values) ? b.values.slice(0, MAX_POINTS).map((v) => Number(v)).map((v) => (Number.isFinite(v) ? v : 0)) : [];
  if (labels.length < 2 || labels.length !== values.length) throw new Error('图表需要 2~12 组对齐的 labels 与 values');
  return {
    chartType,
    labels,
    values,
    title: String(b.title || '').slice(0, 40),
    color: b.color || 'accent',
  };
}

const MAX_BLOCKS = 30;
const MAX_TABLE_COLS = 6;
const MAX_TABLE_ROWS = 9;

/** 表格：headers + rows，最多 6 列 × 9 行，单元格截断防溢出 */
export function normalizeTable(b) {
  const headers = (Array.isArray(b.headers) ? b.headers : [])
    .slice(0, MAX_TABLE_COLS)
    .map((s) => [...String(s)].slice(0, 30).join(''));
  const rows = (Array.isArray(b.rows) ? b.rows : [])
    .slice(0, MAX_TABLE_ROWS)
    .map((r) => (Array.isArray(r) ? r : []).slice(0, MAX_TABLE_COLS).map((c) => [...String(c)].slice(0, 80).join('')));
  const cols = Math.max(headers.length, ...rows.map((r) => r.length), 0);
  if (!cols) throw new Error('表格不能为空');
  if (cols < 2) throw new Error('表格至少 2 列');
  return { headers, rows, cols, title: String(b.title || '').slice(0, 40) };
}

const num = (v) => Number.isFinite(Number(v));

export function blockId(seed = '') {
  return `b_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${seed}`;
}

function pickGeometry(b) {
  return {
    x: Number(b.x) || 0,
    y: Number(b.y) || 0,
    w: Math.max(0.5, Number(b.w) || 1),
    h: Math.max(0.3, Number(b.h) || 0.5),
  };
}

/** 把自动布局"冻结"成 block 列表（移动/缩放前调用一次） */
export function materialize(page, theme) {
  return deriveBlocks(page, theme).blocks.map((b) => ({
    id: blockId(),
    kind: b.kind,
    role: b.role,
    ...pickGeometry(b),
    ...(b.kind === 'text'
      ? {
          sizePt: b.sizePt,
          weight: b.weight,
          color: b.color,
          align: b.align,
          lineHeight: b.lineHeight,
          letterSpacing: b.letterSpacing,
          bullet: b.bullet,
          ...(b.items ? { items: [...b.items] } : {}),
        }
      : {}),
    ...(b.kind === 'image' ? { caption: b.caption } : {}),
    ...(b.kind === 'rule' ? { color: b.color } : {}),
  }));
}

/** 把正文压到 topY 以上：按剩余高度重新算字号，避免文字溢出到图表/表格上 */
function shrinkTextAbove(blocks, topY) {
  for (const b of blocks) {
    if (b.kind !== 'text' || b.role === 'title') continue;
    if (b.y + b.h <= topY - 0.1) continue;
    const nextH = Math.max(0.5, topY - 0.1 - b.y);
    const items = Array.isArray(b.items) ? b.items : null;
    if (items && items.length && b.sizePt) {
      b.sizePt = fitBulletsSize(items, b.w, nextH, b.sizePt, b.lineHeight || 1.5, 9);
    } else if (b.sizePt) {
      b.sizePt = Math.max(9, Math.floor(b.sizePt * Math.min(1, nextH / b.h)));
    }
    b.h = nextH;
  }
}

/** 往页面底部放图表：先把正文压到上方，图表占底部，避免压字 */
export function withChartBottom(page, theme, chart) {
  const blocks =
    Array.isArray(page.blocks) && page.blocks.length
      ? JSON.parse(JSON.stringify(page.blocks))
      : materialize(page, theme);
  const chartY = 4.95;
  const chartH = 2.0;
  shrinkTextAbove(blocks, chartY);
  blocks.push({
    id: 'chart_' + Math.random().toString(36).slice(2, 8),
    kind: 'chart',
    chartType: chart.chartType === 'line' ? 'line' : 'bar',
    title: String(chart.title || ''),
    labels: Array.isArray(chart.labels) ? chart.labels : [],
    values: Array.isArray(chart.values) ? chart.values.map(Number) : [],
    color: 'accent',
    x: 0.9,
    y: chartY,
    w: 11.533,
    h: chartH,
  });
  return blocks;
}

/** 往页面底部放表格：正文压到上方，表格占底部（对比表默认落位） */
export function withTableBottom(page, theme, table) {
  const blocks =
    Array.isArray(page.blocks) && page.blocks.length
      ? JSON.parse(JSON.stringify(page.blocks))
      : materialize(page, theme);
  const tableY = 4.9;
  const tableH = 2.1;
  shrinkTextAbove(blocks, tableY);
  const t = normalizeTable(table);
  blocks.push({
    id: 'tbl_' + Math.random().toString(36).slice(2, 8),
    kind: 'table',
    title: t.title,
    headers: t.headers,
    rows: t.rows,
    cols: t.cols,
    x: 0.9,
    y: tableY,
    w: 11.533,
    h: tableH,
  });
  return blocks;
}

/** 页面当前生效的 blocks：有就用，没有就现算 */
export function getBlocks(page, theme, opts = {}) {
  if (Array.isArray(page.blocks) && page.blocks.length) return page.blocks;
  return deriveBlocks(page, theme, opts).blocks.map((b, i) => ({ id: `auto_${i}`, ...b }));
}

/** 文本块的内容：自定义 text 优先，否则按 role 取页面字段 */
export function blockText(page, b) {
  if (b.kind !== 'text') return '';
  if (typeof b.text === 'string') return b.text;
  if (Array.isArray(b.items)) return b.items.join(' / ');
  if (b.role === 'title' || b.role === 'subtitle' || b.role === 'kicker') return page.title || '';
  if (b.role === 'lead') return page.lead || '';
  if (b.role === 'bullets') return (page.bullets || []).join(' / ');
  return '';
}

/** 校验并归一化（写操作前调用） */
export function validateBlocks(blocks) {
  if (!Array.isArray(blocks)) throw new Error('blocks 必须是数组');
  if (blocks.length > MAX_BLOCKS) throw new Error(`一页最多 ${MAX_BLOCKS} 个块`);
  return blocks.map((b, i) => {
    if (!b || typeof b !== 'object') throw new Error(`第 ${i + 1} 个块不合法`);
    if (!BLOCK_KINDS.includes(b.kind)) throw new Error(`不支持的块类型: ${b.kind}`);
    const g = pickGeometry(b);
    if (g.x < -1 || g.y < -1 || g.x > 14 || g.y > 8) throw new Error('块位置超出画布');
    if (g.w > 14 || g.h > 8) throw new Error('块尺寸超出画布');
    return {
      id: String(b.id || blockId()),
      kind: b.kind,
      role: b.role,
      ...g,
      ...(b.kind === 'text'
        ? {
            sizePt: num(b.sizePt) ? Number(b.sizePt) : 18,
            weight: num(b.weight) ? Number(b.weight) : 400,
            color: b.color || 'fg',
            align: b.align || 'left',
            lineHeight: num(b.lineHeight) ? Number(b.lineHeight) : 1.35,
            letterSpacing: num(b.letterSpacing) ? Number(b.letterSpacing) : 0,
            bullet: Boolean(b.bullet),
            ...(typeof b.text === 'string' ? { text: [...b.text].slice(0, 300).join('') } : {}),
            ...(Array.isArray(b.items) ? { items: b.items.map((s) => String(s)) } : {}),
          }
        : {}),
      ...(b.kind === 'image' ? { caption: String(b.caption || '图片占位') } : {}),
      ...(b.kind === 'rule' ? { color: b.color || 'rule' } : {}),
      ...(b.kind === 'chart' ? normalizeChart(b) : {}),
      ...(b.kind === 'table' ? normalizeTable(b) : {}),
    };
  });
}

/** 从自动布局的索引定位块（给"选中某个块"用） */
export function blockAt(page, theme, index) {
  return getBlocks(page, theme)[index] || null;
}
