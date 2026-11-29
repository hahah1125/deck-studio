// 本地指令路由：常见指令不调模型，直接变成动作（快、省钱）。
// 匹配不到才回落给 LLM 对话层。
const THEMES = { 暖: 'warm', warm: 'warm', 极简: 'minimal', 商务: 'biz', 深蓝: 'biz', biz: 'biz', minimal: 'minimal' };

export function pickTheme(text) {
  for (const [k, v] of Object.entries(THEMES)) if (text.includes(k)) return v;
  return 'warm';
}

const FIELD = { 标题: 'title', 结论: 'lead', 备注: 'notes' };

/** 返回 { actions, reply } 或 null */
export function localRoute(text, { pageCount = 0, activeIndex = 0 } = {}) {
  const t = String(text || '').trim();
  if (!t) return null;
  const pageMatch = /第\s*(\d+)\s*页/.exec(t);
  const page = pageMatch ? Math.min(Math.max(1, Number(pageMatch[1])), Math.max(1, pageCount)) : activeIndex + 1;

  if (/换.*(主题|配色|暖色|极简|商务|深蓝)|改成?(暖色|极简|商务|深蓝)主题/.test(t)) {
    const theme = pickTheme(t);
    return { actions: [{ type: 'set_theme', theme }], reply: `好，换成${theme === 'warm' ? '暖色' : theme === 'minimal' ? '极简' : '商务'}主题。` };
  }

  if (/(加|插|新增)(一)?页/.test(t)) {
    return {
      actions: [{ type: 'add_page', after: page, title: '新的一页', layoutHint: 'text-only' }],
      reply: `好，在第 ${page} 页后加一页。`,
    };
  }

  if (/(删|去掉|删除)(掉)?第\s*\d+\s*页/.test(t)) {
    return { actions: [{ type: 'delete_page', page }], reply: `好，删掉第 ${page} 页。` };
  }

  const field = /(标题|结论|备注)\s*(?:改成|换成|改为|写成)[「"'“]?(.+?)[」"'”]?\s*$/.exec(t);
  if (field && (pageMatch || /这页|当前页/.test(t))) {
    const key = FIELD[field[1]];
    if (key) {
      return {
        actions: [{ type: 'update_field', page, field: key, value: field[2].replace(/^[：:，,\s]+/, '') }],
        reply: `好，第 ${page} 页的${field[1]}改成「${field[2]}」。`,
      };
    }
  }

  if (/(重写|改写|改成).*(对比|两栏|左右)/.test(t)) {
    return { actions: [{ type: 'rewrite_page', page, instruction: t }], reply: `好，重写第 ${page} 页。` };
  }

  return null;
}
