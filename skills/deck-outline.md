---
name: deck-outline
description: 用户要做一份 PPT / 演示稿 / 汇报材料时使用。先出结构大纲并让用户确认，再逐页写内容。Use when the user asks for a slide deck, PPT, or presentation.
---

# 出大纲（只在用户要求先看结构时用）

> 用户要“直接做一份 / 一步生成”时，不要走本流程，改用 `deck-generate`：定完大纲立刻逐页填正文。

## 动工前（必须先做）

1. `deck_list` / `deck_get` 看现状，并记住返回的 `seq`。
2. `deck_diff({ sessionId, sinceSeq })` 看**用户自己改过什么**——手改的标题、删掉的页、调过的顺序都在里面。基于旧理解动手会把用户的修改覆盖掉。
3. 说不清就**问一句**：听众是谁、大概几页、想让人记住哪一件事。宁可多一轮，也不要猜。

## 何时用

用户说"帮我做个 PPT / 讲稿 / 汇报 / 提案"，或者给了主题但还没有结构。

## 步骤

1. **先确定三件事**，但不要审问用户：听众、场合、大概几页。没说的用默认（8 页、通用职场、克制语气）。
2. `deck_create({ title, brief: { scene, audience, pages, tone } })`
   - `scene` 从主题判断：汇报 `report`、方案 `proposal`、讲课 `lecture`、发布 `launch`、总结 `review`、答辩 `defense`
3. `deck_set_outline({ sessionId, pages: [...] })` —— **只写结构**，每页只给：
   - `title`（≤24 字）
   - `lead`（一句话结论，≤40 字，可省略）
   - `layoutHint`（有图用 `left-image`/`right-image`，对比用 `two-col`，封面 `hero`）
4. **把大纲念给用户听**，并明确问："哪页要换、加、删？"
   - 换角度：`deck_update_block(pageIndex, 'title'|'lead')`
   - 加页：`deck_insert_page(at)`
   - 删页：`deck_delete_page(pageIndex)`
   - 调顺序：`deck_reorder(from, to)`
5. 用户确认结构后才继续 `deck-fill`。**不要跳过这一步直接写正文。**

## 结构套路（按 scene）

| scene | 建议骨架 |
| --- | --- |
| report | 结论 → 现状 → 三个判断 → 方案 → 对比 → 计划 → 结尾 |
| lecture | 概念 → 为什么 → 例子 → 方法 → 练习 → 总结 |
| proposal | 问题 → 洞察 → 方案 → 价值 → 案例 → 计划 → 结尾 |
| launch | 一句话是什么 → 为什么现在 → 能力 → 对比 → 价格/计划 → 结尾 |

## 边界

- 标题超过 24 字会被工具拒绝（`too_long`），不是警告——直接改短。
- 一页最多 8 条要点（两栏 12 条），每条 ≤100 字。写不下就拆页。
- 图位只写"放什么图"（`caption`），**不要编造图片 URL**。
