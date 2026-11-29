// 版式几何：唯一来源。DOM 渲染、Canvas 截图、pptx 导出都从这里取坐标。
// 单位：英寸（16:9 幻灯片 13.333 × 7.5）。DOM 用 px = in × 96。
export const SLIDE = { widthIn: 13.333, heightIn: 7.5, pxPerIn: 96 };
export const LAYOUTS = ['text-only', 'left-image', 'right-image', 'two-col', 'hero'];

export const THEMES = {
  biz: { bg: '#0f1b33', fg: '#ffffff', muted: '#9db0d0', accent: '#ffb37a', rule: '#ffb37a' },
  minimal: { bg: '#ffffff', fg: '#14161a', muted: '#6b7280', accent: '#14161a', rule: '#14161a' },
  warm: { bg: '#fff7ee', fg: '#3a2a1e', muted: '#8a7361', accent: '#e2703a', rule: '#e2703a' },
};

const inToPx = (v) => v * SLIDE.pxPerIn;
const ptToPx = (pt) => (pt * SLIDE.pxPerIn) / 72;

export function themeOf(name) {
  return THEMES[name] || THEMES.biz;
}

/** 把要点拆成两栏（最多 8 条，尽量均分） */
export function splitBullets(bullets = []) {
  const list = bullets.slice(0, 6);
  const mid = Math.ceil(list.length / 2);
  return [list.slice(0, mid), list.slice(mid)];
}

/** 粗估行数：CJK 按 1em，ASCII 按 0.55em */
export function estimateLines(str = '', widthPx, fontPx) {
  const chars = [...String(str)];
  const cjk = chars.filter((c) => /[\u2E80-\u9FFF\uF900-\uFAFF]/.test(c)).length;
  const ascii = chars.length - cjk;
  const em = cjk * fontPx + ascii * fontPx * 0.55;
  return Math.max(1, Math.ceil(em / Math.max(1, widthPx)));
}

/** 一段文字的估算高度（英寸） */
export function estimateTextHeightIn(str, widthIn, sizePt, lineHeight = 1.35) {
  const widthPx = inToPx(widthIn);
  const fontPx = ptToPx(sizePt);
  const lines = estimateLines(str, widthPx, fontPx);
  return (lines * fontPx * lineHeight) / SLIDE.pxPerIn;
}

/** 一组要点的估算高度（英寸），含条目间距 */
export function estimateBulletsHeightIn(items, widthIn, sizePt, lineHeight = 1.5) {
  const fontPx = ptToPx(sizePt);
  const indentIn = (fontPx * 1.1) / SLIDE.pxPerIn;
  const gapIn = (fontPx * 0.5) / SLIDE.pxPerIn;
  return items.reduce((sum, it) => sum + estimateTextHeightIn(it, widthIn - indentIn, sizePt, lineHeight) + gapIn, 0);
}

/** 内容多时自动缩字号：保证文本高度不超过可用高度 */
function fitTextSize(str, widthIn, maxH, startSize, lineHeight = 1.2, minSize = 14) {
  let size = startSize;
  while (size > minSize && estimateTextHeightIn(str, widthIn, size, lineHeight) > maxH) size -= 1;
  return size;
}

export function fitBulletsSize(items, widthIn, maxH, startSize, lineHeight = 1.5, minSize = 11) {
  let size = startSize;
  while (size > minSize && estimateBulletsHeightIn(items, widthIn, size, lineHeight) > maxH) size -= 1;
  return size;
}

function text(role, box, opts) {
  return {
    kind: 'text',
    role,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    sizePt: opts.sizePt,
    weight: opts.weight || 400,
    color: opts.color || 'fg',
    lineHeight: opts.lineHeight || 1.35,
    align: opts.align || 'left',
    letterSpacing: opts.letterSpacing || 0,
    bullet: opts.bullet || false,
    items: opts.items || null,
    contentIn: opts.contentIn || null,
  };
}

/**
 * 页面 → 有几何的块列表。
 * 返回 { widthIn, heightIn, bg, fg, muted, accent, blocks[] }
 */
