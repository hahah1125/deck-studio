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

  // 输入主题 → 直接建稿（不先问模型、不先搜资料）
  const isGreeting = /^(你好|您好|hi|hello|在吗|嗨)[!！。\s]*$/i.test(t);
  const isQuestion = /[?？]|^(怎么|为什么|为何|什么|如何|哪|是否|能不能|可不可以)/.test(t) || /(什么|怎么|如何|为什么|多少|哪些)/.test(t);
  const isEdit = /(改|换|删|插|加|调|重写|补|拆|合并|移动|移|挪|缩放|对齐|放大|缩小|导出|保存|撤销|确认|取消|找|搜|配|导入|上传|选|打开|查看|讲讲|说说|看看|检查|想想|第\s*\d+\s*页|页面|块|框|图|表|背景|主题|标题|要点|备注|颜色|字号|位置)/.test(t);
  const explicitMake = /(做|生成|写|来|出|创建).{0,8}(一份|一个|个|份|套)?\s*(ppt|幻灯片|演示|汇报|稿)/i.test(t);
  const topicLike = t.length >= 4 && t.length <= 40 && !isGreeting && !isQuestion && !isEdit && !/https?:/i.test(t);
  if (explicitMake || topicLike) {
    const want = Number((/(\d+)\s*页/.exec(t) || [])[1]);
    const pages = Number.isFinite(want) && want >= 4 && want <= 24 ? want : 8;
    const topic =
      t
        .replace(/^(帮我|请|麻烦|给我)?\s*(做|生成|写|来|出|创建)?\s*(一份|一个|个|份|套)?\s*(关于)?\s*/i, '')
        .replace(/(的)?\s*(ppt|幻灯片|演示|汇报|稿)$/i, '')
        .replace(/\d+\s*页/g, '')
        .replace(/^(介绍|介绍一下|讲讲)\s*/i, '')
        .replace(/[，,\s]+$/g, '')
        .trim() || t;
    return {
      actions: [{ type: 'create_deck', topic, pages }],
      reply: `好，我按「${topic}」出 ${pages} 页：先给大纲，再逐页写正文。`,
    };
  }

  // 图片：给直链就抓；明确"导入/上传"才打开本地选择器；"找图/搜图/配图"交给工具（search_images）
  const urlMatch = /(https?:\/\/[^\s"'）)]+)/.exec(t);
  const imgWord = /(图|图片|照片|配图)/.test(t);
  if (urlMatch && imgWord) {
    return {
      actions: [{ type: 'fetch_image', page, url: urlMatch[1] }],
      reply: `好，我去下载这张图放到第 ${page} 页。`,
    };
  }
  if (imgWord && /(导入|上传|选一张|选图|打开图片|从电脑|本地相册|本地文件)/.test(t)) {
    return {
      actions: [{ type: 'pick_image' }],
      reply: '点「图片」可以多选导入；导入后点左栏 assets/ 里的素材就能放到当前页。也可以直接给我一个图片链接，我下载后放进去。',
    };
  }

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
