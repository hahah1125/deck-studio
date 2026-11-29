// 平台适配层：同一份 UI 代码，本地用浏览器能力，Anna 里用宿主 API。
// 探测顺序：先试 Anna 运行时 SDK，失败则退回本地（/api/complete + localStorage）。
const ANNA_SDK = '/static/anna-apps/_sdk/latest/index.js';
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('读取图片失败'));
    fr.readAsDataURL(blob);
  });
}

/** 同源 URL → dataURL：优先 fetch，失败退回 <img>+Canvas（绕过 CSP connect-src） */
async function urlToDataUrl(url) {
  // 宿主可能返回 localhost / 127.0.0.1 混用；归一到当前 origin，避免跨源污染 canvas
  let sameOrigin = url;
  try {
    const u = new URL(url, location.origin);
    u.host = location.host;
    sameOrigin = u.href;
  } catch {
    /* 保持原样 */
  }
  try {
    const blob = await (await fetch(sameOrigin)).blob();
    const d = await blobToDataUrl(blob);
    if (/^data:image\//.test(d)) return d;
  } catch {
    /* 走 img 兜底 */
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        resolve(c.toDataURL('image/jpeg', 0.9));
      } catch (e) {
        reject(new Error('图片转码失败：' + e.message));
      }
    };
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = sameOrigin;
  });
}


/** 宿主 web 返回结构不统一，这里做一次归一化 */
function normalizeSearch(r) {
  const arr = r?.results || r?.items || r?.data || [];
  return arr.map((x) => ({
    title: String(x.title || x.name || '').slice(0, 120),
    url: x.url || x.link || '',
    snippet: String(x.snippet || x.description || x.content || '').slice(0, 240),
  })).filter((x) => x.url);
}

/** MCP image block → OpenAI image_url（本地 /api/complete 用） */
function openAIMessages(messages) {
  return (messages || []).map((m) => {
    if (!Array.isArray(m.content)) return m;
    return {
      ...m,
      content: m.content.map((b) =>
        b && b.type === 'image'
          ? {
              type: 'image_url',
              image_url: {
                url: String(b.data || '').startsWith('data:')
                  ? b.data
                  : `data:${b.mimeType || 'image/png'};base64,${b.data || ''}`,
              },
            }
          : b
      ),
    };
  });
}
function normalizeImages(r) {
  const arr = r?.results || r?.images || r?.items || r?.data || [];
  return arr.map((x) => ({
    title: String(x.title || x.name || '').slice(0, 80),
    thumb: x.thumbnail || x.thumb || x.thumbnail_url || x.url || x.image_url,
    url: x.url || x.image_url || x.link,
    license: x.license || x.license_name || '请核对版权',
    creator: x.creator || x.author || '',
    source: x.source || x.page_url || x.url || '',
  })).filter((x) => x.url);
}


let current = null;

function localAdapter() {
  const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  return {
    kind: 'local',
    tools: true,
    online: true,
    async health() {
      try {
        const res = await fetch('/api/health');
        return await res.json();
      } catch {
        return { llm: false };
      }
    },
    llm: {
      async complete({ messages, maxTokens = 800, temperature, tools, toolChoice }) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 60000);
        try {
          const res = await fetch('/api/complete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
              messages: openAIMessages(messages),
              maxTokens,
              ...(temperature ? { temperature } : {}),
              ...(tools ? { tools } : {}),
              ...(toolChoice ? { toolChoice } : {}),
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(json.message || json.error || `模型调用失败 (${res.status})`);
          return { text: json.text ?? '', toolCalls: json.toolCalls || [], usage: json.usage ?? null, model: json.model };
        } catch (e) {
          if (e.name === 'AbortError') throw new Error('模型响应超时（60 秒），请重试');
          throw e;
        } finally {
          clearTimeout(timer);
        }
      },
    },
    storage: {
      async get(key) {
        const raw = localStorage.getItem(key);
        return raw == null ? null : JSON.parse(raw);
      },
      async set(key, value) {
        localStorage.setItem(key, JSON.stringify(value));
      },
      async remove(key) {
        localStorage.removeItem(key);
      },
    },
    files: {
      async save(blob, filename, mime = PPTX_MIME) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        return { filename, mode: 'download' };
      },
    },
    web: {
      async search(q) {
        const r = await fetch('/api/web-search?q=' + encodeURIComponent(q));
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.message || `搜索失败（${r.status}）`);
        return j;
      },
      async imageSearch(q) {
        const r = await fetch('/api/image-search?q=' + encodeURIComponent(q));
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.message || `搜图失败（${r.status}）`);
        return j;
      },
      async fetchImage(url) {
        const r = await fetch('/api/fetch-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.message || `下载失败（${r.status}）`);
        return j;
      },
    },
    window: {
      async setTitle(title) {
        document.title = title;
      },
    },
    onIntent(handler) {
      // 本地没有主 agent：把入口挂到 window 上，便于开发/测试直接投递意图
      globalThis.__dsIntent = handler;
      return () => {
        delete globalThis.__dsIntent;
      };
    },
  };
}

