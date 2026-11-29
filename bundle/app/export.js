// 导出 .pptx：几何与 DOM 预览共用 layouts.js；落盘/下载交给平台适配层。
import { deriveBlocks, themeOf, roleText } from '../core/layouts.js';
import { blockText } from '../core/blocks.js';
import { getBlocks } from '../core/blocks.js';
import { getPlatform } from './platform.js';

const hex = (c) => String(c || '000000').replace('#', '').toUpperCase();

/** 按目标宽高比做 cover 裁切；Node 环境没有 DOM 时返回 null */
async function coverDataURL(src, aspect) {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('image load failed'));
    i.src = src;
  }).catch(() => null);
  if (!img || !img.naturalWidth) return null;
  const cw = 1024;
  const ch = Math.max(1, Math.round(cw / aspect));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const s = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  canvas.getContext('2d').drawImage(img, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
  return canvas.toDataURL('image/jpeg', 0.86);
}

export function safeFileName(title) {
  const cleaned = String(title || 'deck')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${cleaned || 'deck'}.pptx`;
}

/** 构建演示文稿对象（尚未落盘） */
export async function buildPresentation(deck, PptxGenJS) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 × 7.5
  pptx.author = 'Deck Studio';
  pptx.title = deck.title || 'Deck';

  const theme = themeOf(deck.theme);

  for (const page of deck.pages) {
    const slide = pptx.addSlide();
    slide.background = { color: hex(theme.bg) };

    if (page.background && page.background.src) {
      const bg = page.background;
      const W = 13.333;
      const H = 7.5;
      if (bg.fit === 'fill') {
        slide.addImage({ data: bg.src, x: 0, y: 0, w: W, h: H });
      } else if (bg.fit === 'contain') {
        slide.addImage({ data: bg.src, x: 0, y: 0, w: W, h: H, sizing: { type: 'contain', w: W, h: H } });
      } else {
        const cropped = (await coverDataURL(bg.src, W / H)) || bg.src;
        slide.addImage({ data: cropped, x: 0, y: 0, w: W, h: H });
      }
      if (bg.dim > 0) {
        slide.addShape(pptx.ShapeType.rect, {
          x: 0,
          y: 0,
          w: W,
          h: H,
          fill: { color: '000000', transparency: Math.round(bg.dim * 100) },
          line: { width: 0 },
        });
      }
    }

    const blocks = getBlocks(page, deck.theme);
    for (const b of blocks) {
      if (b.kind === 'table') {
        const cols = b.cols || Math.max(b.headers.length, ...b.rows.map((r) => r.length), 0) || 2;
        const rows = [];
        if (b.headers.length) {
          rows.push(
            b.headers.map((t) => ({
              text: String(t || ''),
              options: { bold: true, color: hex(theme.fg), fill: { color: hex(theme.accent), transparency: 80 } },
            }))
          );
        }
        for (const r of b.rows) {
          rows.push(
            Array.from({ length: cols }, (_, i) => ({ text: String(r[i] || ''), options: { color: hex(theme.muted) } }))
          );
        }
        const rowH = b.h / Math.max(1, rows.length);
        slide.addTable(rows, {
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          colW: Array.from({ length: cols }, () => b.w / cols),
          fontFace: 'Microsoft YaHei',
          fontSize: Math.max(8, Math.min(12, Math.floor(rowH * 72 * 0.45))),
          border: { type: 'solid', color: hex(theme.line), pt: 0.5 },
          autoPage: false,
          valign: 'middle',
        });
        continue;
      }

      if (b.kind === 'chart') {
        const chartType = b.chartType === 'line' ? pptx.ChartType.line : pptx.ChartType.bar;
        slide.addChart(
          chartType,
          [{ name: b.title || '数据', labels: b.labels, values: b.values }],
          {
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            showLegend: false,
            showValue: true,
            dataLabelColor: hex(theme.muted),
            dataLabelFontSize: 9,
            chartColors: [hex(theme[b.color] || theme.accent)],
            catAxisLabelColor: hex(theme.muted),
            valAxisLabelColor: hex(theme.muted),
            valGridLine: { color: hex(theme.line), style: 'dash', size: 0.5 },
            catGridLine: { style: 'none' },
            showTitle: Boolean(b.title),
            title: b.title || '',
            titleColor: hex(theme.muted),
            titleFontSize: 12,
          }
        );
        continue;
      }

      if (b.kind === 'rule') {
        slide.addShape(pptx.ShapeType.rect, {
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          fill: { color: hex(theme[b.color] || theme.rule) },
          line: { color: hex(theme[b.color] || theme.rule), width: 0 },
        });
        continue;
      }

      if (b.kind === 'image') {
        const src = page.media && page.media[0] && page.media[0].src;
        if (src) {
          const fit = (page.media && page.media[0] && page.media[0].fit) || 'cover';
          if (fit === 'fill') {
            // 拉伸铺满：直接按框尺寸放，PowerPoint 里就是拉伸
            slide.addImage({ data: src, x: b.x, y: b.y, w: b.w, h: b.h });
            continue;
          }
          if (fit === 'contain') {
            // 完整显示：等比放进框内，留边
            slide.addImage({ data: src, x: b.x, y: b.y, w: b.w, h: b.h, sizing: { type: 'contain', w: b.w, h: b.h } });
            continue;
          }
          // cover：先按框比例裁好再放，避免 PowerPoint 把图拉伸变形
          const cropped = (await coverDataURL(src, b.w / b.h)) || src;
          slide.addImage({
            data: cropped,
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            ...(cropped === src ? { sizing: { type: 'cover', w: b.w, h: b.h } } : {}),
          });
          continue;
        }
        // 没有图就不往 pptx 里放空框
        continue;
      }

      const items = b.items || (b.role === 'bullets' ? page.bullets || [] : []);
      const options = {
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        fontSize: b.sizePt,
        color: hex(theme[b.color] || theme.fg),
        bold: (b.weight || 400) >= 600,
        valign: 'top',
        align: b.align || 'left',
        margin: 0,
        lineSpacingMultiple: b.lineHeight || 1.35,
      };

      if (items.length) {
        const runs = items.map((t) => ({
          text: String(t),
          options: { bullet: b.bullet ? { code: '2022' } : false, breakLine: true },
        }));
        slide.addText(runs, options);
      } else {
        const t = blockText(page, b);
        if (t) slide.addText(String(t), options);
      }
    }

    if (page.notes) slide.addNotes(page.notes);
  }

  return { pptx, filename: safeFileName(deck.title) };
}

/** 导出并交给平台落盘（本地=下载，Anna=上传 R2 + 宿主下载） */
export async function downloadPresentation(deck, PptxGenJS, platform = getPlatform()) {
  const { pptx, filename } = await buildPresentation(deck, PptxGenJS);
  const blob = await pptx.write({ outputType: 'blob' });
  return platform.files.save(blob, filename);
}
