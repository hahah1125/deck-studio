// 本地静态服务器 + 模型代理（给 bundle 用；线上走 Anna 的 anna.llm，不需要这个）。
// 用法：node tools/serve.mjs [dir]
//   LLM_API_KEY / LLM_BASE_URL / LLM_MODEL / LLM_THINKING 控制代理；不配 key 时 /api/complete 返回 501。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] || 'bundle');
const port = Number(process.env.PORT || 8790);
const BASE_URL = (process.env.LLM_BASE_URL || '').replace(/\/+$/, '');
const API_KEY = process.env.LLM_API_KEY || '';
const MODEL = process.env.LLM_MODEL || 'deepseek-flash';
const THINKING = (process.env.LLM_THINKING || 'off').toLowerCase();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function serveStatic(req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(root, rel);
  if (!file.startsWith(root)) return res.writeHead(403).end('forbidden');
  fs.readFile(file, (err, buf) => {
    if (err) return res.writeHead(404).end('not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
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
    max_tokens: body.maxTokens || 800,
  };
  if (Array.isArray(body.tools) && body.tools.length) {
    payload.tools = body.tools;
    payload.tool_choice = body.toolChoice || 'auto';
  }
  if (THINKING === 'off') payload.thinking = { type: 'disabled' };
  const r = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify(payload),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`upstream ${r.status}: ${text.slice(0, 200)}`);
  const j = JSON.parse(text);
  const choice = j.choices && j.choices[0];
  const msg = choice?.message || {};
  const toolCalls = (msg.tool_calls || []).map((tc) => ({
    id: tc.id,
    name: tc.function?.name,
    arguments: tc.function?.arguments || '{}',
  }));
  return {
    text: msg.content ?? '',
    toolCalls,
    model: j.model,
    usage: j.usage
      ? {
          inputTokens: j.usage.prompt_tokens,
          outputTokens: j.usage.completion_tokens,
          totalTokens: j.usage.total_tokens,
          reasoningTokens: j.usage.completion_tokens_details?.reasoning_tokens,
        }
      : null,
  };
}

http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');

      if (url.pathname === '/api/health') {
        const body = { llm: Boolean(API_KEY), model: API_KEY ? MODEL : null, base: API_KEY ? BASE_URL : null };
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
        return;
      }

      if (url.pathname === '/api/complete' && req.method === 'POST') {
        if (!API_KEY) {
          res.writeHead(501, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'no_key' }));
          return;
        }
        const body = JSON.parse((await readBody(req)) || '{}');
        const out = await complete(body);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
      res.writeHead(405).end('method not allowed');
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: String(e.message || e) }));
    }
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`serving ${root} at http://127.0.0.1:${port}/`);
    console.log(`llm ${API_KEY ? MODEL + ' @ ' + BASE_URL : '(未配置 key，生成会返回 501)'}`);
  });
