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
      if (b.kind === 'table') {
        const cols = b.cols || Math.max(b.headers.length, ...b.rows.map((x) => x.length), 0) || 2;
        const totalRows = b.rows.length + (b.headers.length ? 1 : 0);
        const rowH = r.height / Math.max(1, totalRows);
        const colW = r.width / cols;
        const fs = Math.max(8, Math.min(13, Math.floor(rowH * 0.45)));
        const chars = Math.max(4, Math.floor((colW - 10) / (fs * 0.62)));
        const cellText = (t) => {
          const arr = [...String(t || '')];
          return esc(arr.length > chars ? arr.slice(0, chars - 1).join('') + '…' : arr.join(''));
        };
        let s = '';
        const row = (cells, idx, head) => {
          const y = r.top + idx * rowH;
          if (head) s += `<rect x="${r.left}" y="${y}" width="${r.width}" height="${rowH}" fill="${theme.accent}" fill-opacity="0.15"/>`;
          s += `<line x1="${r.left}" y1="${y + rowH}" x2="${r.left + r.width}" y2="${y + rowH}" stroke="${theme.line}" stroke-opacity="0.45" stroke-width="1"/>`;
          for (let i = 0; i < cols; i += 1) {
            const x = r.left + i * colW;
            if (i > 0) s += `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + rowH}" stroke="${theme.line}" stroke-opacity="0.35" stroke-width="1"/>`;
            s += `<text x="${x + 5}" y="${y + rowH / 2 + fs * 0.36}" font-family="'Microsoft YaHei', sans-serif" font-size="${fs}" ${head ? 'font-weight="600"' : ''} fill="${head ? theme.fg : theme.muted}">${cellText(cells[i])}</text>`;
          }
        };
        let idx = 0;
        if (b.headers.length) {
          row(b.headers, idx, true);
          idx += 1;
        }
        for (const cells of b.rows) {
          row(cells, idx, false);
          idx += 1;
        }
        return `<g>${s}<rect x="${r.left}" y="${r.top}" width="${r.width}" height="${r.height}" fill="none" stroke="${theme.line}" stroke-opacity="0.5" rx="6"/></g>`;
      }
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
        return '';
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
