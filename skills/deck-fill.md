---
name: deck-fill
description: 结构已确认后，逐页给 PPT 写内容（结论、要点、图位、备注）。Use after the outline is confirmed, to fill each slide's content.
---

# 逐页写内容

## 前提

`deck_get` 里 `phase` 是 `outline`（结构已定、正文为空）。**如果 phase 还是 `empty`，先回去做大纲。**

## 步骤

1. `deck_get({ sessionId })` 拿到页数。
2. **一页一次** `deck_fill_page`，不要一次提交多页：
   ```json
   {
     "sessionId": "s…",
     "pageIndex": 2,
     "lead": "这届的重点不是新机型，是有人/无人协同",
     "bullets": ["歼-35A 首次公开静态展示", "攻击-11 与歼-20 编队飞行", "无人僚机概念实物首秀"],
     "notes": "先讲协同，再讲机型，别念参数"
   }
   ```
3. 图和文的关系：正文讲结论，图位只描述"放什么"，例如
   `"media": [{ "caption": "歼-35A 静态展示 · 横版", "ratio": "16:9" }]`
4. 每写完 3–4 页，跟用户确认一次，别闷头写 8 页。
5. 全部写完后 `deck_validate`，把 `error` 修掉、`warn`（空页）补上。

## 写作规则

- **结论先行**：每页第一句是可被复述的判断，不是"本页介绍…"。
- **每页 4~6 条要点**（两栏 6~10 条），每条 20~100 字；每条要有具体事实/数字/对比。
- **不写套话**："赋能、抓手、闭环"这类词一个都不要，除非用户原文里有。
- **备注写"怎么讲"**，不重复页面文字（如：先讲数字，再讲这数字意味着什么）。

## 出错怎么办

- `too_long` / `too_many`：工具会拒绝，直接改短或拆页，不要重试同样的内容。
- 用户说某页不对：`deck_update_block(pageIndex, 'lead'|'bullets', …)` 只改那一块，**不要重写整页**。
