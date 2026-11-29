// 提示构建：纯函数，方便单测。所有约束都写进提示，和 core 的校验保持一致。
export const PROMPT_LIMITS = {
  title: 18,
  lead: 60,
  bullet: 100,
  bullets: 8,
  bulletsTwoCol: 12,
  notes: 200,
};

const LAYOUTS = ['hero', 'text-only', 'left-image', 'right-image', 'two-col'];

export function buildOutlinePrompt({ topic, scene = 'report', audience = '通用职场', tone = '克制、具体', pages = 8 }) {
  const system = [
    '你是资深演示结构顾问。为给定主题设计中文 PPT 的**结构大纲**，只输出 JSON，不要解释。',
    '结构：{"title":string,"pages":[{"title":string,"lead":string,"layoutHint":string}]}',
    'layoutHint 只能是：hero（封面）、text-only（要点）、left-image（左图右文）、right-image（右图左文）、two-col（两栏对比）。',
    `约束：共 ${pages} 页；标题≤${PROMPT_LIMITS.title}字；lead 是一句话结论，≤${PROMPT_LIMITS.lead}字；`,
    '第一页必须是 hero，最后一页是 text-only；至少有一页 two-col。',
    '大纲阶段**不要写正文要点**，只给标题和一句话结论。',
  ].join('\n');

  const user = [`主题：${topic}`, `场景：${scene}`, `听众：${audience}`, `语气：${tone}`].join('\n');
  return { system, user, maxTokens: 900 };
}

export function buildPagePrompt({ page, topic, tone = '具体、信息密度高', index = 0, total = 1 }) {
  const isTwoCol = page.layoutHint === 'two-col';
  const maxBullets = isTwoCol ? PROMPT_LIMITS.bulletsTwoCol : PROMPT_LIMITS.bullets;

  const system = [
    '你在写一页 PPT 的正文。只输出 JSON，不要解释：',
    '{"lead":string,"bullets":string[],"notes":string}',
    `lead：一句有判断的话，20~${PROMPT_LIMITS.lead} 字，不要复述标题；`,
    `bullets：${isTwoCol ? '6~10' : '4~6'} 条，每条 20~${PROMPT_LIMITS.bullet} 字；`,
    '每条要点必须包含具体信息：数字、名称、对比、时间或例子；不要写"提升效率"这类空话。',
    `notes：演讲备注，50~${PROMPT_LIMITS.notes} 字，写"怎么讲/为什么重要"，不要重复页面文字。`,
    '内容宁可具体而多，也不要短而空；这一页写不下就说明该拆页，但不要只写三条短语。',
  ].join('\n');

  const user = [
    `主题：${topic}`,
    `第 ${index + 1} / ${total} 页`,
    `页标题：${page.title}`,
    page.lead ? `已有结论：${page.lead}` : '',
    `版式：${page.layoutHint}${isTwoCol ? '（两栏对比，可分左右两组）' : ''}`,
    `语气：${tone}`,
  ]
    .filter(Boolean)
    .join('\n');

  return { system, user, maxTokens: 500 };
}

/** 从模型输出里抠 JSON（容忍 ```json 包裹与前后杂字） */
export function parseJSON(text) {
  const cleaned = String(text || '')
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/m, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('输出里没有 JSON');
  return JSON.parse(cleaned.slice(start, end + 1));
}

const clip = (s, n) => {
  const chars = [...String(s ?? '').trim()];
  return chars.length <= n ? chars.join('') : chars.slice(0, n - 1).join('') + '…';
};

/** 大纲归一化：补默认值、过滤非法版式、截断超长 */
export function normalizeOutline(data, fallbackTitle = '未命名演示稿') {
  const pages = Array.isArray(data?.pages) ? data.pages : [];
  const out = pages.map((p, i) => ({
    title: clip(p?.title || `第 ${i + 1} 页`, PROMPT_LIMITS.title),
    lead: p?.lead ? clip(p.lead, PROMPT_LIMITS.lead) : '',
    layoutHint: LAYOUTS.includes(p?.layoutHint) ? p.layoutHint : 'text-only',
  }));
  if (!out.length) throw new Error('模型没有给出任何页面');
  return { title: clip(data?.title || fallbackTitle, 40), pages: out };
}

/** 单页正文归一化 */
export function normalizePage(data, layoutHint) {
  const max = layoutHint === 'two-col' ? PROMPT_LIMITS.bulletsTwoCol : PROMPT_LIMITS.bullets;
  const bullets = Array.isArray(data?.bullets) ? data.bullets : [];
  return {
    lead: data?.lead ? clip(data.lead, PROMPT_LIMITS.lead) : '',
    bullets: bullets.slice(0, max).map((b) => clip(b, PROMPT_LIMITS.bullet)),
    notes: data?.notes ? clip(data.notes, PROMPT_LIMITS.notes) : '',
  };
}

/** 改稿：主 agent 只发意图，窗口用这个提示去改写单页 */
export function buildRevisePrompt({ page, instruction, topic = '', tone = '克制、具体' }) {
  const isTwoCol = page.layoutHint === 'two-col';
  const max = isTwoCol ? PROMPT_LIMITS.bulletsTwoCol : PROMPT_LIMITS.bullets;
  const system = [
    '你在改写一页 PPT 的正文。只输出 JSON，不要解释：',
    '{"lead":string,"bullets":string[],"notes":string}',
    `约束：lead 是一句话判断（≤${PROMPT_LIMITS.lead}字）；bullets 最多 ${max} 条、每条≤${PROMPT_LIMITS.bullet}字；`,
    `notes 是演讲备注（≤${PROMPT_LIMITS.notes}字）。`,
    '保持与整份稿子一致的语气，只改这一页。',
  ].join('\n');

  const user = [
    `主题：${topic}`,
    `当前页：${JSON.stringify({ title: page.title, lead: page.lead, bullets: page.bullets, notes: page.notes })}`,
    `修改要求：${instruction || '更精炼一些'}`,
    `语气：${tone}`,
  ].join('\n');

  return { system, user, maxTokens: 600 };
}
