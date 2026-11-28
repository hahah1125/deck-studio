// 模型客户端：有 Anna 运行时就用 anna.llm.complete，否则走本地 /api/complete。
// 所有生成都通过这里，方便以后整体替换与统计 token。
export function createClient() {
  const anna = globalThis.__annaRuntime || null;

  return {
    async complete({ messages, maxTokens = 800, temperature }) {
      if (anna?.llm?.complete) {
        const res = await anna.llm.complete({ messages, maxTokens, ...(temperature ? { temperature } : {}) });
        return { text: res?.content?.text ?? '', usage: res?.usage ?? null, model: res?.model };
      }
      const res = await fetch('/api/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages, maxTokens, ...(temperature ? { temperature } : {}) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || json.error || `模型调用失败 (${res.status})`);
      return { text: json.text ?? '', usage: json.usage ?? null, model: json.model };
    },

    async health() {
      try {
        const res = await fetch('/api/health');
        return await res.json();
      } catch {
        return { llm: false };
      }
    },
  };
}
