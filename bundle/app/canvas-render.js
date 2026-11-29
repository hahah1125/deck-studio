// Canvas 截图：在浏览器里把一页画成 PNG dataURL（给用户下载、给 agent 看）。
// 与 SVG / DOM / pptx 共用 layouts.js 的几何；有真实图片时按 cover 铺满图位。
import { deriveBlocks, themeOf, roleText, blockRectPx, SLIDE } from '../core/layouts.js';
import { blockText } from '../core/blocks.js';
import { drawChartCanvas } from '../core/chart.js';
import { getBlocks } from '../core/blocks.js';
import { wrapText } from '../core/render-svg.js';

function drawTableCanvas(ctx, b, theme, r) {
  const cols = b.cols || Math.max(b.headers.length, ...b.rows.map((x) => x.length), 0) || 2;
  const totalRows = b.rows.length + (b.headers.length ? 1 : 0);
  const rowH = r.height / Math.max(1, totalRows);
  const colW = r.width / cols;
  const fs = Math.max(8, Math.min(13, Math.floor(rowH * 0.45)));
  const chars = Math.max(4, Math.floor((colW - 10) / (fs * 0.62)));
  const cut = (t) => {
    const arr = [...String(t || '')];
    return arr.length > chars ? arr.slice(0, chars - 1).join('') + '…' : arr.join('');
  };
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.font = `${fs}px 'Microsoft YaHei', sans-serif`;
  let idx = 0;
  const row = (cells, head) => {
    const y = r.top + idx * rowH;
    if (head) {
      ctx.fillStyle = theme.accent;
      ctx.globalAlpha = 0.15;
      ctx.fillRect(r.left, y, r.width, rowH);
      ctx.globalAlpha = 1;
    }
    ctx.globalAlpha = 0.45;
    ctx.strokeStyle = theme.line;
    ctx.beginPath();
    ctx.moveTo(r.left, y + rowH);
    ctx.lineTo(r.left + r.width, y + rowH);
    ctx.stroke();
    ctx.globalAlpha = 1;
    for (let i = 0; i < cols; i += 1) {
      const x = r.left + i * colW;
      if (i > 0) {
        ctx.globalAlpha = 0.35;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + rowH);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = head ? theme.fg : theme.muted;
      ctx.fillText(cut(cells[i]), x + 5, y + rowH / 2);
    }
    idx += 1;
  };
  if (b.headers.length) row(b.headers, true);
  for (const cells of b.rows) row(cells, false);
  ctx.strokeStyle = theme.line;
  ctx.globalAlpha = 0.5;
  ctx.strokeRect(r.left, r.top, r.width, r.height);
  ctx.restore();
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
}

export function drawPageToCanvas(ctx, page, themeName = 'biz', width = 1280, height = 720, mediaImg = null, bgImg = null) {
  const theme = themeOf(themeName);
  const sx = width / (SLIDE.widthIn * SLIDE.pxPerIn);
  const sy = height / (SLIDE.heightIn * SLIDE.pxPerIn);

  ctx.save();
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, height);

  if (page.background && bgImg) {
    const b = page.background;
    if (b.fit === 'fill') {
      ctx.drawImage(bgImg, 0, 0, width, height);
    } else if (b.fit === 'contain') {
      const sc = Math.min(width / bgImg.width, height / bgImg.height);
      ctx.drawImage(bgImg, (width - bgImg.width * sc) / 2, (height - bgImg.height * sc) / 2, bgImg.width * sc, bgImg.height * sc);
    } else {
      const sc = Math.max(width / bgImg.width, height / bgImg.height);
      ctx.drawImage(bgImg, (width - bgImg.width * sc) / 2, (height - bgImg.height * sc) / 2, bgImg.width * sc, bgImg.height * sc);
    }
    if (b.dim > 0) {
      ctx.fillStyle = `rgba(0,0,0,${b.dim})`;
      ctx.fillRect(0, 0, width, height);
    }
  }

  ctx.scale(sx, sy);

  for (const b of getBlocks(page, themeName)) {
    const r = blockRectPx(b);

    if (b.kind === 'table') {
      drawTableCanvas(ctx, b, theme, r);
      continue;
    }

    if (b.kind === 'chart') {
      drawChartCanvas(ctx, b, theme, r);
      continue;
    }

    if (b.kind === 'rule') {
      ctx.fillStyle = theme[b.color] || theme.rule;
      ctx.fillRect(r.left, r.top, r.width, r.height);
      continue;
    }

    if (b.kind === 'image') {
      if (mediaImg) {
        const fit = (page.media && page.media[0] && page.media[0].fit) || 'cover';
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.left, r.top, r.width, r.height);
        ctx.clip();
        if (fit === 'fill') {
          // 拉伸铺满
          ctx.drawImage(mediaImg, r.left, r.top, r.width, r.height);
        } else if (fit === 'contain') {
          // 完整显示，留边
          const scale = Math.min(r.width / mediaImg.width, r.height / mediaImg.height);
          const dw = mediaImg.width * scale;
          const dh = mediaImg.height * scale;
          ctx.drawImage(mediaImg, r.left + (r.width - dw) / 2, r.top + (r.height - dh) / 2, dw, dh);
        } else {
          // cover：按比例铺满图位，居中裁切
          const scale = Math.max(r.width / mediaImg.width, r.height / mediaImg.height);
          const dw = mediaImg.width * scale;
          const dh = mediaImg.height * scale;
          ctx.drawImage(mediaImg, r.left + (r.width - dw) / 2, r.top + (r.height - dh) / 2, dw, dh);
        }
        ctx.restore();
      } else {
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
      }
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
      const t = blockText(page, b);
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

/** 生成 PNG dataURL（浏览器；有图片时异步加载） */
export async function pageToDataURL(page, themeName, { width = 1280, height = 720 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const src = page.media && page.media[0] && page.media[0].src;
  const img = src ? await loadImage(src) : null;
  const bgImg = page.background && page.background.src ? await loadImage(page.background.src) : null;
  drawPageToCanvas(ctx, page, themeName, width, height, img, bgImg);
  return canvas.toDataURL('image/png');
}

/** dataURL → 压缩到 ≤maxBytes 的 dataURL（浏览器） */
export async function compressDataUrl(dataUrl, opts = {}) {
  const blob = await (await fetch(dataUrl)).blob();
  const file = new File([blob], 'image.png', { type: blob.type || 'image/png' });
  return compressImage(file, opts);
}

export async function compressImage(file, { maxW = 1280, quality = 0.72, maxBytes = 88000 } = {}) {
  const bitmap = await createImageBitmap(file);
  const widths = [maxW, 1024, 860, 720, 600, 480, 380, 300];

  for (const w of widths) {
    const k = Math.min(1, w / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * k));
    canvas.height = Math.max(1, Math.round(bitmap.height * k));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    for (let q = quality; q >= 0.34; q -= 0.06) {
      const data = canvas.toDataURL('image/jpeg', Math.round(q * 100) / 100);
      if (data.length <= maxBytes) return data;
    }
  }

  // 兜底：最小尺寸 + 最低质量
  const k = Math.min(1, 300 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * k));
  canvas.height = Math.max(1, Math.round(bitmap.height * k));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.34);
}
