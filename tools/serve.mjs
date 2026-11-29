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

/** 服务端抓图：公网 http/https、≤90KB、只收图片；挡内网（SSRF） */
async function fetchImage(raw) {
  const bad = (status, message) => Object.assign(new Error(message), { status });
  let u;
  try {
    u = new URL(String(raw || ''));
  } catch {
    throw bad(400, 'URL 不合法');
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw bad(400, '只支持 http/https');
  const host = u.hostname.toLowerCase();
  if (
    process.env.DECK_ALLOW_PRIVATE !== '1' &&
    (/^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
      host.endsWith('.local') ||
      host === '[::1]' ||
      host === '::1')
  ) {
    throw bad(400, '不允许访问内网地址');
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  let res;
  try {
    res = await fetch(u, { signal: ctrl.signal, redirect: 'follow' });
  } catch (e) {
    throw bad(400, `下载失败：${e.message}`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw bad(400, `下载失败：HTTP ${res.status}`);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!/^image\//.test(type)) throw bad(400, `不是图片（content-type: ${type || 'unknown'}）`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 12 * 1024 * 1024) throw bad(400, '图片超过 12MB，拒绝');
  const dataUrl = `data:${type};base64,${buf.toString('base64')}`;
  return { ok: true, dataUrl, bytes: buf.length, type, source: u.href };
}

/** 图片搜索：Openverse（CC 聚合）→ Wikimedia Commons 兜底；都不通就报错 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

async function fetchText(url, ms = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

function svcError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/** Bing 图片：从 m="..." 的 JSON 里取 murl/turl */
async function bingImages(q) {
  const html = await fetchText('https://www.bing.com/images/search?q=' + encodeURIComponent(q) + '&form=HDRSC2');
  const items = [];
  for (const m of html.matchAll(/m="(\{[^"]*?murl[^"]*?)"/g)) {
    const raw = m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    try {
      const j = JSON.parse(raw);
      if (!j.murl) continue;
      items.push({
        title: j.t || decodeURIComponent((j.murl.split('/').pop() || '').split('?')[0]).slice(0, 60),
        thumb: j.turl || j.murl,
        url: j.murl,
        license: 'Bing 图片（请核对版权）',
        creator: '',
        source: j.purl || j.murl,
      });
    } catch {
      /* 跳过坏 JSON */
    }
    if (items.length >= 10) break;
  }
  return items;
}

/** Openverse（CC 聚合） */
async function openverseImages(q) {
  const r = await fetch('https://api.openverse.org/v1/images/?q=' + encodeURIComponent(q) + '&page_size=8', {
    headers: { 'User-Agent': 'DeckStudio/1.0' },
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return (j.results || []).map((x) => ({
    title: x.title || '',
    thumb: x.thumbnail || x.url,
    url: x.url,
    license: (x.license || '?') + ' ' + (x.license_version || ''),
    creator: x.creator || '',
    source: x.foreign_landing_url || x.url,
  }));
}

/** Wikimedia Commons 兜底 */
async function commonsImages(q) {
  const u =
    'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=' +
    encodeURIComponent('filetype:bitmap ' + q) +
    '&gsrlimit=8&prop=imageinfo&iiprop=url&iiurlwidth=800&format=json&origin=*';
  const r = await fetch(u, { headers: { 'User-Agent': 'DeckStudio/1.0' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const pages = j.query && j.query.pages ? Object.values(j.query.pages) : [];
  return pages
    .map((pg) => {
      const info = pg.imageinfo && pg.imageinfo[0];
      return info
        ? {
            title: pg.title || '',
            thumb: info.thumburl || info.url,
            url: info.url,
            license: 'Wikimedia Commons（请核对授权）',
            creator: '',
            source: info.descriptionurl || info.url,
          }
        : null;
    })
    .filter(Boolean);
}

/** 多源图片搜索：Bing → Openverse → Wikimedia，谁先返回用谁 */
async function imageSearch(q) {
  if (!q) throw svcError(400, '缺少搜索词');
  const sources = [
    ['bing', bingImages],
    ['openverse', openverseImages],
    ['wikimedia', commonsImages],
  ];
  const tried = [];
  for (const [name, fn] of sources) {
    try {
      const items = await fn(q);
      if (items && items.length) return { ok: true, source: name, items };
      tried.push(name + ':0');
    } catch (e) {
      tried.push(name + ':' + (e.message || 'err'));
    }
  }
  throw svcError(502, '搜图失败（' + tried.join(' / ') + '）');
}

/** 网页搜索：Bing 结果页 */
async function webSearch(q) {
  if (!q) throw svcError(400, '缺少搜索词');
  const html = await fetchText('https://www.bing.com/search?q=' + encodeURIComponent(q) + '&setlang=zh-CN');
  const items = [];
  for (const block of html.split('<li class="b_algo"').slice(1)) {
    const a = /<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!a) continue;
    const title = a[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
    let snippet = '';
    const sn = /<p[^>]*>([\s\S]*?)<\/p>/.exec(block);
    if (sn) snippet = sn[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
    items.push({ title, url: a[1], snippet: snippet.slice(0, 200) });
    if (items.length >= 8) break;
  }
  if (!items.length) throw svcError(502, '网页搜索没有解析到结果');
  return { ok: true, source: 'bing', items };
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

      if (url.pathname === '/api/web-search' && req.method === 'GET') {
        const out = await webSearch(url.searchParams.get('q') || '');
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
        return;
      }

      if (url.pathname === '/api/image-search' && req.method === 'GET') {
        const out = await imageSearch(url.searchParams.get('q') || '');
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
        return;
      }

      if (url.pathname === '/api/fetch-image' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const out = await fetchImage(body.url);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
      res.writeHead(405).end('method not allowed');
    } catch (e) {
      res.writeHead(e.status || 500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: String(e.message || e), message: String(e.message || e), ...(e.hint ? { hint: e.hint } : {}) }));
    }
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`serving ${root} at http://127.0.0.1:${port}/`);
    console.log(`llm ${API_KEY ? MODEL + ' @ ' + BASE_URL : '(未配置 key，生成会返回 501)'}`);
  });
