// 导出 .pptx：几何与 DOM 预览共用 layouts.js；落盘/下载交给平台适配层。
import { deriveBlocks, themeOf, roleText } from '../core/layouts.js';
import { blockText } from '../core/blocks.js';
import { getBlocks } from '../core/blocks.js';
import { getPlatform } from './platform.js';

const hex = (c) => String(c || '000000').replace('#', '').toUpperCase();

export function safeFileName(title) {
  const cleaned = String(title || 'deck')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${cleaned || 'deck'}.pptx`;
}

/** 构建演示文稿对象（尚未落盘） */
export function buildPresentation(deck, PptxGenJS) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 × 7.5
  pptx.author = 'Deck Studio';
  pptx.title = deck.title || 'Deck';

  const theme = themeOf(deck.theme);

  for (const page of deck.pages) {
    const slide = pptx.addSlide();
    slide.background = { color: hex(theme.bg) };

    const blocks = getBlocks(page, deck.theme);
    for (const b of blocks) {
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
          slide.addImage({ data: src, x: b.x, y: b.y, w: b.w, h: b.h, sizing: { type: 'cover', w: b.w, h: b.h } });
          continue;
        }
        slide.addShape(pptx.ShapeType.rect, {
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          fill: { color: 'F2F2F2' },
          line: { color: 'BFBFBF', width: 1, dashType: 'dash' },
        });
        slide.addText(b.caption || '图片占位', {
          x: b.x,
          y: b.y + b.h / 2 - 0.22,
          w: b.w,
          h: 0.44,
          align: 'center',
          valign: 'middle',
          fontSize: 12,
          color: '808080',
          margin: 0,
        });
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
  const { pptx, filename } = buildPresentation(deck, PptxGenJS);
  const blob = await pptx.write({ outputType: 'blob' });
  return platform.files.save(blob, filename);
}
