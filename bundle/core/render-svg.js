// 矢量渲染：页面 → SVG。纯字符串，浏览器和 Node 都能跑。
// 用途：给 agent/测试核对"文字落在哪、有没有溢出"，也是 Canvas 截图的参照物。
import { deriveBlocks, themeOf, roleText, blockRectPx, SLIDE } from './layouts.js';
import { blockText } from './blocks.js';
import { chartInnerSVG } from './chart.js';
import { getBlocks } from './blocks.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const isCjk = (ch) => /[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/.test(ch);
const charWidth = (ch, fontPx) => (isCjk(ch) ? fontPx : fontPx * 0.55);

// 避头尾：这些字符不与前一个字拆开（不另起一行）
const NO_START = new Set([...'，。、；：！？）」』】》”’%…·,.;:!?)]}\'"']);

/** 按像素宽度折行（CJK 每字可断，拉丁按字符近似） */
export function wrapText(text, maxWidth, fontPx) {
  const lines = [];
  let line = '';
  let width = 0;
  for (const ch of [...String(text ?? '')]) {
    if (ch === '\n') {
      lines.push(line);
      line = '';
      width = 0;
      continue;
    }
    const w = charWidth(ch, fontPx);
    if (line && width + w > maxWidth) {
      if (NO_START.has(ch)) {
        line += ch;
        width += w;
        continue;
      }
      lines.push(line);
      line = ch;
      width = w;
    } else {
      line += ch;
      width += w;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function textSvg(block, page, theme) {
  const r = blockRectPx(block);
  const items = block.items || (block.role === 'bullets' ? page.bullets || [] : []);
  const color = theme[block.color] || theme.fg;
  const lines = [];

  if (items.length) {
    const indent = block.bullet ? r.fontSize * 1.1 : 0;
    items.forEach((item) => {
      wrapText(item, r.width - indent, r.fontSize).forEach((ln, i) => {
        lines.push({ text: ln, x: i === 0 && block.bullet ? `${indent}` : `${indent}`, first: i === 0 });
      });
    });
  } else {
    const t = blockText(page, block);
    if (!t) return '';
    wrapText(t, r.width, r.fontSize).forEach((ln, i) => lines.push({ text: ln, x: 0, first: i === 0 }));
  }

  const lineH = r.fontSize * (block.lineHeight || 1.35);
  const tspans = lines
    .map((ln, i) => {
      const bullet = block.bullet && ln.first ? '• ' : '';
      const y = (i + 1) * lineH - lineH * 0.25;
      return `<tspan x="0" y="${y.toFixed(1)}">${esc(bullet + ln.text)}</tspan>`;
    })
    .join('');

  return `<g transform="translate(${r.left} ${r.top})">
    <text font-family="'Microsoft YaHei', 'PingFang SC', sans-serif" font-size="${r.fontSize}" font-weight="${block.weight}"
      fill="${color}" letter-spacing="${((block.letterSpacing || 0) * r.fontSize) / 100}">${tspans}</text>
  </g>`;
}

/** 页面 → SVG 字符串 */
export function renderPageSVG(page, themeName = 'biz') {
  const { bg } = deriveBlocks(page, themeName);
  const blocks = getBlocks(page, themeName);
  const theme = themeOf(themeName);
  const w = SLIDE.widthIn * SLIDE.pxPerIn;
  const h = SLIDE.heightIn * SLIDE.pxPerIn;

  let bgLayer = '';
  if (page.background && page.background.src) {
    const b = page.background;
    const par = b.fit === 'fill' ? 'none' : b.fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice';
    bgLayer = `<image href="${esc(b.src)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="${par}"/>`;
    if (b.dim > 0) bgLayer += `<rect x="0" y="0" width="${w}" height="${h}" fill="#000" opacity="${b.dim}"/>`;
  }

  const body = blocks
    .map((b) => {
      const r = blockRectPx(b);
      if (b.kind === 'chart') {
        return `<svg x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" viewBox="0 0 ${Math.round(r.width)} ${Math.round(r.height)}">
          ${chartInnerSVG(b, theme, r.width, r.height)}
        </svg>`;
      }
      if (b.kind === 'rule') {
        return `<rect x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" rx="3" fill="${theme[b.color] || theme.rule}"/>`;
      }
      if (b.kind === 'image') {
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const src = page.media && page.media[0] && page.media[0].src;
        const fit = (page.media && page.media[0] && page.media[0].fit) || 'cover';
        const par = fit === 'fill' ? 'none' : fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice';
        if (src) {
          return `<g clip-path="url(#clip${Math.round(r.left)}${Math.round(r.top)})">
            <defs><clipPath id="clip${Math.round(r.left)}${Math.round(r.top)}"><rect x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" rx="12"/></clipPath></defs>
            <image href="${esc(src)}" x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" preserveAspectRatio="${par}"/>
          </g>`;
        }
        return `<g>
          <rect x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" rx="12" fill="#808080" fill-opacity="0.10"
            stroke="#808080" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="6 6"/>
          <text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="middle"
            font-family="'Microsoft YaHei', sans-serif" font-size="14" fill="${theme.muted}">🖼 ${esc(b.caption || '图片占位')}</text>
        </g>`;
      }
      return textSvg(b, page, theme);
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="${bg}"/>
    ${bgLayer}
    ${body}
  </svg>`;
}
