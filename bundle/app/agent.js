// 工作 agent：在应用内跑"计划 → 调工具 → 看结果"的循环。
// 工具直接作用于当前稿（applyOp），所以每一步都可撤销；模型只负责决定下一步做什么。
import { applyOp, snapshot, inspect } from '../core/session.js';
import { revisePage } from './pipeline.js';
import { parseJSON } from './prompts.js';

const short = (v, n = 160) => JSON.stringify(v).slice(0, n);

/** 工具表：名字 → { desc, args, run } */
export const AGENT_TOOLS = {
  get_state: {
    desc: '看当前稿：标题、页数与每页标题',
    args: '{}',
    run: ({ session }) => {
      const deck = snapshot(session);
      return {
        title: deck.title,
        pages: deck.pages.map((p, i) => ({ page: i + 1, title: p.title, layout: p.layoutHint, written: p.written })),
      };
    },
  },
  get_page: {
    desc: '读某一页的正文',
    args: '{"page":3}',
    run: ({ session, args }) => {
      const p = snapshot(session).pages[args.page - 1];
      if (!p) throw new Error(`页不存在: ${args.page}`);
      return { page: args.page, title: p.title, lead: p.lead, bullets: p.bullets, notes: p.notes, layout: p.layoutHint };
    },
  },
  set_outline: {
    desc: '重设整份结构（is destructive）',
    args: '{"pages":[{"title":"…","lead":"…","layoutHint":"text-only"}]}',
    run: ({ session, args }) => {
      applyOp(session, { type: 'set_outline', pages: args.pages || [] }, { actor: 'agent' });
      return { pages: snapshot(session).pages.length };
    },
  },
  write_page: {
    desc: '直接写入一页正文',
    args: '{"page":2,"lead":"…","bullets":["…"],"notes":"…"}',
    run: ({ session, args }) => {
      applyOp(
        session,
        {
          type: 'fill_page',
          pageIndex: args.page - 1,
          lead: args.lead,
          bullets: args.bullets || [],
          notes: args.notes || '',
        },
        { actor: 'agent' }
      );
      return { page: args.page, ok: true };
    },
  },
  rewrite_page: {
    desc: '按指令重写一页（会调模型生成内容）',
    args: '{"page":2,"instruction":"更具体，带数字"}',
    run: async ({ session, args, client }) => {
      await revisePage({
        session,
        client,
        pageIndex: args.page - 1,
        instruction: args.instruction || '更精炼',
        topic: session.title,
      });
      return { page: args.page, rewritten: true };
    },
  },
  update_field: {
    desc: '改单页的 title / lead / notes',
    args: '{"page":2,"field":"title","value":"…"}',
    run: ({ session, args }) => {
      applyOp(
        session,
        { type: 'update_block', pageIndex: args.page - 1, block: args.field, value: args.value },
        { actor: 'agent' }
      );
      return { page: args.page, field: args.field, ok: true };
    },
  },
  add_page: {
    desc: '在某页后插入一页',
    args: '{"after":2,"title":"…","layoutHint":"two-col"}',
    run: ({ session, args }) => {
      const at = Math.min(Math.max(0, args.after || 0), session.pages.length);
      applyOp(
        session,
        { type: 'insert_page', at, page: { title: args.title || '新的一页', layoutHint: args.layoutHint || 'text-only' } },
        { actor: 'agent' }
      );
      return { insertedAt: at + 1, total: session.pages.length };
    },
  },
  delete_page: {
    desc: '删除某一页（is destructive）',
    args: '{"page":4}',
    run: ({ session, args }) => {
      if (session.pages.length <= 1) throw new Error('只剩一页，不能删');
      applyOp(session, { type: 'delete_page', pageIndex: args.page - 1 }, { actor: 'agent' });
      return { deleted: args.page, total: session.pages.length };
    },
  },
  set_theme: {
    desc: '换主题：biz / minimal / warm',
    args: '{"theme":"warm"}',
    run: ({ session, args }) => {
      applyOp(session, { type: 'set_theme', theme: args.theme }, { actor: 'agent' });
      return { theme: args.theme };
    },
  },
  validate: {
    desc: '检查整份稿（缺内容、超长、版式溢出）',
    args: '{}',
    run: ({ session }) => {
      const issues = inspect(session);
      return { issues: issues.map((i) => ({ page: i.pageIndex + 1, level: i.level, code: i.code, message: i.message })) };
    },
  },
};

