# 怎么测 Anna

四层，从便宜到真实：

## 0. 不需要 Anna 的本地 mock（最快，CI 在用）

```powershell
node tools/serve.mjs          # 另外起 mock LLM
node tools/e2e-anna.mjs       # 打开 ?anna=1，模拟"无工具、无外网"的 Anna
```

`?anna=1` 用 `mockAnnaRuntime()` 模拟宿主：`anna.llm.complete`、`anna.storage`、`anna.on`。
验证的是**应用代码在 Anna 约束下的行为**（不能调工具、不能联网、存储走宿主 API）。

## 1. Anna 本地 harness（推荐，需要普通终端）

```powershell
powershell -ExecutionPolicy Bypass -NoExit -Command "& 'E:\安卓app开发\anna\env-anna.ps1'"
cd E:\安卓app开发\deck-studio
anna-app dev --no-llm --port 5180
```

- `--no-llm`：`anna.llm` 返回 `llm_disabled`，验证"演示数据可编辑、可导出"
- `--mock-llm fixtures/x.jsonl`：喂固定模型响应（需要先准备 fixture）
- 不带参数：真模型（用 `anna-app login` 的 PAT）
- 打开 http://localhost:5180 ：in-process dispatcher + iframe + SSE，**和线上同一套 CSP / Host API**

> DSH 沙箱里会 `spawn EPERM`（bridge 要管道），必须普通终端。

## 2. staging draft（最接近真实）

`anna-app publish` 会提示：

> install & test the draft (reserved 0.0.0-draft) from the Developer Console

在 Anna Developer Console 里安装 **draft**，用真实客户端跑：真 storage（APS）、真 LLM、真文件下载。
这一层能提前发现审核会卡的问题。

## 3. 审核通过后

```powershell
anna-app apps release 0.1.0
```

从 staging 商店安装，按真实用户路径验收。

---

## Anna 专项验收清单

- [ ] 一句话生成：8 页，每页有正文（`phase=filled`，不是只有标题）
- [ ] 改某一页：agent 通过 `update_app_view` 推进来，窗口完成改写
- [ ] 换主题：三套都正常
- [ ] 导出 pptx：`anna.files.upload_init` 成功，能在 Anna 里下载/打开
- [ ] 持久化：关窗重开，工程/版本/聊天都还在
- [ ] 容量：多图接近 256KB 时有提示；不静默丢数据
- [ ] CSP：控制台无外部请求，无 `/api/*` 404
- [ ] 图片：本地上传可用；联网搜图显示降级提示（不报错）
- [ ] 版式：1024×768 / 1600×900 无溢出、无遮挡
- [ ] `llm_disabled`：演示稿可编辑、可导出
- [ ] 单实例：再次打开聚焦到已有窗口

## 沙箱 vs 普通终端

| 能力 | DSH 沙箱 | 普通终端 |
| --- | --- | --- |
| `anna-app validate` | ✅ | ✅ |
| `anna-app publish` / `status` / `submit-review` | ✅（网络偶尔抖动） | ✅ |
| `anna-app login`（device flow 轮询） | ❌ fetch failed | ✅ |
| `anna-app dev`（Python bridge） | ❌ spawn EPERM | ✅ |
