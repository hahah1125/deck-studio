---
name: deck-generate
description: 用户要"直接做一份 PPT / 一句话生成一份稿 / 别问了直接出"时使用：一次生成完整稿（大纲 + 每页正文 + 备注），不要停在只有标题的大纲。Use for one-shot deck generation with full page content.
---

# 一步生成（默认模式）

目标：**交付一份每页都有正文的稿**，不是只给大纲。

## 什么时候用

- 用户说"帮我做一份 PPT / 汇报 / 提案"，且**没有要求先看大纲**
- 用户说"直接生成 / 一步到位 / 别问了"
- 用户已经给足了主题、听众、页数

## 流程（不要中途停）

1. `deck_create({ title, brief: { scene, audience, pages, tone } })` 拿到 `sessionId`。
2. `deck_set_outline({ sessionId, pages })` **一次定完结构**：每页给 `title` + `lead`（一句话结论）+ `layoutHint`。
3. **立刻逐页填正文**（关键步骤，不许省）：
   ```
   deck_fill_page({ sessionId, pageIndex: 0, lead, bullets, notes })
   deck_fill_page({ sessionId, pageIndex: 1, lead, bullets, notes })
   …
   ```
   - 每页 `bullets` **4~6 条**（两栏 6~10 条），每条 20~100 字
   - 每条要点要有具体信息：数字、名称、对比、时间或例子
   - `notes` 写"怎么讲"，50~200 字
4. 全部填完再报告，`deck_get({ sessionId })` 确认 `phase = filled`、每页 `written = true`。
   - 有数据对比时，用 `deck_add_chart({ pageIndex, chartType: "bar"|"line", labels, values })` 加原生图表，不要用文字描述趋势。
5. `deck_validate` 收尾，修掉 `error`。

## 完成标准（自查）

- [ ] 每页 `title` 不为空
- [ ] 每页 `bullets` 至少 3 条，且不是"提升效率""加强协同"这类空话
- [ ] 每页 `notes` 有内容
- [ ] `deck_validate` 没有 error

**只做了第 2 步就回复用户 = 没完成。**

## 边界

- 一页最多 8 条要点、每条 ≤100 字；两栏最多 12 条。超了工具会拒绝，直接拆页。
- 不要编造图片 URL；图位只写 `caption`。
- 用户中途说"先看大纲"，再切回 `deck-outline` 流程。
