// 假 OpenAI 上游：按提示类型返回大纲 / 单页正文，用于端到端测试（不花钱）。
// 用法：node test/mock-upstream.js   → http://127.0.0.1:9999/v1
//   MOCK_PAGES=6    大纲页数（默认 4）
//   MOCK_DELAY=0    每次响应延迟（ms）
//   MOCK_BAD_JSON=0 前 N 次返回坏 JSON（测重试）
import http from 'node:http';

const PAGES = Number(process.env.MOCK_PAGES || 4);
const DELAY = Number(process.env.MOCK_DELAY || 0);
let badJson = Number(process.env.MOCK_BAD_JSON || 0);

function outline() {
  const layouts = ['hero', 'text-only', 'two-col', 'left-image', 'text-only', 'right-image'];
  return {
    title: 'MOCK 珠海航展 2026',
    pages: Array.from({ length: PAGES }, (_, i) => ({
      title: `MOCK 第 ${i + 1} 页`,
      lead: `这是第 ${i + 1} 页的一句话结论`,
      layoutHint: i === 0 ? 'hero' : layouts[i % layouts.length] === 'hero' ? 'text-only' : layouts[i % layouts.length],
    })),
  };
}

function pageContent() {
  return {
    lead: 'MOCK 结论：一句话说清楚这一页',
    bullets: ['MOCK 要点一', 'MOCK 要点二', 'MOCK 要点三'],
    notes: 'MOCK 备注：先讲结论，再讲依据',
  };
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
    res.writeHead(404).end('{}');
    return;
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    let payload = {};
    try {
      payload = JSON.parse(body || '{}');
    } catch {
      /* ignore */
    }
    const system = payload.messages?.[0]?.content || '';
    const userText = [...(payload.messages || [])].reverse().find((m) => m.role === 'user')?.content || '';
    const lastMsg = (payload.messages || [])[payload.messages.length - 1] || {};
    const hasTools = Array.isArray(payload.tools) && payload.tools.length > 0;
    const isChat = system.includes('对话层');
    const isOutline = system.includes('结构大纲');
    let content;
    let toolCalls = [];

    if (badJson > 0) {
      badJson -= 1;
      content = '这不是 JSON';
    } else if (hasTools && system.includes('工作 agent')) {
      // 工作 agent：原生工具调用（一次两个写页，工具结果回来后再总结）
      if (lastMsg.role === 'tool') {
        content = '已给第 1、2 页补上内容。';
      } else {
        toolCalls = [
          {
            id: 'call_w1',
            name: 'write_page',
            arguments: JSON.stringify({ page: 1, lead: 'MOCK agent 结论', bullets: ['MOCK agent 要点一', 'MOCK agent 要点二'], notes: 'MOCK agent 备注' }),
          },
          {
            id: 'call_w2',
            name: 'write_page',
            arguments: JSON.stringify({ page: 2, lead: 'MOCK agent 结论2', bullets: ['MOCK 第二页'], notes: '' }),
          },
        ];
      }
    } else if (hasTools && isChat) {
      // 原生工具调用：先调工具，工具结果回来后再给自然语言回复
      if (lastMsg.role === 'tool') {
        content = '好，改好了。';
      } else {
        const pageMatch = /第\s*(\d+)\s*页/.exec(userText);
        const page = pageMatch ? Number(pageMatch[1]) : 1;
        if (/对比|两栏|重写|改写/.test(userText)) {
          toolCalls = [
            { id: 'call_rewrite', name: 'rewrite_page', arguments: JSON.stringify({ page, instruction: userText }) },
          ];
        } else if (/(标题|结论)/.test(userText) && /改/.test(userText)) {
          toolCalls = [
            {
              id: 'call_field',
              name: 'update_field',
              arguments: JSON.stringify({ page, field: /标题/.test(userText) ? 'title' : 'lead', value: 'MOCK 短标题' }),
            },
          ];
        } else if (/主题|配色/.test(userText)) {
          toolCalls = [{ id: 'call_theme', name: 'set_theme', arguments: JSON.stringify({ theme: 'warm' }) }];
        } else if (/加一页|插入/.test(userText)) {
          toolCalls = [
            { id: 'call_add', name: 'add_page', arguments: JSON.stringify({ after: page, title: 'MOCK 新页' }) },
          ];
        } else if (userText.length <= 30 && !/页|改|主题|删|加|讲/.test(userText)) {
          // 裸主题：当作"新做一份"
          toolCalls = [
            { id: 'call_new', name: 'create_deck', arguments: JSON.stringify({ topic: userText, pages: PAGES }) },
          ];
        } else {
          content = '这份稿子一共 4 页，当前页讲的是要点。';
        }
      }
    } else if (system.includes('工作 agent')) {
      // 工作 agent：按已执行的步数返回脚本化步骤
      const step = (payload.messages || []).filter((m) => m.role === 'assistant').length;
      const script = [
        { thought: '先看当前稿', tool: 'get_state', args: {} },
        {
          thought: '给第 1 页补上内容',
          tool: 'write_page',
          args: {
            page: 1,
            lead: 'MOCK agent 结论',
            bullets: ['MOCK agent 要点一', 'MOCK agent 要点二'],
            notes: 'MOCK agent 备注',
          },
        },
        {
          thought: '给第 2 页也补上内容',
          tool: 'write_page',
          args: { page: 2, lead: 'MOCK agent 结论2', bullets: ['MOCK 第二页'], notes: '' },
        },
        { thought: '收尾', tool: 'done', args: { summary: '已给第 1、2 页补上内容。' } },
      ];
      content = JSON.stringify(script[Math.min(step, script.length - 1)]);
    } else if (isChat) {
      const pageMatch = /第\s*(\d+)\s*页/.exec(userText);
      if (pageMatch) {
        const page = Number(pageMatch[1]);
        if (/标题/.test(userText)) {
          content = JSON.stringify({
            reply: `好，我把第 ${page} 页的标题改短。`,
            actions: [{ type: 'update_field', page, field: 'title', value: 'MOCK 短标题' }],
          });
        } else {
          content = JSON.stringify({
            reply: `好，我重写第 ${page} 页。`,
            actions: [{ type: 'rewrite_page', page, instruction: userText }],
          });
        }
      } else if (/主题|配色/.test(userText)) {
        content = JSON.stringify({ reply: '好，换成暖色主题。', actions: [{ type: 'set_theme', theme: 'warm' }] });
      } else if (/讲什么|几页|什么内容/.test(userText)) {
        content = JSON.stringify({ reply: '这份稿子一共 4 页，当前页讲的是要点。', actions: [] });
      } else {
        // 裸主题：按"新做一份"处理（与旧行为兼容）
        content = JSON.stringify({
          reply: `好，我按「${userText}」出一份新稿。`,
          actions: [{ type: 'create_deck', topic: userText, pages: PAGES }],
        });
      }
    } else {
      content = JSON.stringify(isOutline ? outline() : pageContent());
    }

    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock-model',
          choices: [
            {
              message: {
                role: 'assistant',
                content,
                ...(toolCalls.length
                  ? {
                      tool_calls: toolCalls.map((tc) => ({
                        id: tc.id,
                        type: 'function',
                        function: { name: tc.name, arguments: tc.arguments },
                      })),
                    }
                  : {}),
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 },
        })
      );
    }, DELAY);
  });
});

server.listen(9999, '127.0.0.1', () => console.log('mock upstream http://127.0.0.1:9999/v1'));