export function toolCatalog() {
  return Object.entries(AGENT_TOOLS)
    .map(([name, t]) => `${name}: ${t.desc}  参数 ${t.args}`)
    .join('\n');
}

export function buildAgentPrompt({ goal, deck, steps = [], maxSteps = 8 }) {
  const pages = deck.pages.map((p, i) => `${i + 1}.${p.title}${p.written ? '' : '（空）'}`).join('；');
  const system = [
    '你是 Deck Studio 的工作 agent，负责把用户的目标在"当前这份稿"上做完。',
    '每一步只输出一个 JSON，不要解释：',
    '{"thought":"这一步做什么","tool":"工具名","args":{…}}',
    '全部做完时输出：{"thought":"收尾","tool":"done","args":{"summary":"一句话总结做了什么"}}',
    '',
    `目标：${goal}`,
    `当前稿：《${deck.title}》，共 ${deck.pages.length} 页，当前第 ${deck.active + 1} 页。`,
    `页面：${pages || '（空）'}`,
    `可用工具：\n${toolCatalog()}`,
    `最多 ${maxSteps} 步；一次只做一件事；不要改与目标无关的页；能用 write_page 就别调 rewrite_page（更省）。`,
  ].join('\n');

  const messages = [{ role: 'system', content: system }];
  for (const s of steps) {
    if (s.thought) messages.push({ role: 'assistant', content: `第 ${s.index + 1} 步：${s.thought}（${s.tool}）` });
    if (s.result !== undefined) messages.push({ role: 'user', content: `工具返回：${short(s.result, 800)}` });
    if (s.error) messages.push({ role: 'user', content: `工具报错：${s.error}` });
  }
  messages.push({ role: 'user', content: '继续下一步。' });
  return { messages, maxTokens: 500 };
}

export function normalizeStep(text) {
  let data;
  try {
    data = parseJSON(text);
  } catch {
    return null;
  }
  const thought = typeof data?.thought === 'string' ? data.thought : '';
  const tool = String(data?.tool || '');
  const args = data?.args && typeof data.args === 'object' ? data.args : {};
  return { thought, tool, args };
}

export async function runAgentLoop({ client, session, goal, maxSteps = 8, onEvent }) {
  const steps = [];
  let summary = '';

  for (let i = 0; i < maxSteps; i += 1) {
    const deck = { ...snapshot(session), active: 0 };
    const prompt = buildAgentPrompt({ goal, deck, steps, maxSteps });
    let res;
    try {
      res = await client.complete({ messages: prompt.messages, maxTokens: prompt.maxTokens });
    } catch (e) {
      steps.push({ index: i, error: `模型调用失败：${e.message}` });
      break;
    }

    const step = normalizeStep(res.text);
    if (!step) {
      steps.push({ index: i, error: '模型没有给出合法 JSON' });
      onEvent?.({ type: 'error', message: '模型没有给出合法 JSON' });
      break;
    }
    onEvent?.({ type: 'thought', index: i, thought: step.thought, tool: step.tool });

    if (step.tool === 'done') {
      summary = step.args?.summary || '完成。';
      steps.push({ index: i, done: true, thought: step.thought, summary });
      onEvent?.({ type: 'done', summary });
      break;
    }

    const tool = AGENT_TOOLS[step.tool];
    if (!tool) {
      steps.push({ index: i, thought: step.thought, tool: step.tool, error: `未知工具 ${step.tool}` });
      onEvent?.({ type: 'error', message: `未知工具 ${step.tool}` });
      break;
    }

    try {
      const result = await tool.run({ session, args: step.args, client });
      steps.push({ index: i, thought: step.thought, tool: step.tool, args: step.args, result });
      onEvent?.({ type: 'tool', index: i, tool: step.tool, args: step.args, result });
    } catch (e) {
      steps.push({ index: i, thought: step.thought, tool: step.tool, error: e.message });
      onEvent?.({ type: 'error', message: `${step.tool} 失败：${e.message}` });
      break;
    }
  }

  return { steps, summary: summary || (steps.length ? '达到步数上限，先停在这里。' : '没有执行任何步骤。') };
}