export function roleText(page, role) {
  if (role === 'title') return page.title || '';
  if (role === 'lead') return page.lead || '';
  if (role === 'kicker') return page.kicker || '';
  if (role === 'subtitle') return page.subtitle || '';
  if (role === 'meta') return page.meta || '';
  return '';
}

export function deriveBlocks(page, themeName = 'biz', opts = {}) {
  const t = themeOf(themeName);
  const rawLayout = LAYOUTS.includes(page.layoutHint) ? page.layoutHint : 'text-only';
  const hasMedia = Array.isArray(page.media) && page.media.some((m) => m && m.src);
  // 没有图：编辑器里留可点击图位（placeholder），看板/缩略图/导出回退成文字版式
  const layout = !hasMedia && (rawLayout === 'left-image' || rawLayout === 'right-image') && !opts.placeholder ? 'text-only' : rawLayout;
  const blocks = [];
  const padX = 0.9;
  const contentW = SLIDE.widthIn - padX * 2; // 11.533

  /* ---------- 封面：整组垂直居中 ---------- */
  if (layout === 'hero') {
    const titleW = contentW - 0.6;
    const titleSize = fitTextSize(page.title || '', titleW, 3.0, 44, 1.14, 26);
    const titleH = Math.min(3.0, estimateTextHeightIn(page.title || '', titleW, titleSize, 1.14));
    const leadSize = fitTextSize(page.lead || '', contentW - 1.2, 1.5, 18, 1.5, 12);
    const leadH = page.lead ? estimateTextHeightIn(page.lead, contentW - 1.2, leadSize, 1.5) : 0;
    const hasBullets = Array.isArray(page.bullets) && page.bullets.length > 0;
    const bulletSize = hasBullets ? fitBulletsSize(page.bullets, contentW - 1.2, 2.4, 15, 1.5, 11) : 0;
    const bulletH = hasBullets ? estimateBulletsHeightIn(page.bullets, contentW - 1.2, bulletSize, 1.5) : 0;
    const gap = 0.42;
    const total = titleH + (leadH ? gap + leadH : 0) + (hasBullets ? 0.24 + bulletH : 0);
    const top = Math.max(1.0, (SLIDE.heightIn - total) / 2 - 0.15);

    blocks.push({ kind: 'rule', x: padX, y: Math.max(0.8, top - 0.45), w: 0.82, h: 0.07, color: 'rule' });
    blocks.push(text('title', { x: padX, y: top, w: titleW, h: titleH + 0.12 }, { sizePt: titleSize, weight: 700, lineHeight: 1.14, contentIn: estimateTextHeightIn(page.title || '', titleW, titleSize, 1.14) }));
    let heroY = top + titleH;
    if (page.lead) {
      blocks.push(text('lead', { x: padX, y: heroY + gap, w: contentW - 1.2, h: leadH + 0.1 }, { sizePt: leadSize, color: 'muted', lineHeight: 1.5, contentIn: estimateTextHeightIn(page.lead || '', contentW - 1.2, leadSize, 1.5) }));
      heroY += gap + leadH;
    }
    if (hasBullets) {
      blocks.push(
        text('bullets', { x: padX, y: heroY + 0.24, w: contentW - 1.2, h: Math.max(bulletH, 0.6) }, { sizePt: bulletSize, lineHeight: 1.5, bullet: true, contentIn: bulletH })
      );
    }
    return { widthIn: SLIDE.widthIn, heightIn: SLIDE.heightIn, ...t, blocks };
  }

  /* ---------- 内容页：标题 + 结论 + 正文（正文垂直居中） ---------- */
  const titleH = 1.0;
  const titleSize = fitTextSize(page.title || '', contentW, titleH, 30, 1.2, 18);
  blocks.push(text('title', { x: padX, y: 0.62, w: contentW, h: titleH }, { sizePt: titleSize, weight: 700, lineHeight: 1.2 }));

  let y = 0.62 + titleH + 0.14;
  if (page.lead) {
    const leadSize = fitTextSize(page.lead, contentW, 0.8, 16, 1.45, 12);
    blocks.push(text('lead', { x: padX, y, w: contentW, h: 0.62 }, { sizePt: leadSize, weight: 600, lineHeight: 1.45 }));
    y += 0.62 + 0.16;
  }

  const bodyTop = y;
  const bodyBottom = SLIDE.heightIn - 0.62;
  const bodyH = bodyBottom - bodyTop;
  const centerY = (contentH) => bodyTop + Math.max(0, (bodyH - contentH) / 2);

  if (layout === 'text-only') {
    const lh = 1.7;
    const size = fitBulletsSize(page.bullets || [], contentW, bodyH - 0.05, 20, lh, 12);
    const estH = Math.min(bodyH, estimateBulletsHeightIn(page.bullets || [], contentW, size, lh));
    blocks.push(
      text('bullets', { x: padX, y: centerY(estH), w: contentW, h: Math.max(estH, 0.6) }, { sizePt: size, lineHeight: lh, bullet: true, contentIn: estimateBulletsHeightIn(page.bullets || [], contentW, size, lh) })
    );
    return { widthIn: SLIDE.widthIn, heightIn: SLIDE.heightIn, ...t, blocks };
  }

  if (layout === 'two-col') {
    const [left, right] = splitBullets(page.bullets);
    let size = 16;
    const lh = 1.58;
    const colW = (contentW - 0.6) / 2;
    while (size > 11 && Math.max(estimateBulletsHeightIn(left, colW, size, lh), estimateBulletsHeightIn(right, colW, size, lh)) > bodyH - 0.05) size -= 1;
    const hL = estimateBulletsHeightIn(left, colW, size, lh);
    const hR = estimateBulletsHeightIn(right, colW, size, lh);
    const top = centerY(Math.max(hL, hR));
    blocks.push(text('col-bullets', { x: padX, y: top, w: colW, h: Math.max(hL, 0.6) }, { sizePt: size, lineHeight: lh, bullet: true, items: left, contentIn: hL }));
    blocks.push(
      text('col-bullets', { x: padX + colW + 0.6, y: top, w: colW, h: Math.max(hR, 0.6) }, { sizePt: size, lineHeight: lh, bullet: true, items: right, contentIn: hR })
    );
    return { widthIn: SLIDE.widthIn, heightIn: SLIDE.heightIn, ...t, blocks };
  }

  /* ---------- 图文左右 ---------- */
  const imageW = 4.9;
  const gapX = 0.55;
  const textW = contentW - imageW - gapX;
  const imageX = layout === 'left-image' ? padX : padX + textW + gapX;
  const textX = layout === 'left-image' ? padX + imageW + gapX : padX;

  const size = fitBulletsSize(page.bullets || [], textW, bodyH - 0.05, 16.5, 1.58, 11);
  const lh = 1.58;
  const hB = estimateBulletsHeightIn(page.bullets || [], textW, size, lh);
  const imageH = (imageW * 9) / 16;
  const groupH = Math.max(hB, imageH);
  const top = centerY(groupH);

  blocks.push(text('bullets', { x: textX, y: top, w: textW, h: Math.max(hB, 0.6) }, { sizePt: size, lineHeight: lh, bullet: true, contentIn: hB }));
  blocks.push({
    kind: 'image',
    x: imageX,
    y: top + Math.max(0, (groupH - imageH) / 2),
    w: imageW,
    h: imageH,
    caption: (page.media && page.media[0] && page.media[0].caption) || '图片占位',
  });
  return { widthIn: SLIDE.widthIn, heightIn: SLIDE.heightIn, ...t, blocks };
}

/** 给 DOM / Canvas 用的像素几何 */
export function blockRectPx(block) {
  return {
    left: inToPx(block.x),
    top: inToPx(block.y),
    width: inToPx(block.w),
    height: inToPx(block.h),
    fontSize: ptToPx(block.sizePt || 16),
    lineHeight: block.lineHeight || 1.35,
  };
}

export const toPx = { inch: inToPx, pt: ptToPx };
