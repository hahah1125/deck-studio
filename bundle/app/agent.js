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
        '- 要挪动/缩放块用 move_block（先 get_page 看 block id/role）。',
        '- 插图表/图片/文本前先 get_page 看块位置；新块不能压字，放不下先压缩或移动正文，插完 review_page 复查。',
        '- 用户要「对比表/表格」必须用 add_table（headers+rows），不要用要点列表凑；缩写（如 TRCC）含义不确定时先问清，不要堆搜索结果。',
        '- 新建页（add_page）后必须在同一任务里写满内容（结论+要点+备注），不能留只有标题的空页。',
        '- 改完可以调 validate 自检，然后调 done 收尾。',
        '- 需要查资料用 web_search；需要图片用 search_images / fetch_image。',
        '',
        '完成标准（每页都必须满足，否则不要调 done）：',
        '- 结论 ≥20 字，是一句判断；',
        '- 要点 4~6 条（至少 3 条），每条 20~100 字，带具体事实/数字/对比；',
        '- 备注 ≥50 字，写怎么讲；',
        '- 一次 write_page 写满一整页（结论+4~6 条+备注），不要只写一条；',
        '- 调 done 前先 validate；有缺页/空页/太薄的页先补。',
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

/** 内容完成度：不满足就不要结束 */
function contentGaps(session, mode = 'full') {
  const gaps = [];
  snapshot(session).pages.forEach((p, i) => {
    const problems = [];
    if (mode === 'notes') {
      if ([...(p.notes || '')].length < 10) problems.push('备注太短');
    } else {
      if ([...(p.lead || '')].length < 12) problems.push('结论太短');
      const bs = Array.isArray(p.bullets) ? p.bullets : [];
      if (bs.length < 3) problems.push(`要点只有 ${bs.length} 条（至少 3，目标 4~6）`);
      else if (bs.join('').length < 60) problems.push('要点内容太单薄');
      if ([...(p.notes || '')].length < 10) problems.push('备注太短');
    }
    if (problems.length) gaps.push(`第 ${i + 1} 页：${problems.join('、')}`);
  });
  return gaps;
}

const MAX_CONTEXT_CHARS = 60_000;
const MAX_TOOL_RESULT_CHARS = 4_000;

function truncateResult(out) {
  const s = String(out ?? '');
  return s.length > MAX_TOOL_RESULT_CHARS
    ? `${s.slice(0, MAX_TOOL_RESULT_CHARS)}\n…（结果已截断，原长 ${s.length} 字）`
    : s;
}

/** 上下文压缩：保留 system + 首条目标 + 最近 24 条，旧的工具结果截短 */
function compactMessages(messages) {
  const size = messages.reduce((n, m) => n + String(m.content ?? '').length, 0);
  if (size <= MAX_CONTEXT_CHARS || messages.length <= 26) return messages;
  const head = messages.slice(0, 2);
  const rest = messages.slice(2);
  const kept = rest.slice(-24).map((m) =>
    m.role === 'tool' && String(m.content ?? '').length > 800
      ? { ...m, content: String(m.content).slice(0, 800) + '…' }
      : m
  );
  return [...head, { role: 'user', content: '（为控制上下文，更早的中间步骤已省略，只保留最近 24 条）' }, ...kept];
}

