// 工作 agent（工具调用版）：循环控制、确认、用户手改保护、步数上限、失败处理。
import assert from 'node:assert/strict';
import { createSession, applyOp, snapshot } from '../bundle/core/session.js';
import { runAgentLoop, buildAgentPrompt } from '../bundle/app/agent.js';

let pass = 0;
let fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
};

function deckOf(n = 3) {
  const s = createSession({ title: '测试稿' });
  applyOp(s, {
    type: 'set_outline',
    pages: Array.from({ length: n }, (_, i) => ({ title: `第${i + 1}页`, lead: '', layoutHint: 'text-only' })),
  });
  return s;
}

function fakeClient(script) {
  let i = 0;
  return {
    calls: () => i,
    async complete() {
      const step = script[Math.min(i, script.length - 1)];
      i += 1;
      return step;
    },
  };
}

const tool = (name, args, id = `c${Math.random()}`) => ({ id, name, arguments: JSON.stringify(args) });

await check('prompt 写清目标与步数上限', () => {
  const s = deckOf(2);
  const msgs = buildAgentPrompt({ goal: '补备注', deck: snapshot(s), maxSteps: 12 });
  assert.match(msgs[0].content, /工作 agent/);
  assert.match(msgs[0].content, /12 步/);
  assert.match(msgs[1].content, /补备注/);
});

await check('一轮工具调用 + 最终总结', async () => {
  const s = deckOf(3);
  const client = fakeClient([
    { text: '先写第 1 页', toolCalls: [tool('write_page', { page: 1, lead: 'L1', bullets: ['a'] })] },
    { text: '好了', toolCalls: [] },
  ]);
  const out = await runAgentLoop({ client, session: s, goal: '补第 1 页' });
  assert.equal(out.stopReason, 'done');
  assert.equal(out.summary, '好了');
  assert.equal(snapshot(s).pages[0].lead, 'L1');
  assert.equal(out.steps.length, 1);
});

await check('一次返回多个工具调用都会执行', async () => {
  const s = deckOf(3);
  const client = fakeClient([
    { text: '', toolCalls: [tool('write_page', { page: 1, lead: 'A' }), tool('write_page', { page: 2, lead: 'B' })] },
    { text: '两页都写了', toolCalls: [] },
  ]);
  const out = await runAgentLoop({ client, session: s, goal: '写前两页' });
  assert.equal(out.stopReason, 'done');
  assert.equal(snapshot(s).pages[0].lead, 'A');
  assert.equal(snapshot(s).pages[1].lead, 'B');
});

await check('删页需要确认：停下并带 pendingAction', async () => {
  const s = deckOf(3);
  const client = fakeClient([{ text: '', toolCalls: [tool('delete_page', { page: 2 })] }]);
  const out = await runAgentLoop({ client, session: s, goal: '删掉第 2 页' });
  assert.equal(out.stopReason, 'needs_confirm');
  assert.deepEqual(out.pendingAction, { type: 'delete_page', page: 2 });
  assert.equal(snapshot(s).pages.length, 3);
});

await check('用户刚手改过的页：agent 跳过不覆盖', async () => {
  const s = deckOf(3);
  let first = true;
  const client = {
    async complete() {
      if (first) {
        first = false;
        // agent 动手期间，用户手改了第 2 页
        applyOp(s, { type: 'update_block', pageIndex: 1, block: 'lead', value: '用户手改' }, { actor: 'user' });
        return { text: '', toolCalls: [tool('write_page', { page: 2, lead: 'AI 要覆盖' })] };
      }
      return { text: '第 2 页你改过，我跳过了。', toolCalls: [] };
    },
  };
  const out = await runAgentLoop({ client, session: s, goal: '重写第 2 页' });
  assert.equal(snapshot(s).pages[1].lead, '用户手改', '不应覆盖手改');
  assert.ok(out.steps.some((x) => /跳过/.test(x.result)));
});

