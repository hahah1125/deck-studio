// 对话层的工具：模型用原生 function calling 直接改稿，不再要求在文字里塞 JSON。
import { applyOp, snapshot } from '../core/session.js';
import { revisePage } from './pipeline.js';

export const CHAT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'rewrite_page',
      description: '按指令重写某一页的正文（结论/要点/备注），会调用写作模型',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer', description: '页号，从 1 开始' },
          instruction: { type: 'string', description: '改写要求，例如「改成左右对比」「更具体，带数字」' },
        },
        required: ['page', 'instruction'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_field',
      description: '改某一页的单个字段（标题 / 结论 / 备注），不改要点',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer', description: '页号，从 1 开始' },
          field: { type: 'string', enum: ['title', 'lead', 'notes'] },
          value: { type: 'string' },
        },
        required: ['page', 'field', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_page',
      description: '在指定页后面插入一页',
      parameters: {
        type: 'object',
        properties: {
          after: { type: 'integer', description: '插在第几页后面，0 表示最前面' },
          title: { type: 'string' },
          layout: { type: 'string', enum: ['text-only', 'left-image', 'right-image', 'two-col', 'hero'] },
        },
        required: ['after', 'title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_page',
      description: '删除某一页（需要用户明确确认后才能执行）',
      parameters: {
        type: 'object',
        properties: { page: { type: 'integer', description: '页号，从 1 开始' } },
        required: ['page'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_theme',
      description: '换主题',
      parameters: {
        type: 'object',
        properties: { theme: { type: 'string', enum: ['biz', 'minimal', 'warm'] } },
        required: ['theme'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_image',
      description: '用户给了图片链接时，下载这张图并放到某一页（服务端抓取，只支持公网 http/https）',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'integer', description: '页号，从 1 开始' },
          url: { type: 'string' },
          caption: { type: 'string' },
        },
        required: ['page', 'url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_deck',
      description: '按一个新主题新建一份演示稿（用户明确要新做时才用）',
      parameters: {
        type: 'object',
        properties: { topic: { type: 'string' }, pages: { type: 'integer', description: '页数，默认 8' } },
        required: ['topic'],
      },
    },
  },
];

const clampPage = (n, total) => Math.min(Math.max(1, Number(n) || 1), Math.max(1, total));

/** 执行一次工具调用，返回给模型看的结果字符串 */
export async function runChatTool({ name, args, session, client, allowDelete = false, onCreateDeck }) {
  const total = session.pages.length;
  const page = clampPage(args.page, total);

  if (name === 'rewrite_page') {
    if (!args.instruction) throw new Error('缺少 instruction');
    await revisePage({ session, client, pageIndex: page - 1, instruction: args.instruction, topic: session.title });
    return `已重写第 ${page} 页`;
  }

  if (name === 'update_field') {
    if (!['title', 'lead', 'notes'].includes(args.field)) throw new Error(`不支持的字段 ${args.field}`);
    applyOp(session, { type: 'update_block', pageIndex: page - 1, block: args.field, value: String(args.value ?? '') }, { actor: 'agent' });
    return `已改第 ${page} 页的 ${args.field}`;
  }

  if (name === 'add_page') {
    const at = Math.min(Math.max(0, Number(args.after) || 0), total);
    applyOp(
      session,
      { type: 'insert_page', at, page: { title: args.title || '新的一页', layoutHint: args.layout || 'text-only' } },
      { actor: 'agent' }
    );
    return `已在第 ${at} 页后插入「${args.title || '新的一页'}」`;
  }

  if (name === 'delete_page') {
    if (!allowDelete) throw new Error('删除需要用户确认：请先问用户，得到「确认」后再执行');
    if (total <= 1) throw new Error('只剩一页，不能删');
    applyOp(session, { type: 'delete_page', pageIndex: page - 1 }, { actor: 'agent' });
    return `已删除第 ${page} 页`;
  }

  if (name === 'set_theme') {
    if (!['biz', 'minimal', 'warm'].includes(args.theme)) throw new Error(`不支持的主题 ${args.theme}`);
    applyOp(session, { type: 'set_theme', theme: args.theme }, { actor: 'agent' });
    return `主题已切到 ${args.theme}`;
  }

  if (name === 'fetch_image') {
    if (!args.url) throw new Error('缺少 url');
    const res = await fetch('/api/fetch-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: String(args.url) }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.message || `下载失败（HTTP ${res.status}）`);
    applyOp(session, {
      type: 'update_block',
      pageIndex: page - 1,
      block: 'media',
      value: [{ caption: args.caption || '网络图片', ratio: '16:9', src: j.dataUrl, source: String(args.url) }],
    }, { actor: 'agent' });
    return `已把网络图片放到第 ${page} 页（请确认版权）`;
  }

  if (name === 'create_deck') {
    if (!args.topic) throw new Error('缺少 topic');
    onCreateDeck?.(String(args.topic), Number(args.pages) || 8);
    return `已开始新建《${args.topic}》`;
  }

  throw new Error(`未知工具 ${name}`);
}

/** 系统提示：只说清规则，不要求 JSON */
export function buildToolSystemPrompt(deck, activeIndex) {
  const outline = deck.pages.map((p, i) => `${i + 1}. ${p.title}${i === activeIndex ? '（当前页）' : ''}`).join('\n');
  const page = deck.pages[activeIndex];
  return [
    '你是 Deck Studio 的对话层。你可以直接调用工具修改这份 PPT，然后用一两句中文回应用户。',
    '规则：',
    '- 页号从 1 开始；用户说「这页」指当前页。',
    '- 改内容用 rewrite_page；只改标题/结论/备注用 update_field；不要凭空编造用户没提供的新内容。',
    '- 删除页、整份重写这类破坏性操作，先用普通文字问用户是否确认，得到确认后再调用工具。',
    '- 只是提问（这页讲什么、有几页）就直接回答，不要调工具。',
    '- 用户给图片链接时用 fetch_image；没有链接就不要声称能搜索图片，提示用户点「图片」导入。',
    '- 一次只做必要的改动，不要顺手改别的页。',
    '',
    `当前稿：《${deck.title}》，共 ${deck.pages.length} 页，当前第 ${activeIndex + 1} 页。`,
    `大纲：\n${outline || '（空稿）'}`,
    page ? `当前页：${JSON.stringify({ title: page.title, lead: page.lead, bullets: page.bullets, notes: page.notes })}` : '当前是空稿。',
  ].join('\n');
}

/** 带工具调用的对话：模型调工具 → 结果回灌 → 直到它给出自然语言回复 */
export async function chatWithTools({ client, session, activeIndex, history = [], userText, onEvent, allowDelete = false, onCreateDeck }) {
  const deck = snapshot(session);
  const messages = [{ role: 'system', content: buildToolSystemPrompt(deck, activeIndex) }];
  for (const m of history.slice(-10)) {
    if (m.role === 'user' || m.role === 'assistant') messages.push({ role: m.role, content: m.text });
  }
  messages.push({ role: 'user', content: userText });

  let reply = '';
  for (let round = 0; round < 4; round += 1) {
    const res = await client.complete({ messages, tools: CHAT_TOOLS, maxTokens: 900 });
    const calls = res.toolCalls || [];

    if (!calls.length) {
      reply = (res.text || '').trim();
      break;
    }

    messages.push({
      role: 'assistant',
      content: res.text || '',
      tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })),
    });

    for (const call of calls) {
      let out;
      try {
        const args = JSON.parse(call.arguments || '{}');
        onEvent?.({ type: 'tool_start', name: call.name, args });
        out = await runChatTool({ name: call.name, args, session, client, allowDelete, onCreateDeck });
        onEvent?.({ type: 'tool_done', name: call.name, result: out });
      } catch (e) {
        out = `失败：${e.message}`;
        onEvent?.({ type: 'tool_error', name: call.name, message: e.message });
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: String(out) });
    }
  }

  return { reply: reply || '（做完了）' };
}
