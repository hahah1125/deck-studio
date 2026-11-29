// 工作 agent：直接用原生工具调用（和对话层同一套工具与执行器），不再要求模型输出 JSON。
import { snapshot, inspect } from '../core/session.js';
import { TOOL_DEFS, executeTool, NeedsConfirm } from './tools.js';

export function buildAgentPrompt({ goal, deck, maxSteps = 12 }) {
  const outline = deck.pages.map((p, i) => `${i + 1}. ${p.title}（${p.layoutHint}，${p.written ? '已写' : '空'}）`).join('\n');
  return [
    {
      role: 'system',
      content: [
        '你是 Deck Studio 的工作 agent。你可以调用工具改这份 PPT，做完后用一两句中文总结。',
        '规则：',
        '- 一次只做一件事；能 write_page 就别调 rewrite_page（更省）。',
        '- 不要改与目标无关的页；不要凭空编造用户没给的内容。',
        '- 需要删页时直接调 delete_page，系统会让用户确认。',
        '- 改完可以调 validate 自检，然后调 done 收尾。',
        '- 需要查资料用 web_search；需要图片用 search_images / fetch_image。',
        `- 最多 ${maxSteps} 步。`,
      ].join('\n'),
    },
    {
      role: 'user',
      content: `目标：${goal}\n\n当前稿：《${deck.title}》，${deck.pages.length} 页，主题 ${deck.theme}。\n${outline}`,
    },
  ];
}

/** 从任务开始到现在的"用户手改过的页"（1-based） */
function collectUserEdited(session, startHistory) {
  const set = new Set();
  for (const h of session.history.slice(startHistory)) {
    if (h.actor === 'user' && h.diff && Number.isInteger(h.diff.pageIndex)) set.add(h.diff.pageIndex + 1);
  }
  return set;
}

export async function runAgentLoop({ client, session, goal, maxSteps = 12, onEvent }) {
  const deck = snapshot(session);
  const messages = buildAgentPrompt({ goal, deck, maxSteps });
  const steps = [];
  const startHistory = session.history.length;
  let summary = '';
  let stopReason = 'max_steps';

  for (let i = 0; i < maxSteps; i += 1) {
    let res;
    try {
      res = await client.complete({ messages, tools: TOOL_DEFS, maxTokens: 900 });
    } catch (e) {
      stopReason = 'model_error';
      summary = `模型调用失败：${e.message}`;
      break;
    }

    const calls = res.toolCalls || [];
    if (!calls.length) {
      summary = String(res.text || '').trim() || '模型没有继续动手。';
      stopReason = 'done';
      break;
    }

    messages.push({
      role: 'assistant',
      content: res.text || '',
      tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })),
    });

    let finished = false;
    let confirm = null;
    let fatal = '';

    for (const call of calls) {
      let out;
      try {
        const args = JSON.parse(call.arguments || '{}');
        onEvent?.({ type: 'thought', index: i, tool: call.name, thought: res.text || call.name });
        const userEdited = collectUserEdited(session, startHistory);
        out = await executeTool({
          name: call.name,
          args,
          session,
          client,
          allowDelete: false,
          userEditedPages: userEdited,
        });
        if (call.name === 'done') finished = true;
        steps.push({ thought: call.name, tool: call.name, result: out });
        onEvent?.({ type: 'tool', index: i, tool: call.name, result: out });
      } catch (e) {
        if (e instanceof NeedsConfirm) {
          confirm = e.action;
          out = '需要用户确认后执行';
        } else if (/^未知工具/.test(e.message)) {
          fatal = e.message;
          out = `失败：${e.message}`;
        } else {
          out = `失败：${e.message}`;
          onEvent?.({ type: 'error', index: i, tool: call.name, message: e.message });
          steps.push({ thought: call.name, tool: call.name, result: out });
        }
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: String(out) });
    }

    if (fatal) {
      return { steps, summary: `模型要用的工具不存在（${fatal}），已停止。`, stopReason: 'unknown_tool', issues: inspect(session) };
    }

    if (confirm) {
      const issues = inspect(session);
      return { steps, summary: `要删除第 ${confirm.page} 页，等你确认。`, stopReason: 'needs_confirm', pendingAction: confirm, issues };
    }

    if (finished) {
      summary = steps.length ? steps[steps.length - 1].result : '完成';
      stopReason = 'done';
      break;
    }

    if (i === maxSteps - 1) {
      stopReason = 'max_steps';
      summary = `达到步数上限（${maxSteps} 步），先停在这里。`;
    }
  }

  return { steps, summary: summary || '没有执行任何步骤。', stopReason, issues: inspect(session) };
}
