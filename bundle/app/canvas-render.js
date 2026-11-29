// Canvas 截图：在浏览器里把一页画成 PNG dataURL（给用户下载、给 agent 看）。
// 与 SVG / DOM / pptx 共用 layouts.js 的几何。
import { deriveBlocks, themeOf, roleText, blockRectPx, SLIDE } from '../core/layouts.js';
import { wrapText } from '../core/render-svg.js';

export function drawPageToCanvas(ctx, page, themeName = 'biz', width = 1280, height = 720) {
  const theme = themeOf(themeName);
  const sx = width / (SLIDE.widthIn * SLIDE.pxPerIn);
  const sy = height / (SLIDE.heightIn * SLIDE.pxPerIn);

  ctx.save();
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);

  for (const b of deriveBlocks(page, themeName).blocks) {
    const r = blockRectPx(b);

    if (b.kind === 'rule') {
      ctx.fillStyle = theme[b.color] || theme.rule;
      ctx.fillRect(r.left, r.top, r.width, r.height);
      continue;
    }

    if (b.kind === 'image') {
      const g = ctx.createLinearGradient(r.left, r.top, r.left + r.width, r.top + r.height);
      g.addColorStop(0, 'rgba(128,128,128,0.10)');
      g.addColorStop(1, 'rgba(128,128,128,0.06)');
      ctx.fillStyle = g;
      ctx.fillRect(r.left, r.top, r.width, r.height);
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = 'rgba(128,128,128,0.5)';
      ctx.lineWidth = 2;
      ctx.strokeRect(r.left, r.top, r.width, r.height);
      ctx.setLineDash([]);
      ctx.fillStyle = theme.muted;
      ctx.font = `14px 'Microsoft YaHei', sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`🖼 ${b.caption || '图片占位'}`, r.left + r.width / 2, r.top + r.height / 2);
      ctx.textAlign = 'left';
      continue;
    }

    const color = theme[b.color] || theme.fg;
    const items = b.items || (b.role === 'bullets' ? page.bullets || [] : []);
    const indent = b.bullet ? r.fontSize * 1.1 : 0;
    const lineH = r.fontSize * (b.lineHeight || 1.35);

    ctx.fillStyle = color;
    ctx.font = `${b.weight >= 600 ? '600 ' : ''}${r.fontSize}px 'Microsoft YaHei', 'PingFang SC', sans-serif`;
    ctx.textBaseline = 'top';

    let y = r.top;
    if (items.length) {
      for (const item of items) {
        wrapText(item, r.width - indent, r.fontSize).forEach((ln, i) => {
          if (i === 0 && b.bullet) ctx.fillText('•', r.left, y + lineH * 0.08);
          ctx.fillText(ln, r.left + indent, y);
          y += lineH;
        });
      }
    } else {
      const t = roleText(page, b.role);
      if (t) {
        for (const ln of wrapText(t, r.width, r.fontSize)) {
          ctx.fillText(ln, r.left, y);
          y += lineH;
        }
      }
    }
  }
  ctx.restore();
}

/** 生成 PNG dataURL（浏览器） */
export function pageToDataURL(page, themeName, { width = 1280, height = 720 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  drawPageToCanvas(ctx, page, themeName, width, height);
  return canvas.toDataURL('image/png');
}
