// 视觉自检：把某一页画成 PNG，交给多模态模型看有没有溢出/重叠/空白问题。
import { pageToDataURL } from './canvas-render.js';

const SYSTEM = [
  '你是 PPT 版式审查员。看这张 16:9 幻灯片截图，判断：',
  '1) 文字是否溢出画布或被裁切；2) 元素是否明显重叠；3) 是否有异常大片空白。',
  '只回 JSON：{"ok":true|false,"issues":["具体问题，中文，每条不超过 30 字"]}。',
  '没问题就回 {"ok":true,"issues":[]}。',
].join('\n');

export async function reviewPage({ client, page, theme }) {
  const dataUrl = await pageToDataURL(page, theme);
  if (!dataUrl) throw new Error('截图失败');
  const b64 = String(dataUrl).split(',')[1] || '';
  const res = await client.complete({
    messages: [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: [
          { type: 'text', text: '审查这一页。' },
          // MCP 形状：Anna 宿主只认 {type:'image'}；本地适配层会转成 OpenAI image_url
          { type: 'image', data: b64, mimeType: 'image/png' },
        ],
      },
    ],
    maxTokens: 300,
    temperature: 0,
  });

  const text = String(res.text || '');
  const m = /\{[\s\S]*\}/.exec(text);
  let parsed = null;
  try {
    parsed = m ? JSON.parse(m[0]) : null;
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: true, issues: [], raw: text, unparsed: true };
  }
  return {
    ok: parsed.ok !== false,
    issues: Array.isArray(parsed.issues) ? parsed.issues.map((s) => String(s).slice(0, 60)).slice(0, 5) : [],
    raw: text,
  };
}
