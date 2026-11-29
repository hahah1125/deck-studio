// 对话层：用户说话 → 模型回一句 + 给出对当前稿子的动作。
// 与生成管线的区别：这里改的是"当前这份"，不是新建。
import { parseJSON } from './prompts.js';

export const ACTION_TYPES = [
  'rewrite_page',
  'update_field',
  'add_page',
  'delete_page',
  'set_theme',
  'create_deck',
];

export function buildChatPrompt({ deck, activeIndex, history = [], userText }) {
  const page = deck.pages[activeIndex] || null;
  const outline = deck.pages.map((p, i) => `${i + 1}. ${p.title}${i === activeIndex ? '（当前页）' : ''}`).join('\n');

  const system = [
    '你是 Deck Studio 的对话层。用户在聊天里跟你说怎么改这份 PPT，你负责回话并给出结构化动作。',
    '只输出 JSON，不要解释：{"reply": string, "actions": [ ... ]}',
    'reply：一到两句中文。说清楚你要做什么 / 已经掌握什么 / 需要用户确认什么。不要复述整页内容。',
    'actions 可为空数组。可用动作：',
    '{"type":"rewrite_page","page":3,"instruction":"改成左右对比"}   按指令重写某一页正文',
    '{"type":"update_field","page":2,"field":"title|lead|notes","value":"…"}   改单个字段',
    '{"type":"add_page","after":2,"title":"…","layoutHint":"text-only|two-col|left-image|right-image|hero"}',
    '{"type":"delete_page","page":4}',
    '{"type":"set_theme","theme":"biz|minimal|warm"}',
    '{"type":"create_deck","topic":"…","pages":8}   仅当用户明确要新做一份（给的是全新主题）时',
    '',
    '规则：',
    '- 用户没说页码时，默认操作"当前页"；用户说"第 N 页"就用 N。',
    '- 不确定用户到底要改哪一页/改成什么，就只在 reply 里问一句，actions 留空。',
    '- 不要自己编造用户没提供的新内容；改写类动作交给窗口去调模型。',
    '- 用户只是提问（"这页讲什么""有几页"）时，直接用 reply 回答，不要给动作。',
    '',
    `当前稿子：《${deck.title}》，共 ${deck.pages.length} 页，当前在第 ${activeIndex + 1} 页。`,
    `大纲：\n${outline || '（空稿）'}`,
    page
      ? `当前页内容：${JSON.stringify({ title: page.title, lead: page.lead, bullets: page.bullets, notes: page.notes })}`
      : '当前是空稿。',
  ].join('\n');

  const messages = [{ role: 'system', content: system }];
  for (const m of history.slice(-10)) {
    if (m.role === 'user' || m.role === 'assistant') messages.push({ role: m.role, content: m.text });
  }
  messages.push({ role: 'user', content: userText });

  return { messages, maxTokens: 900 };
}

const INT = (v) => (Number.isInteger(v) ? v : null);

/** 宽松校验模型的输出：宁可少执行，也不要乱执行 */
export function normalizeChatReply(data) {
  const reply = typeof data?.reply === 'string' ? data.reply.trim() : '';
  const raw = Array.isArray(data?.actions) ? data.actions : [];
  const actions = [];

  for (const a of raw) {
    if (!a || typeof a !== 'object') continue;
    const type = String(a.type || '');
    if (!ACTION_TYPES.includes(type)) continue;

    if (type === 'rewrite_page') {
      const page = INT(a.page);
      if (page === null || page < 1) continue;
      actions.push({ type, page, instruction: String(a.instruction || '更精炼一些') });
    } else if (type === 'update_field') {
      const page = INT(a.page);
      const field = String(a.field || '');
      if (page === null || !['title', 'lead', 'notes'].includes(field)) continue;
      if (typeof a.value !== 'string') continue;
      actions.push({ type, page, field, value: a.value });
    } else if (type === 'add_page') {
      actions.push({
        type,
        after: INT(a.after) ?? 0,
        title: String(a.title || '新的一页'),
        layoutHint: String(a.layoutHint || 'text-only'),
      });
    } else if (type === 'delete_page') {
      const page = INT(a.page);
      if (page === null || page < 1) continue;
      actions.push({ type, page });
    } else if (type === 'set_theme') {
      if (!['biz', 'minimal', 'warm'].includes(a.theme)) continue;
      actions.push({ type, theme: a.theme });
    } else if (type === 'create_deck') {
      if (!a.topic) continue;
      actions.push({ type, topic: String(a.topic), pages: INT(a.pages) || 8 });
    }
  }

  return { reply, actions };
}

export async function chatOnce({ client, deck, activeIndex, history, userText }) {
  const prompt = buildChatPrompt({ deck, activeIndex, history, userText });
  const res = await client.complete({ messages: prompt.messages, maxTokens: prompt.maxTokens });
  try {
    return normalizeChatReply(parseJSON(res.text));
  } catch {
    // 模型没按 JSON 回：就把这段文字当成它的回复，不报错
    return { reply: String(res.text || '').trim() || '（模型没有回话）', actions: [] };
  }
}
