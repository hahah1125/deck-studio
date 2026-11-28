# Changelog

## v0.0.3 — 2026-11-29

### 新增
- 看板交互：单击选中、双击就地编辑（标题/结论/要点/备注）、拖拽卡片头部排序
- 撤销/重做：按钮 + `Ctrl+Z` / `Ctrl+Shift+Z`；所有手改走 `applyOp(actor=user)` 进历史
- 幻灯片视图：看板/幻灯片切换，按容器自适应缩放，←/→ 翻页
- 模式开关（一步生成 / 一步步来）持久化到 `localStorage`
- URL 覆盖 `?view=board|slides&p=N`，便于截图与测试复现
- 冒烟测试扩展到 10 项：选中、编辑、撤销、幻灯片视图

### 修复
- 视图偏好会把截图带偏（改成 URL 参数优先）

### 证据
- 截图：`docs/screenshots/board-latest.png`
- 测试：core 17 / pptx 11 / diff 4 / layouts 9 / smoke 10 = 51

## v0.0.2 — 2026-11-29

### 新增
- `bundle/` 自包含：`core/` 移入 `bundle/core/`，整个目录可直接上传 Anna
- 看板骨架 `bundle/app/`：顶栏（模式开关）、左栏（大纲置顶 + 缩略图）、看板卡片、对话栏
- `tools/serve.mjs`：本地静态服务（原生 ESM 在 file:// 下会被 CORS 拦）
- `tools/smoke.mjs`：真实浏览器冒烟（无异常 / 卡片数 / 缩略图 / 截图留档）
- `tools/ui.mjs logs`：捕获页面异常与 console，白屏可直接定位

### 修复
- 两栏页要点上限：`two-col` 允许 4–6 条，其余版式仍 3 条（约束跟着版式走）
- 封面卡不再显示"还没有内容"
- 缩略图按容器宽度自适应缩放

### 证据
- 截图：`docs/screenshots/board-latest.png`
- 测试：core 17 / pptx 11 / diff 4 / layouts 9 / smoke 4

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
