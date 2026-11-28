// 导出 .pptx：几何与 DOM 预览共用 layouts.js，避免"预览好看、导出变形"。
// PptxGenJS 由调用方注入（浏览器用 vendor 的全局，Node 测试用 npm 包）。
import { deriveBlocks, themeOf, roleText } from '../core/layouts.js';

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

    const geo = deriveBlocks(page, deck.theme);
    for (const b of geo.blocks) {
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
        const t = roleText(page, b.role);
        if (t) slide.addText(String(t), options);
      }
    }

    if (page.notes) slide.addNotes(page.notes);
  }

  return { pptx, filename: safeFileName(deck.title) };
}

/** 浏览器里直接触发下载 */
export async function downloadPresentation(deck, PptxGenJS) {
  const { pptx, filename } = buildPresentation(deck, PptxGenJS);
  const blob = await pptx.write({ outputType: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return filename;
}