/** LLM 调用重试：网络/5xx 退避重试，参数/鉴权/模型错误直接抛 */
async function completeWithRetry(client, req, { retries = 2, onRetry } = {}) {
  let last;
  for (let i = 0; i <= retries; i += 1) {
    try {
      return await client.complete(req);
    } catch (e) {
      last = e;
      const msg = String((e && e.message) || e);
      const fatal = /HTTP 4\d\d|invalid|未授权|API key|模型不可用|平台模型/i.test(msg);
      if (i === retries || fatal) throw e;
      onRetry?.(e, i + 1);
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw last;
}

/** 空页：标题之外什么都没有（新建页最容易犯） */
function emptyPageGaps(session, startIds) {
  const gaps = [];
  snapshot(session).pages.forEach((p, i) => {
    const empty = !String(p.lead || '').trim() && !(Array.isArray(p.bullets) && p.bullets.length) && !String(p.notes || '').trim();
    if (empty && (!startIds || !startIds.has(p.id))) gaps.push(`第 ${i + 1} 页是空页：只有标题，没有结论/要点/备注`);
  });
  return gaps;
}

/** 工具结果给用户看的摘要（不要把 JSON 全倒进对话） */
function summarizeToolResult(name, out) {
  const s = String(out ?? '');
  try {
    const j = JSON.parse(s);
    if (name === 'get_page') return `第 ${j.page} 页：${(j.bullets || []).length} 条要点，${(j.blocks || []).length} 个块`;
    if (name === 'get_state') return `${(j.pages || []).length} 页，主题 ${j.theme || '-'}`;
    if (name === 'validate') return `自检：${(j.issues || []).length} 个问题`;
    if (name === 'search_images' || name === 'web_search') return `返回 ${Array.isArray(j) ? j.length : (j.items || j.results || []).length} 条结果`;
    if (name === 'list_files') return `${(j.files || j || []).length} 个文件`;
  } catch {
    /* 非 JSON */
  }
  return s.length > 120 ? `${s.slice(0, 120)}…` : s;
}

export async function runAgentLoop({ client, session, goal, maxSteps = 16, onEvent, enforceContent, takeSteering, signal }) {
  const deck = snapshot(session);
  const messages = buildAgentPrompt({ goal, deck, maxSteps });
  const steps = [];
  const startHistory = session.history.length;
  let summary = '';
  let stopReason = 'max_steps';
  let nudges = 0;
  // 只有"整份/每页 + 补全/内容/要点"这类任务才强制内容密度；补备注/换主题不拦
  const strict = enforceContent === undefined
    ? /整份|每页|全部/.test(goal) && /补全|完整|内容|要点|展开|充实/.test(goal)
    : Boolean(enforceContent);
  const startIds = new Set(deck.pages.map((p) => p.id));
  const gapsOf = (sess) => (strict ? contentGaps(sess) : emptyPageGaps(sess, startIds));

  for (let i = 0; i < maxSteps; i += 1) {
    if (signal?.aborted) {
      stopReason = 'aborted';
      summary = '已取消。';
      break;
    }
    let res;
    try {
      res = await completeWithRetry(
        client,
        { messages: compactMessages(messages), tools: TOOL_DEFS, maxTokens: 2000 },
        {
          retries: 2,
          onRetry: (e, n) => onEvent?.({ type: 'note', index: i, message: `模型调用失败，重试 ${n}/2：${e.message}` }),
        }
      );
    } catch (e) {
      stopReason = 'model_error';
      summary = `模型调用失败：${e.message}`;
      break;
    }

    const calls = res.toolCalls || [];
    if (!calls.length) {
      const gaps = gapsOf(session);
      if (gaps.length && nudges < 2 && i < maxSteps - 1) {
        nudges += 1;
        messages.push({
          role: 'user',
          content: `还没达到完成标准：\n${gaps.slice(0, 6).join('\n')}\n请继续用工具补全（每页 4~6 条要点、每条 20~100 字、备注 50 字以上），补完再结束。`,
        });
        onEvent?.({ type: 'note', index: i, message: `还有 ${gaps.length} 页没达标，继续补` });
        continue;
      }
      summary = gaps.length
        ? `还有 ${gaps.length} 页没达到完成标准，先停在这里：\n${gaps.slice(0, 5).join('\n')}`
        : String(res.text || '').trim() || '模型没有继续动手。';
      stopReason = gaps.length ? 'incomplete' : 'done';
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
        onEvent?.({ type: 'tool', index: i, tool: call.name, result: summarizeToolResult(call.name, out) });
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
      messages.push({ role: 'tool', tool_call_id: call.id, content: truncateResult(out) });
    }

    if (fatal) {
      return { steps, summary: `模型要用的工具不存在（${fatal}），已停止。`, stopReason: 'unknown_tool', issues: inspect(session) };
    }

    if (confirm) {
      const issues = inspect(session);
      return { steps, summary: `要删除第 ${confirm.page} 页，等你确认。`, stopReason: 'needs_confirm', pendingAction: confirm, issues };
    }

    // DSH 风格的 next-step 插话：用户在执行中补的话，下一步生效
    const steer = takeSteering ? takeSteering() : [];
    if (steer.length) {
      for (const s of steer) messages.push({ role: 'user', content: `用户补充（下一步处理）：${s}` });
      finished = false;
      onEvent?.({ type: 'note', index: i, message: `收到 ${steer.length} 条补充，下一步执行` });
    }

    if (finished) {
      const gaps = gapsOf(session);
      if (gaps.length && nudges < 2 && i < maxSteps - 1) {
        finished = false;
        nudges += 1;
        messages.push({
          role: 'user',
          content: `还不能 done：\n${gaps.slice(0, 6).join('\n')}\n继续补全，补完再 done。`,
        });
        onEvent?.({ type: 'note', index: i, message: `done 被拒：还有 ${gaps.length} 页没达标` });
      }
    }

    if (finished) {
      summary = steps.length ? steps[steps.length - 1].result : '完成';
      stopReason = 'done';
      break;
    }

    if (i === maxSteps - 1) {
      const gaps = gapsOf(session);
      stopReason = 'max_steps';
      summary = gaps.length
        ? `达到步数上限（${maxSteps} 步），还有 ${gaps.length} 页没达标：\n${gaps.slice(0, 5).join('\n')}`
        : `达到步数上限（${maxSteps} 步），先停在这里。`;
    }
  }

  return { steps, summary: summary || '没有执行任何步骤。', stopReason, issues: inspect(session) };
}
