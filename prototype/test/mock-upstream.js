// 假的 OpenAI 兼容上游：只用来证明 /api/complete → 模型 → JSON → 画布 这条链路是通的。
// 启动：node test/mock-upstream.js
const http = require('http');

const DECK = {
  title: 'MOCK 主题：端到端验证',
  slides: [
    { layout: 'cover', kicker: 'MOCK UPSTREAM', title: 'MOCK 封面标题', subtitle: '来自假上游的返回', meta: 'mock · 2026' },
    { layout: 'section', num: '01', title: 'MOCK 章节页' },
    { layout: 'bullets', title: 'MOCK 要点页', bullets: ['MOCK-BULLET-A', 'MOCK-BULLET-B', 'MOCK-BULLET-C'], notes: 'MOCK 备注' },
    {
      layout: 'compare',
      title: 'MOCK 对比页',
      columns: [
        { heading: 'MOCK 左栏', bullets: ['A1', 'A2'] },
        { heading: 'MOCK 右栏', bullets: ['B1', 'B2'] },
      ],
    },
    { layout: 'closing', title: 'MOCK 谢谢', subtitle: '问题与讨论' },
  ],
};

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
    res.writeHead(404).end('{}');
    return;
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        model: 'mock-model',
        choices: [{ message: { role: 'assistant', content: JSON.stringify(DECK) } }],
        usage: { prompt_tokens: 120, completion_tokens: 340, total_tokens: 460 },
      })
    );
  });
});

server.listen(9999, '127.0.0.1', () => console.log('mock upstream http://127.0.0.1:9999/v1'));
