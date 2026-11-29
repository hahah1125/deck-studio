// 工具调用版对话：模型调工具改稿，回话是自然语言（不再要求 JSON）。
import assert from 'node:assert/strict';
import { createSession, applyOp, snapshot } from '../bundle/core/session.js';
import { CHAT_TOOLS, runChatTool, chatWithTools } from '../bundle/app/chat-tools.js';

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

const deckOf = (n = 3) => {
  const s = createSession({ title: '测试稿' });
  applyOp(s, {
    type: 'set_outline',
    pages: Array.from({ length: n }, (_, i) => ({ title: `第${i + 1}页`, lead: '', layoutHint: 'text-only' })),
  });
  return s;
};

await check('工具表是合法的 OpenAI function 定义', () => {
  assert.ok(Array.isArray(CHAT_TOOLS) && CHAT_TOOLS.length >= 5);
  for (const t of CHAT_TOOLS) {
    assert.equal(t.type, 'function');
    assert.ok(t.function.name);
    assert.equal(t.function.parameters.type, 'object');
  }
});

await check('update_field 改标题', async () => {
  const s = deckOf();
  const r = await runChatTool({ name: 'update_field', args: { page: 2, field: 'title', value: '工具改的' }, session: s });
  assert.match(r, /已改第 2 页/);
  assert.equal(snapshot(s).pages[1].title, '工具改的');
});

await check('add_page 插页', async () => {
  const s = deckOf(2);
  await runChatTool({ name: 'add_page', args: { after: 1, title: '插入页' }, session: s });
  assert.equal(snapshot(s).pages.length, 3);
  assert.equal(snapshot(s).pages[1].title, '插入页');
});

await check('set_theme 换主题', async () => {
  const s = deckOf(2);
  await runChatTool({ name: 'set_theme', args: { theme: 'warm' }, session: s });
  assert.equal(snapshot(s).theme, 'warm');
});

await check('delete_page 未确认时拒绝', async () => {
  const s = deckOf(2);
  await assert.rejects(
    () => runChatTool({ name: 'delete_page', args: { page: 1 }, session: s, allowDelete: false }),
    /需要用户确认/
  );
  assert.equal(snapshot(s).pages.length, 2);

  await runChatTool({ name: 'delete_page', args: { page: 1 }, session: s, allowDelete: true });
  assert.equal(snapshot(s).pages.length, 1);
});

await check('create_deck 回调新主题', async () => {
  let topic = null;
  const s = deckOf(2);
  await runChatTool({ name: 'create_deck', args: { topic: '新主题' }, session: s, onCreateDeck: (t) => (topic = t) });
  assert.equal(topic, '新主题');
});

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

await check('chatWithTools：先调工具，再自然语言回复', async () => {
  const s = deckOf(3);
  const client = fakeClient([
    {
      text: '',
      toolCalls: [{ id: 'c1', name: 'update_field', arguments: JSON.stringify({ page: 3, field: 'lead', value: 'L' }) }],
    },
    { text: '好，第 3 页的结论改好了。', toolCalls: [] },
  ]);
  const events = [];
  const { reply } = await chatWithTools({
    client,
    session: s,
    activeIndex: 0,
    userText: '第 3 页结论改成 L',
    onEvent: (e) => events.push(e.type),
  });
  assert.equal(reply, '好，第 3 页的结论改好了。');
  assert.equal(snapshot(s).pages[2].lead, 'L');
  assert.deepEqual(events, ['tool_start', 'tool_done']);
});

await check('chatWithTools：纯文字回复（不报 JSON 错）', async () => {
  const s = deckOf(2);
  const client = fakeClient([{ text: '这份稿一共 2 页，第一页讲结构。', toolCalls: [] }]);
  const { reply } = await chatWithTools({ client, session: s, activeIndex: 0, userText: '这页讲什么' });
  assert.match(reply, /一共 2 页/);
});

await check('chatWithTools：工具失败会回灌错误，模型可继续解释', async () => {
  const s = deckOf(2);
  const client = fakeClient([
    { text: '', toolCalls: [{ id: 'c1', name: 'delete_page', arguments: '{"page":1}' }] },
    { text: '删除需要你确认一下。', toolCalls: [] },
  ]);
  const events = [];
  const { reply } = await chatWithTools({
    client,
    session: s,
    activeIndex: 0,
    userText: '删掉第 1 页',
    onEvent: (e) => events.push(e),
  });
  assert.match(reply, /确认/);
  assert.equal(snapshot(s).pages.length, 2);
  assert.ok(events.some((e) => e.type === 'tool_error' && /需要用户确认/.test(e.message)));
});

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
