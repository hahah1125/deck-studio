# Changelog

## v0.0.1 — 2026-11-29

### 新增
- `core/layouts.js`：5 种版式的英寸几何（13.333×7.5），三套主题 token；几何是 DOM / Canvas / pptx 的唯一来源
- `core/render-html.js`：绝对定位的 HTML 渲染（看板卡片、幻灯片、预览共用）
- `tools/render-preview.mjs`：一次渲染「三主题 × 五版式」的预览页
- `test/layouts.test.js`：9 项几何约束（越界、重叠、两栏均分）

### 修复
- 两栏布局丢失右栏：`text()` 没有透传 `items`
- 内容页贴顶：正文改为按估算高度垂直居中
- 封面重心偏上：标题 + 副标题作为一组居中
- `.gitignore` 把 `test/fixtures/*.pptx` 也忽略了，导致新克隆跑测试会挂

### 说明
- 版本号从 0.1.0 改为 0.0.1：按"从 v0.01 开始迭代"重新起算
- 预览证据：`docs/screenshots/layouts-v0.0.1.png`
