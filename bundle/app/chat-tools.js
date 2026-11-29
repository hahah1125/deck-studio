// 对话层：原生工具调用；工具定义与执行器来自 tools.js（和 agent 共用一份）。
import { snapshot } from '../core/session.js';
import { TOOL_DEFS, executeTool } from './tools.js';

export const CHAT_TOOLS = TOOL_DEFS;

/** 兼容旧调用：执行一个工具 */
export async function runChatTool({ name, args = {}, session, client, allowDelete = false, onCreateDeck }) {
  return executeTool({ name, args, session, client, allowDelete, userEditedPages: new Set(), onCreateDeck });
}

export function buildToolSystemPrompt(deck, activeIndex) {
  const outline = deck.pages.map((p, i) => `${i + 1}. ${p.title}${i === activeIndex ? '（当前页）' : ''}`).join('\n');
  const page = deck.pages[activeIndex];
  return [
    '你是 Deck Studio 的对话层。你可以直接调用工具修改这份 PPT，然后用一两句中文回应用户。',
    '规则：',
    '- 页号从 1 开始；用户说「这页」指当前页。',
    '- 改内容用 write_page / rewrite_page；只改标题/结论/备注用 update_field。',
    '- 用户给图片链接时用 fetch_image；没有链接不要声称能搜索图片，提示用户点「图片」导入。',
    '- 需要查资料/找数据时用 web_search；需要图片时先 search_images 拿候选，再 fetch_image(url) 下载，最后 set_image(src) 放到页面。',
    '- 删除页先用文字问用户，得到确认后再调 delete_page。',
    '- 插图表/图片/文本前先 get_page 看块位置；新块不能压字，放不下先压缩或移动正文，插完复查。',
    '- 用户要「对比表/表格」必须用 add_table（headers+rows），不要用要点列表凑；缩写含义不确定时先问清。',
    '- 只是提问就直接回答，不要调工具。',
    '- 一次只做必要的改动，不要顺手改别的页。',
    '',
    `当前稿：《${deck.title}》，共 ${deck.pages.length} 页，当前第 ${activeIndex + 1} 页。`,
    `大纲：\n${outline || '（空稿）'}`,
    page ? `当前页：${JSON.stringify({ title: page.title, lead: page.lead, bullets: page.bullets, notes: page.notes })}` : '当前是空稿。',
  ].join('\n');
}

/** 带工具调用的对话：模型调工具 → 结果回灌 → 直到给出自然语言回复 */
export async function chatWithTools({ client, session, activeIndex, history = [], userText, onEvent, allowDelete = false, onCreateDeck }) {
  const deck = snapshot(session);
  const messages = [{ role: 'system', content: buildToolSystemPrompt(deck, activeIndex) }];
  for (const m of history.slice(-10)) {
    if (m.role === 'user' || m.role === 'assistant') messages.push({ role: m.role, content: m.text });
  }
  messages.push({ role: 'user', content: userText });

  let reply = '';
  for (let round = 0; round < 6; round += 1) {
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
        out = await executeTool({
          name: call.name,
          args,
          session,
          client,
          allowDelete,
          userEditedPages: new Set(),
          onCreateDeck,
        });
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
