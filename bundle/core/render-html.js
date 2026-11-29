// 把页面渲染成 HTML（绝对定位，几何来自 layouts.js）。
// 看板卡片、幻灯片视图、预览页都用它，保证"看到的就是导出前的那一份"。
import { deriveBlocks, blockRectPx, SLIDE } from './layouts.js';
import { getBlocks } from './blocks.js';
import { chartInnerSVG } from './chart.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ESC[c]);

function roleText(page, role) {
  if (role === 'title') return page.title || '';
  if (role === 'lead') return page.lead || '';
  if (role === 'kicker') return page.kicker || '';
  if (role === 'subtitle') return page.subtitle || '';
  if (role === 'meta') return page.meta || '';
  return '';
}

/**
 * @param page 页面对象
 * @param theme 主题名
 * @param opts.scale 缩放（1 = 1280×720）
 * @param opts.interactive 是否给文本块加 data 属性（供就地编辑/上传）
 */
export function renderSlideHTML(page, theme = 'biz', opts = {}) {
  const { scale = 1, interactive = false } = opts;
  const { bg, fg, muted, accent } = deriveBlocks(page, theme);
  const blocks = getBlocks(page, theme, { placeholder: Boolean(interactive) });
  const color = (k) => (k === 'accent' ? accent : k === 'muted' ? muted : fg);
  const mediaSrc = page.media && page.media[0] && page.media[0].src;

  const inner = blocks
    .map((b) => {
      const r = blockRectPx(b);
      const box = `position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`;

      if (b.kind === 'table') {
        const cols = b.cols || Math.max(b.headers.length, ...b.rows.map((r) => r.length), 0) || 2;
        const fs = Math.max(8, Math.min(13, Math.round((r.height / (b.rows.length + 1)) * 0.45)));
        const border = '1px solid rgba(128,128,128,.35)';
        const cell = (t, i, head) =>
          `<div style="flex:1;min-width:0;padding:3px 6px;border-right:${i < cols - 1 ? border : 'none'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${head ? 'font-weight:600;' : ''}">${esc(t)}</div>`;
        return `<div class="blk-table" data-block-id="${b.id}" style="${box};display:flex;flex-direction:column;border:${border};border-radius:8px;overflow:hidden;font-size:${fs}px;line-height:1.25">
          ${b.headers.length ? `<div style="display:flex;background:${color('accent')}22;border-bottom:${border}">${Array.from({ length: cols }, (_, i) => cell(b.headers[i] || '', i, true)).join('')}</div>` : ''}
          ${b.rows
            .map(
              (row, ri) =>
                `<div style="display:flex;flex:1;${ri < b.rows.length - 1 ? `border-bottom:${border}` : ''}">${Array.from({ length: cols }, (_, i) => cell(row[i] || '', i, false)).join('')}</div>`
            )
            .join('')}
        </div>`;
      }

      if (b.kind === 'chart') {
        const themeMap = { accent, muted, fg, line: accent };
        return `<div class="blk-chart" data-block-id="${b.id}" style="${box}">
          <svg viewBox="0 0 ${Math.round(r.width)} ${Math.round(r.height)}" width="100%" height="100%" preserveAspectRatio="none">
            ${chartInnerSVG(b, themeMap, r.width, r.height)}
          </svg>
        </div>`;
      }

      if (b.kind === 'rule') {
        return `<div class="blk-rule" data-block-id="${b.id}" style="${box}background:${color(b.color)};border-radius:3px"></div>`;
      }

      if (b.kind === 'image') {
        const f = interactive ? ' data-field="media" title="点击换图"' : '';
        if (mediaSrc) {
          const src = (page.media && page.media[0] && page.media[0].source) || '';
          const fit = (page.media && page.media[0] && page.media[0].fit) || 'cover';
          const tip = src ? ` title="来源：${esc(src)}（网络图片，请确认版权）"` : '';
          return `<div class="blk-image has-src" data-block-id="${b.id}"${f} style="${box}border-radius:12px;overflow:hidden">
            <img src="${esc(mediaSrc)}" alt="${esc(b.caption)}"${tip} style="width:100%;height:100%;object-fit:${fit};display:block" />
          </div>`;
        }
        if (!interactive) return '';
        return `<div class="blk-image" data-block-id="${b.id}"${f} style="${box}background:rgba(128,128,128,.10);border:2px dashed rgba(128,128,128,.45);border-radius:12px;display:flex;align-items:center;justify-content:center;text-align:center;padding:14px;color:${muted};font-size:14px;line-height:1.5">🖼 ${esc(b.caption)}</div>`;
      }

      const items = b.items || (b.role === 'bullets' ? page.bullets || [] : []);
      const common = `font-size:${r.fontSize}px;line-height:${b.lineHeight};font-weight:${b.weight};color:${color(b.color)};letter-spacing:${(b.letterSpacing * r.fontSize) / 100}px;`;
      const field = interactive ? ` data-field="${b.role === 'col-bullets' ? 'bullets' : b.role}"` : '';

      if (items.length) {
        const lis = items
          .map(
            (it, i) =>
              `<li${interactive ? ` data-field="bullet" data-bi="${i}"` : ''} style="margin:0 0 ${Math.round(r.fontSize * 0.5)}px">${esc(it)}</li>`
          )
          .join('');
        return `<div class="blk-text" data-block-id="${b.id}" style="${box}${common}"><ul style="margin:0;padding-left:${b.bullet ? Math.round(r.fontSize * 1.1) : 0}px;list-style:${b.bullet ? 'disc' : 'none'}">${lis}</ul></div>`;
      }

      const custom = typeof b.text === 'string';
      const txt = custom ? b.text : roleText(page, b.role);
      if (!txt && !custom) return '';
      const editAttr = custom && interactive ? ' contenteditable="true" data-custom="1"' : '';
      return `<div class="blk-text" data-block-id="${b.id}"${custom ? '' : field}${editAttr} style="${box}${common}">${esc(txt)}</div>`;
    })
    .join('');

  const bgLayer = page.background
    ? `<div class="slide-bg" style="position:absolute;inset:0;z-index:0;background-image:url(${page.background.src});background-size:${page.background.fit === 'fill' ? '100% 100%' : page.background.fit === 'contain' ? 'contain' : 'cover'};background-position:center;background-repeat:no-repeat"></div>${
        page.background.dim > 0
          ? `<div class="slide-dim" style="position:absolute;inset:0;z-index:0;background:rgba(0,0,0,${page.background.dim})"></div>`
          : ''
      }`
    : '';

  return `<div class="slide" style="width:${SLIDE.widthIn * SLIDE.pxPerIn}px;height:${SLIDE.heightIn * SLIDE.pxPerIn}px;background:${bg};color:${fg};position:relative;overflow:hidden;transform:scale(${scale});transform-origin:top left">${bgLayer}${inner}</div>`;
}

/** 多页预览：一屏看全（用于截图验收） */
export function renderDeckHTML(pages, theme, { scale = 0.32, cols = 3 } = {}) {
  const w = SLIDE.widthIn * SLIDE.pxPerIn * scale;
  const h = SLIDE.heightIn * SLIDE.pxPerIn * scale;
  const cells = pages
    .map(
      (p, i) => `<div class="cell" style="width:${w}px;height:${h}px;overflow:hidden;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.25);position:relative">
        ${renderSlideHTML(p, theme, { scale })}
        <span class="no" style="position:absolute;left:6px;bottom:4px;font:11px/1 system-ui;color:#888">${i + 1}</span>
      </div>`
    )
    .join('');
  return `<div class="grid" style="display:grid;grid-template-columns:repeat(${cols},${w}px);gap:16px;padding:24px;background:#111318">${cells}</div>`;
}
