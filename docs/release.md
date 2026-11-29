# 发布清单（Anna App Store）

> 代码侧已就绪：`anna-app validate --strict` 通过；`anna-app apps publish --dry-run` 只在
> 「no PAT on disk」处停下——说明项目结构、manifest、listing 元数据都合法，剩下的只有账号动作。

## 1. 物料（已在仓库里）

| 物料 | 文件 | 说明 |
| --- | --- | --- |
| Logo | [`docs/branding/logo-512.png`](branding/logo-512.png) | 512×512，平台会自动裁成 256 WebP；源文件 [logo.svg](branding/logo.svg) |
| 截图 1 | [`docs/screenshots/release-board.png`](screenshots/release-board.png) | 看板：一屏看全 6 页 + 左栏大纲 |
| 截图 2 | [`docs/screenshots/release-slides.png`](screenshots/release-slides.png) | 幻灯片视图：16:9 实渲染 |
| 截图 3 | [`docs/screenshots/generated.png`](screenshots/generated.png) | 真模型生成 8 页后的成果 |

## 2. 商店文案（已写进 `app.json`）

```
name:        Deck Studio
slug:        deck-studio
tagline:     一句话出结构，逐页改内容，导出真 .pptx
category:    productivity
description: 给明天要交稿的人。输入一句话，先出可改的大纲，再逐页写内容；
             双击就能改字，选中哪块改哪块；三套主题一键换；
             最后导出能在 WPS / PowerPoint 里继续编辑的 .pptx。
             也支持导入已有的 .pptx 接着改（只导文字）。
```

## 3. 前置（需要你来操作）

1. 注册并**验证邮箱**（拿到额度）。
2. 打开 `/developer` → 接受开发者条款 → **激活 Verified Developer**（发 App 的前提）。
3. 登录 CLI：

```bat
call anna\env-anna.cmd
cd deck-studio
anna-app login --host https://staging.anna.partners
anna-app whoami
```

## 4. 发布流程（登录之后）

```bat
:: 1. 本地自检
anna-app validate --strict

:: 2. 先看看要发什么（不写服务器）
anna-app apps publish --dry-run

:: 3. 推草稿 + 切版本（冻结依赖）
anna-app apps publish --bump minor      :: 0.0.9 → 0.1.0

:: 4. 提交审核
anna-app apps submit-review

:: 5. 审核通过后上线
anna-app apps release 0.1.0
```

状态查询：`anna-app apps list`、`anna-app apps status deck-studio`、`anna-app apps versions deck-studio`。

## 5. 提审时要上传/填写的

- Logo（上传 `logo-512.png`）
- 3 张截图（上传上面列的三张）
- 首页/支持/隐私链接（可选；有仓库后再补）
- 确认 `manifest.json` 里 `required_executas: []`（装完即用，不 gate 窗口）

## 6. 发布后自检

1. 用**另一个账号**在 App Store 搜到 Deck Studio → 安装 → `#deck-studio` 唤起。
2. 输入主题 → 出结构 → 逐页写 → 导出 `.pptx` → 用 WPS 打开确认可编辑。
3. 确认 `anna.storage` 持久化（真实环境按 app+user，不是 harness 的 per-window）。

## 7. 已知限制（建议写进商店描述或后续版本）

- 只导出**文字与版式**；图位是带说明的空框，用户在 WPS 里插图。
- 导入 `.pptx` **只导文字**（图片/动画/母版不导）。
- 单份上限 60 页；超长文字会截断并在导入时提示。
- 桌面端（`form_factors` 未声明 mobile）。

## 8. 版本纪律

- 发布版本 `0.1.0` 对应 git tag `v0.1.0` 与 README 里的 commit。
- slug 发布后**不能改**（已定为 `deck-studio`）。
- 之后每次发版：`apps publish --bump patch|minor` → `submit-review` → `release <version>`。
