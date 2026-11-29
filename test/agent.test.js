// 工作 agent 单测：工具执行 + 循环控制（假模型脚本化）。
import assert from 'node:assert/strict';
import { createSession, applyOp, snapshot } from '../bundle/core/session.js';
import { AGENT_TOOLS, buildAgentPrompt, normalizeStep, runAgentLoop } from '../bundle/app/agent.js';

let pass = 0;
let fail = 0;
const check = (name, fn) => {
  try {
    fn();
    pass += 1;
    console.log(`✓ ${name}`);
  } catch (e) {
    fail += 1;
    console.log(`✗ ${name}\n   ${e.message}`);
  }
};
const checkAsync = async (name, fn) => {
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
      return { text: typeof step === 'string' ? step : JSON.stringify(step) };
    },
  };
}

check('工具：write_page 写入并可读回', () => {
  const s = deckOf();
  AGENT_TOOLS.write_page.run({ session: s, args: { page: 1, lead: 'L', bullets: ['a', 'b'], notes: 'n' } });
  const p = snapshot(s).pages[0];
  assert.equal(p.lead, 'L');
  assert.deepEqual(p.bullets, ['a', 'b']);
  assert.equal(p.notes, 'n');
});

check('工具：update_field / add_page / set_theme', () => {
  const s = deckOf();
  AGENT_TOOLS.update_field.run({ session: s, args: { page: 2, field: 'title', value: '改过的标题' } });
  AGENT_TOOLS.add_page.run({ session: s, args: { after: 1, title: '插入页', layoutHint: 'two-col' } });
  AGENT_TOOLS.set_theme.run({ session: s, args: { theme: 'warm' } });
  const snap = snapshot(s);
  assert.equal(snap.pages[1].title, '插入页'); // 插入在 index 1
  assert.equal(snap.pages[2].title, '改过的标题'); // 原第 2 页后移
  assert.equal(snap.pages.length, 4);
  assert.equal(snap.theme, 'warm');
});

check('工具：只剩一页时 delete 会报错', () => {
  const s = deckOf(1);
  assert.throws(() => AGENT_TOOLS.delete_page.run({ session: s, args: { page: 1 } }), /只剩一页/);
});

check('工具：validate 返回问题列表', () => {
  const s = deckOf(2);
  const r = AGENT_TOOLS.validate.run({ session: s });
  assert.ok(Array.isArray(r.issues));
  assert.ok(r.issues.some((i) => i.code === 'empty_page'));
});

check('提示里带目标、页面与工具表', () => {
  const p = buildAgentPrompt({ goal: '给每页补备注', deck: { ...snapshot(deckOf(2)), active: 0 } });
  const sys = p.messages[0].content;
  assert.match(sys, /目标：给每页补备注/);
  assert.match(sys, /1\.第1页（空）/);
  assert.match(sys, /write_page/);
  assert.match(sys, /最多 8 步/);
});

check('normalizeStep 容忍坏 JSON / 缺字段', () => {
  assert.equal(normalizeStep('不是 json'), null);
  assert.deepEqual(normalizeStep('{"tool":"done"}'), { thought: '', tool: 'done', args: {} });
});

await checkAsync('循环：get_state → write_page → done', async () => {
  const s = deckOf(3);
  const client = fakeClient([
    { thought: '看状态', tool: 'get_state', args: {} },
    { thought: '写第一页', tool: 'write_page', args: { page: 1, lead: 'L', bullets: ['a'], notes: 'n' } },
    { thought: '完成', tool: 'done', args: { summary: '好了' } },
  ]);
  const events = [];
  const r = await runAgentLoop({ client, session: s, goal: '补第一页', onEvent: (e) => events.push(e.type) });
  assert.equal(r.summary, '好了');
  assert.equal(r.steps.length, 3);
  assert.equal(snapshot(s).pages[0].lead, 'L');
  assert.deepEqual(events, ['thought', 'tool', 'thought', 'tool', 'thought', 'done']);
});

await checkAsync('循环：坏 JSON 立刻停止', async () => {
  const s = deckOf(2);
  const r = await runAgentLoop({ client: fakeClient(['不是 JSON']), session: s, goal: 'x' });
  assert.match(r.steps[0].error, /JSON/);
  assert.equal(r.steps.length, 1);
  assert.equal(r.stopReason, 'bad_json');
  assert.match(r.summary, /不合法/);
});

await checkAsync('循环：未知工具停止且不改稿', async () => {
  const s = deckOf(2);
  const before = JSON.stringify(snapshot(s).pages);
  const r = await runAgentLoop({
    client: fakeClient([{ thought: 'x', tool: 'rm_rf', args: {} }]),
    session: s,
    goal: 'x',
  });
  assert.match(r.steps[0].error, /未知工具/);
  assert.equal(r.stopReason, 'unknown_tool');
  assert.match(r.summary, /不存在/);
  assert.equal(JSON.stringify(snapshot(s).pages), before);
});

await checkAsync('循环：工具报错给真实原因', async () => {
  const s = deckOf(2);
  const r = await runAgentLoop({
    client: fakeClient([{ thought: 'x', tool: 'write_page', args: { page: 99, lead: 'x' } }]),
    session: s,
    goal: 'x',
  });
  assert.equal(r.stopReason, 'tool_error');
  assert.match(r.summary, /页不存在/);
});

await checkAsync('循环：模型调用失败给真实原因', async () => {
  const s = deckOf(2);
  const client = {
    async complete() {
      throw new Error('boom');
    },
  };
  const r = await runAgentLoop({ client, session: s, goal: 'x' });
  assert.equal(r.stopReason, 'model_error');
  assert.match(r.summary, /boom/);
});

await checkAsync('循环：步数上限生效', async () => {
  const s = deckOf(2);
  const loopStep = { thought: '看状态', tool: 'get_state', args: {} };
  const r = await runAgentLoop({ client: fakeClient([loopStep]), session: s, goal: 'x', maxSteps: 3 });
  assert.equal(r.steps.length, 3);
  assert.match(r.summary, /步数上限/);
});

await checkAsync('文件工具：list_files / read_file / write_page_file', async () => {
  const s = deckOf(2);
  const files = AGENT_TOOLS.list_files.run({ session: s }).files;
  assert.ok(files.includes('deck.json'));
  assert.ok(files.includes('outline.md'));
  const pagePath = files.find((p) => p.startsWith('pages/'));
  assert.ok(pagePath, '应有 pages/ 文件');

  const read = AGENT_TOOLS.read_file.run({ session: s, args: { path: pagePath } });
  assert.equal(read.kind, 'json');
  assert.equal(read.content.title, '第1页');

  AGENT_TOOLS.write_page_file.run({
    session: s,
    args: { path: pagePath, content: { title: '文件写入', lead: 'L', bullets: ['x'], notes: 'n' } },
  });
  const p0 = snapshot(s).pages[0];
  assert.equal(p0.title, '文件写入');
  assert.deepEqual(p0.bullets, ['x']);
  assert.equal(p0.notes, 'n');

  assert.throws(() => AGENT_TOOLS.read_file.run({ session: s, args: { path: 'nope.md' } }), /不存在/);
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
