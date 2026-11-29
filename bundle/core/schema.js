// 本体：数据约束。所有写入都必须过这里，模型不能绕过。
export const LAYOUTS = ['text-only', 'left-image', 'right-image', 'two-col', 'hero'];
export const THEMES = ['biz', 'minimal', 'warm'];
export const BLOCKS = ['title', 'lead', 'bullets', 'media', 'notes', 'layoutHint'];

export const LIMITS = {
  title: 24,
  lead: 120,
  bullet: 120,
  bullets: 8,
  bulletsTwoCol: 12,
  mediaCaption: 40,
  mediaSrc: 90000,
  notes: 200,
  pages: 60,
};

const isStr = (v) => typeof v === 'string';
const len = (s) => [...(s || '')].length;

export class DeckError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details || null;
  }
}

function need(cond, code, message, details) {
  if (!cond) throw new DeckError(code, message, details);
}

export function validateTitle(v) {
  need(isStr(v), 'invalid_arg', 'title 必须是字符串');
  need(len(v) <= LIMITS.title, 'too_long', `标题超过 ${LIMITS.title} 字`, { length: len(v) });
  return v.trim();
}

export function validateLead(v) {
  need(isStr(v), 'invalid_arg', 'lead 必须是字符串');
  need(len(v) <= LIMITS.lead, 'too_long', `结论超过 ${LIMITS.lead} 字`, { length: len(v) });
  return v.trim();
}

export function validateBullets(v, max = LIMITS.bullets) {
  need(Array.isArray(v), 'invalid_arg', 'bullets 必须是数组');
  need(v.length <= max, 'too_many', `要点最多 ${max} 条`, { count: v.length, max });
  return v.map((b, i) => {
    need(isStr(b), 'invalid_arg', `第 ${i + 1} 条要点必须是字符串`);
    need(len(b) <= LIMITS.bullet, 'too_long', `第 ${i + 1} 条要点超过 ${LIMITS.bullet} 字`, { index: i, length: len(b) });
    return b.trim();
  });
}

export function validateBackground(v) {
  if (v == null) return null;
  if (typeof v !== 'object') throw new DeckError('invalid_arg', 'background 不合法');
  const src = String(v.src || '');
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(src)) throw new DeckError('invalid_arg', '背景必须是 data:image base64');
  if (src.length > LIMITS.mediaSrc) throw new DeckError('too_long', '背景图太大，请压到 90KB 以内');
  const fit = ['cover', 'fill', 'contain'].includes(v.fit) ? v.fit : 'cover';
  const dim = Math.min(0.8, Math.max(0, Number(v.dim) || 0));
  return { src, fit, dim, ...(v.source ? { source: String(v.source).slice(0, 300) } : {}) };
}

export function validateMedia(v) {
  need(Array.isArray(v), 'invalid_arg', 'media 必须是数组');
  need(v.length <= 1, 'too_many', 'v1 每页最多一个图位');
  return v.map((m) => {
    need(m && typeof m === 'object', 'invalid_arg', 'media 项必须是对象');
    need(isStr(m.caption), 'invalid_arg', 'media.caption 必须是字符串');
    need(len(m.caption) <= LIMITS.mediaCaption, 'too_long', `图注超过 ${LIMITS.mediaCaption} 字`);
    const ratio = m.ratio || '16:9';
    need(['16:9', '4:3', '1:1'].includes(ratio), 'invalid_arg', `ratio 不支持: ${ratio}`);

    const src = isStr(m.src) ? m.src : '';
    if (src) {
      need(/^data:image\/(png|jpeg|webp);base64,/.test(src), 'invalid_arg', 'src 必须是 data:image/… 的 base64');
      need(src.length <= LIMITS.mediaSrc, 'too_long', `单张图片太大（约 ${Math.round(src.length / 1024)}KB），请压到 90KB 以内`);
    }
    const source = isStr(m.source) ? m.source.slice(0, 300) : '';
    const fit = ['cover', 'fill', 'contain'].includes(m.fit) ? m.fit : 'cover';
    return { caption: m.caption.trim(), ratio, fit, ...(src ? { src } : {}), ...(source ? { source } : {}) };
  });
}

export function validateNotes(v) {
  need(isStr(v), 'invalid_arg', 'notes 必须是字符串');
  need(len(v) <= LIMITS.notes, 'too_long', `备注超过 ${LIMITS.notes} 字`);
  return v.trim();
}

export function validateLayoutHint(v) {
  need(isStr(v), 'invalid_arg', 'layoutHint 必须是字符串');
  need(LAYOUTS.includes(v), 'invalid_arg', `layoutHint 不支持: ${v}`, { allowed: LAYOUTS });
  return v;
}

export function validateTheme(v) {
  need(isStr(v), 'invalid_arg', 'theme 必须是字符串');
  need(THEMES.includes(v), 'invalid_arg', `theme 不支持: ${v}`, { allowed: THEMES });
  return v;
}

export function emptyPage() {
  return { title: '', lead: '', bullets: [], media: [], notes: '', layoutHint: 'text-only', written: false };
}

// 注意：lead 属于"大纲"，不算正文完成；只有 fill_page / 写内容块才算 written。
export function isFilled(page) {
  return page.written === true;
}
