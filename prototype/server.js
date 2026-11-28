// 本地原型代理：静态文件 + /api/complete
// 支持两种上游协议：
//   LLM_PROTOCOL=openai     → POST {BASE}/chat/completions
//   LLM_PROTOCOL=anthropic  → POST {BASE}/v1/messages（DeepSeek 的 Anthropic 兼容端点）
// 不设时按 BASE_URL 里是否含 /anthropic 自动判断。
// key 只从环境变量读，不进前端、不进仓库、不落盘。
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8787);
const BASE_URL = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const API_KEY = process.env.LLM_API_KEY || '';
const PROTOCOL = (process.env.LLM_PROTOCOL || (BASE_URL.includes('/anthropic') ? 'anthropic' : 'openai')).toLowerCase();
const MODEL =
  process.env.LLM_MODEL || (PROTOCOL === 'anthropic' ? 'deepseek-v4-flash' : 'gpt-4o-mini');
// 结构化生成不需要长思考：关掉可以省 token、快很多（DeepSeek 系支持 thinking.type=disabled）
const THINKING = (process.env.LLM_THINKING || 'off').toLowerCase();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 2_000_000) reject(new Error('body too large'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function normalizeMessages(messages) {
  return (messages || []).map((m) => {
    const content =
      typeof m.content === 'string'
        ? m.content
        : Array.isArray(m.content)
          ? m.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
          : '';
    return { role: m.role, content };
  });
}

async function completeOpenAI(body) {
  const payload = {
    model: body.model || MODEL,
    messages: body.messages,
    temperature: body.temperature ?? 0.7,
    max_tokens: body.maxTokens || 1600,
  };
  if (THINKING === 'off') payload.thinking = { type: 'disabled' };
  const r = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(payload),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`upstream ${r.status}: ${text.slice(0, 300)}`);
  const j = JSON.parse(text);
  const choice = j.choices && j.choices[0];
  const u = j.usage || null;
  return {
    text: choice?.message?.content ?? '',
    usage: u
      ? {
          inputTokens: u.prompt_tokens,
          outputTokens: u.completion_tokens,
          totalTokens: u.total_tokens,
          reasoningTokens: u.completion_tokens_details?.reasoning_tokens,
        }
      : null,
    model: j.model ?? payload.model,
    finishReason: choice?.finish_reason ?? null,
  };
}

async function completeAnthropic(body) {
  const all = normalizeMessages(body.messages);
  const system = all
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const messages = all.filter((m) => m.role !== 'system');
  const payload = {
    model: body.model || MODEL,
    max_tokens: body.maxTokens || 1600,
    temperature: body.temperature ?? 0.7,
    messages,
  };
  if (system) payload.system = system;

  const r = await fetch(`${BASE_URL}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(payload),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`upstream ${r.status}: ${text.slice(0, 300)}`);
  const j = JSON.parse(text);
  const out = (j.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  return {
    text: out,
    usage: j.usage
      ? { inputTokens: j.usage.input_tokens, outputTokens: j.usage.output_tokens, totalTokens: (j.usage.input_tokens || 0) + (j.usage.output_tokens || 0) }
      : null,
    model: j.model || payload.model,
    finishReason: j.stop_reason ?? null,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/health') {
      return send(res, 200, {
        llm: Boolean(API_KEY),
        model: API_KEY ? MODEL : null,
        base: API_KEY ? BASE_URL : null,
        protocol: API_KEY ? PROTOCOL : null,
        thinking: API_KEY ? THINKING : null,
      });
    }

    if (url.pathname === '/api/complete' && req.method === 'POST') {
      if (!API_KEY) return send(res, 501, { error: 'no_key', message: '未设置 LLM_API_KEY，前端会走演示模式' });
      const body = JSON.parse((await readBody(req)) || '{}');
      if (!Array.isArray(body.messages) || !body.messages.length) {
        return send(res, 400, { error: 'messages required' });
      }
      const out = PROTOCOL === 'anthropic' ? await completeAnthropic(body) : await completeOpenAI(body);
      return send(res, 200, out);
    }

    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
    return send(res, 405, { error: 'method not allowed' });
  } catch (e) {
    return send(res, 500, { error: 'proxy_error', message: String(e.message || e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`prototype  http://127.0.0.1:${PORT}/`);
  console.log(`llm        ${API_KEY ? `${PROTOCOL}:${MODEL} @ ${BASE_URL}` : '(未配置 LLM_API_KEY，演示模式)'}`);
});