await check('步数上限：停下并说明', async () => {
  const s = deckOf(1);
  const client = fakeClient([{ text: '', toolCalls: [tool('get_state', {})] }]);
  const out = await runAgentLoop({ client, session: s, goal: '一直看', maxSteps: 2 });
  assert.equal(out.stopReason, 'max_steps');
  assert.match(out.summary, /上限/);
});

await check('模型调用失败：stopReason=model_error', async () => {
  const s = deckOf(1);
  const client = { async complete() { throw new Error('boom'); } };
  const out = await runAgentLoop({ client, session: s, goal: 'x' });
  assert.equal(out.stopReason, 'model_error');
  assert.match(out.summary, /boom/);
});

await check('done 工具收尾', async () => {
  const s = deckOf(2);
  const client = fakeClient([{ text: '', toolCalls: [tool('write_page', { page: 1, lead: 'X' }), tool('done', { summary: '完成啦' })] }]);
  const out = await runAgentLoop({ client, session: s, goal: '写一页' });
  assert.equal(out.stopReason, 'done');
  assert.equal(out.summary, '完成啦');
});

await check('失败的工具会回灌错误，循环继续', async () => {
  const s = deckOf(2);
  const client = fakeClient([
    { text: '', toolCalls: [tool('write_page', { page: 99, lead: 'x' })] },
    { text: '页号错了，我改正。', toolCalls: [] },
  ]);
  const out = await runAgentLoop({ client, session: s, goal: '写第 99 页' });
  assert.equal(out.stopReason, 'done');
  assert.equal(out.steps.length, 1);
  assert.match(out.steps[0].result, /失败/);
});

await check('完成度闸门：内容太薄时 done 被拒并继续补', async () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A', layoutHint: 'text-only' }] });
  const rich = {
    page: 1,
    lead: '这是一句足够长的结论，用来满足完成标准',
    bullets: ['第一条具体事实，长度足够二十个字以上', '第二条具体事实，长度足够二十个字以上', '第三条具体事实，长度足够二十个字以上', '第四条具体事实，长度足够二十个字以上'],
    notes: '这一段备注要写够五十个字，讲清楚先说什么再说什么，以及听众应该记住什么，不要重复页面文字。',
  };
  const client = fakeClient([
    { text: '', toolCalls: [tool('done', { summary: '好了' })] },
    { text: '', toolCalls: [tool('write_page', rich)] },
    { text: '', toolCalls: [tool('done', { summary: '这次真的补完了' })] },
  ]);
  const out = await runAgentLoop({ client, session: s, goal: '整份补全', enforceContent: true });
  assert.equal(out.stopReason, 'done');
  assert.equal(out.summary, '这次真的补完了');
  assert.equal(snapshot(s).pages[0].bullets.length, 4);
});
await check('模型调用失败会退避重试', async () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A' }] });
  let n = 0;
  const client = {
    async complete() {
      n += 1;
      if (n === 1) throw new Error('fetch failed');
      return { text: '', toolCalls: [] };
    },
  };
  const out = await runAgentLoop({ client, session: s, goal: '看一下', enforceContent: false });
  assert.equal(n, 2);
  assert.equal(out.stopReason, 'done');
});

await check('执行中插话会在下一步注入', async () => {
  const s = createSession({ title: 't' });
  applyOp(s, { type: 'set_outline', pages: [{ title: 'A' }] });
  const calls = [];
  let n = 0;
  const client = {
    async complete(req) {
      calls.push(req.messages);
      n += 1;
      if (n === 1) return { text: '', toolCalls: [tool('get_state', {})] };
      return { text: '', toolCalls: [] };
    },
  };
  await runAgentLoop({
    client,
    session: s,
    goal: '看一下',
    enforceContent: false,
    takeSteering: () => (n === 1 ? ['补充：标题再短一点'] : []),
  });
  assert.ok(
    calls[1].some((m) => String(m.content || '').includes('补充：标题再短一点')),
    '第二步应包含插话内容'
  );
});
process.exit(fail ? 1 : 0);