export function createAnnaAdapter(anna) {
  const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  return {
    kind: 'anna',
    tools: false,
    online: Boolean(anna.web && (anna.web.image_search || anna.web.search)),
    async health() {
      return { llm: true, model: anna.viewMeta?.title ? 'anna' : 'anna' };
    },
    llm: {
      async complete({ messages, maxTokens = 800, temperature }) {
        try {
          const res = await anna.llm.complete({
            messages,
            maxTokens,
            ...(temperature ? { temperature } : {}),
          });
          return { text: res?.content?.text ?? '', usage: res?.usage ?? null, model: res?.model };
        } catch (e) {
          const msg = String((e && e.message) || e);
          if (/APP_PROVIDER_ERROR|ModelNotFound|no longer available on OpenRouter/i.test(msg)) {
            throw new Error(
              'Anna 平台模型不可用：你账号的默认模型已下架（OpenRouter 404）。请在 Anna 的「设置 → 模型」里重选一个可用模型；或先用 --no-llm 离线测试。'
            );
          }
          throw e;
        }
      },
    },
    storage: {
      async get(key) {
        const res = await anna.storage.get({ key });
        return res?.value ?? null;
      },
      async set(key, value) {
        await anna.storage.set({ key, value });
      },
      async remove(key) {
        await anna.storage.delete({ key });
      },
    },
    files: {
      async save(blob, filename, mime = PPTX_MIME) {
        const path = `exports/${Date.now()}-${filename}`;
        try {
          const init = await anna.files.upload_init({ path, content_type: mime, size: blob.size });
          const put = await fetch(init.put_url, { method: 'PUT', headers: init.headers, body: blob });
          if (!put.ok) throw new Error(`上传失败 (${put.status})`);
          await anna.files.upload_finalize({ path });
          await anna.files.download({ path, filename });
          return { filename, path, mode: 'host-download' };
        } catch (e) {
          // harness / 旧宿主可能没实现 files.*：退回浏览器下载，保证导出可用
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          return { filename, mode: 'download', fallback: true, reason: e.message };
        }
      },
    },
    web: {
      async search(q) {
        if (!anna.web || !anna.web.search) throw new Error('宿主不支持联网搜索');
        const r = await anna.web.search({ query: q, maxResults: 8 });
        return { ok: true, source: 'anna', items: normalizeSearch(r) };
      },
      async imageSearch(q) {
        if (!anna.web || !anna.web.image_search) throw new Error('宿主不支持联网找图');
        const r = await anna.web.image_search({ query: q, maxResults: 10 });
        return { ok: true, source: 'anna', items: normalizeImages(r) };
      },
      async fetchImage(url) {
        if (!anna.web || !anna.web.image_fetch) throw new Error('宿主不支持图片抓取');
        const r = await anna.web.image_fetch({ url });
        if (r && r.data_url) return { ok: true, dataUrl: r.data_url, source: url };
        const getUrl = r && (r.get_url || r.url);
        if (!getUrl) throw new Error('宿主没有返回图片地址');
        const dataUrl = await urlToDataUrl(getUrl);
        if (!/^data:image\//.test(dataUrl)) throw new Error('宿主返回的图片不可用');
        return { ok: true, dataUrl, source: url };
      },
    },
    window: {
      async setTitle(title) {
        try {
          await anna.window.set_title({ title });
        } catch {
          /* 宿主不支持就算了 */
        }
      },
    },
    onIntent(handler) {
      // 主 agent 通过 update_app_view 推来的意图，走 entry_payload 事件
      const off = anna.on('entry_payload', (evt) => {
        const p = evt && evt.payload !== undefined ? evt.payload : evt;
        handler(p);
      });
      return typeof off === 'function' ? off : () => {};
    },
  };
}

/** 探测并缓存平台。
 *  Anna 的 bundle 跑在带 `?wid=…&t=…` 的 iframe 里；本地没有这两个参数，
 *  所以先用参数判断，避免每次本地加载都去请求一个 404 的 SDK。
 */
export async function detectPlatform() {
  if (current) return current;
  const q = new URLSearchParams(location.search);
  // 本地模拟 Anna 环境：?anna=1（用于验证"不支持工具调用 / 不能联网"的行为）
  if (q.get('anna') === '1') {
    current = createAnnaAdapter(mockAnnaRuntime());
    return current;
  }
  const inAnna = q.has('wid');
  if (!inAnna) {
    current = localAdapter();
    return current;
  }
  try {
    const mod = await import(/* @vite-ignore */ ANNA_SDK);
    const anna = await mod.AnnaAppRuntime.connect();
    globalThis.__annaRuntime = anna;
    current = createAnnaAdapter(anna);
  } catch {
    current = localAdapter();
  }
  return current;
}

/** 本地模拟 Anna 宿主：LLM 转 /api/complete（不带 tools），存储用 localStorage */
function mockAnnaRuntime() {
  return {
    viewMeta: { title: 'Deck Studio (Anna mock)' },
    llm: {
      async complete({ messages, maxTokens, temperature }) {
        const r = await fetch('/api/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages, maxTokens, ...(temperature ? { temperature } : {}) }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.message || `模型调用失败 (${r.status})`);
        return { content: { text: j.text || '' }, usage: j.usage ?? null, model: j.model };
      },
    },
    storage: {
      async get({ key }) {
        const raw = localStorage.getItem(key);
        return raw == null ? null : { value: JSON.parse(raw) };
      },
      async set({ key, value }) {
        localStorage.setItem(key, JSON.stringify(value));
      },
      async delete({ key }) {
        localStorage.removeItem(key);
      },
    },
    files: {
      async upload_init() {
        throw new Error('mock 环境不支持上传');
      },
    },
    window: {
      async setTitle() {},
    },
    on() {
      return () => {};
    },
  };
}

export function getPlatform() {
  return current || localAdapter();
}
