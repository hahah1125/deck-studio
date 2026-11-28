// 本地原型代理：静态文件 + /api/complete（OpenAI 兼容接口）。
// key 只从环境变量读，不进前端、不进仓库。
//
//   set LLM_API_KEY=sk-...
//   set LLM_BASE_URL=https://api.deepseek.com/v1   （可选，默认 OpenAI）
//   set LLM_MODEL=deepseek-chat                    （可选）
//   node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8787);
const BASE_URL = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const API_KEY = process.env.LLM_API_KEY || '';
const MODEL = process.env.LLM_MODEL || 'gpt-4o-mini';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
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

async function complete(body) {
  const payload = {
    model: body.model || MODEL,
    messages: body.messages,
    temperature: body.temperature ?? 0.7,
    max_tokens: body.maxTokens || 1600,
  };
  const r = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(payload),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`upstream ${r.status}: ${text.slice(0, 300)}`);
  const j = JSON.parse(text);
  const choice = j.choices && j.choices[0];
  return {
    text: choice?.message?.content ?? '',
    usage: j.usage ?? null,
    model: j.model ?? payload.model,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/health') {
      return send(res, 200, { llm: Boolean(API_KEY), model: API_KEY ? MODEL : null, base: API_KEY ? BASE_URL : null });
    }

    if (url.pathname === '/api/complete' && req.method === 'POST') {
      if (!API_KEY) return send(res, 501, { error: 'no_key', message: '未设置 LLM_API_KEY，前端会走演示模式' });
      const body = JSON.parse((await readBody(req)) || '{}');
      if (!Array.isArray(body.messages) || !body.messages.length) {
        return send(res, 400, { error: 'messages required' });
      }
      const out = await complete(body);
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
  console.log(`llm        ${API_KEY ? MODEL + ' @ ' + BASE_URL : '(未配置 LLM_API_KEY，演示模式)'}`);
});
