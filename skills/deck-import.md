---
name: deck-import
description: 用户给了一份现成的 .pptx（旧稿、别人的稿、要改的稿），需要先读进来再改。Use when the user provides a .pptx file or asks to rework an existing deck.
---

# 读成品 pptx 再改

## 何时用

用户上传/给出了一个 `.pptx`，说"把这个改改""按这个重做""看看里面写了什么"。

## 步骤

1. **先分段读**，不要一次拉全文：
   `pptx_read({ path, from: 0, to: 2 })` → 看前 3 页，确认结构。
2. **导入本体**：`deck_import_pptx({ path })`
   - 返回 `sessionId`、`pages`、`truncated`。
   - `truncated > 0` 说明有页的文字被截断（本体的上限：标题 24 字、要点 3 条 × 32 字）。
3. **核对**：`deck_get({ sessionId })`，把页数和文字跟原稿对一遍，向用户说明哪里被截断。
4. **确认改什么**，再动手：
   - 改一句话：`deck_update_block(pageIndex, 'lead'|'bullets', …)`
   - 调顺序：`deck_reorder(from, to)`
   - 删页：`deck_delete_page(pageIndex)`
5. 全部改完 `deck_validate` 自查。

## 边界（必须告诉用户）

- **只导入文字**：图片、图表、动画、母版样式都不会被导入；导入后是纯内容页，版式由本体重排。
- 超过 60 页的稿子会被拒绝，需要先拆分。
- 导入不等于"还原"：它是把内容接进我们的模型，所以外观会变。
