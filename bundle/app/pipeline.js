// 生成管线：大纲 → 逐页填充。纯逻辑，模型通过 client 注入（便于测试与换后端）。
import { applyOp, snapshot } from '../core/session.js';
import {
  buildOutlinePrompt,
  buildPagePrompt,
  buildRevisePrompt,
  parseJSON,
  normalizeOutline,
  normalizePage,
} from './prompts.js';

export function createToken() {
  return { cancelled: false };
}

async function callJSON(client, prompt, { retries = 1 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const hint = attempt ? '\n\n上次输出不是合法 JSON，这次只输出 JSON，不要解释。' : '';
    const res = await client.complete({
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user + hint },
      ],
      maxTokens: Math.round(prompt.maxTokens * (attempt ? 1.5 : 1)),
    });
    try {
      return parseJSON(res.text);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

export async function generateOutline({ session, client, brief = {}, topic, pages = 8, onEvent }) {
  const prompt = buildOutlinePrompt({ topic, pages, ...brief });
  const data = await callJSON(client, prompt);
  const outline = normalizeOutline(data, topic);
  applyOp(session, { type: 'set_outline', pages: outline.pages }, { actor: 'agent' });
  onEvent?.({ type: 'outline', pages: outline.pages.length, title: outline.title });
  return outline;
}

export async function fillPages({
  session,
  client,
  topic,
  tone = '克制、具体',
  token = createToken(),
  concurrency = 2,
  onEvent,
}) {
  const total = session.pages.length;
  const queue = session.pages.map((p, i) => (p.written ? null : i)).filter((i) => i !== null);
  const failed = [];
  let cursor = 0;
  let done = 0;

  const worker = async () => {
    for (;;) {
      if (token.cancelled) return;
      const k = cursor++;
      if (k >= queue.length) return;
      const index = queue[k];
      const page = snapshot(session).pages[index];
      onEvent?.({ type: 'page_start', index, total });
      try {
        const data = await callJSON(client, buildPagePrompt({ page, topic, tone, index, total }));
        if (token.cancelled) return;
        const normalized = normalizePage(data, page.layoutHint);
        applyOp(session, { type: 'fill_page', pageIndex: index, ...normalized }, { actor: 'agent' });
        done += 1;
        onEvent?.({
          type: 'page_done',
          index,
          done,
          total,
          written: snapshot(session).pages.filter((p) => p.written).length,
        });
      } catch (e) {
        failed.push({ index, error: e.message });
        onEvent?.({ type: 'page_error', index, error: e.message });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, worker));
  onEvent?.({ type: 'fill_done', done, failed: failed.length, cancelled: token.cancelled });
  return { done, failed };
}

/** 单页改写：主 agent 只发意图，窗口用这条路径落地（会进 ops，可撤销） */
export async function revisePage({ session, client, pageIndex, instruction, topic = '', tone, onEvent }) {
  const page = snapshot(session).pages[pageIndex];
  if (!page) throw new Error(`页不存在: ${pageIndex}`);
  const data = await callJSON(client, buildRevisePrompt({ page, instruction, topic, tone }));
  const normalized = normalizePage(data, page.layoutHint);
  applyOp(session, { type: 'fill_page', pageIndex, ...normalized }, { actor: 'agent' });
  onEvent?.({ type: 'page_revised', pageIndex });
  return normalized;
}
