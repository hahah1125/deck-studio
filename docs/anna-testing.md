# 怎么测 Anna

四层，从便宜到真实：

## 0. 不需要 Anna 的本地 mock（最快，CI 在用）

```powershell
node tools/serve.mjs          # 另外起 mock LLM
node tools/e2e-anna.mjs       # 打开 ?anna=1，模拟"无工具、无外网"的 Anna
```

`?anna=1` 用 `mockAnnaRuntime()` 模拟宿主：`anna.llm.complete`、`anna.storage`、`anna.on`。
验证的是**应用代码在 Anna 约束下的行为**（不能调工具、不能联网、存储走宿主 API）。

## 1. Anna 本地 harness（推荐，需要普通终端 + 完整权限）

```powershell
powershell -ExecutionPolicy Bypass -NoExit -Command "& 'E:\安卓app开发\anna\env-anna.ps1'"
cd E:\安卓app开发\deck-studio

# 先确保 runtime 装好（只需一次）
uv tool install anna-app-runtime-local==0.2.0a39

# 真模型 + 真 APS 存储（推荐，最接近线上）
anna-app dev --storage aps --port 5180

# 或：无模型（演示数据可编辑，storage 是内存态、刷新即丢）
anna-app dev --no-llm --port 5180
```

打开 http://localhost:5180 ：in-process dispatcher + iframe + SSE，**和线上同一套 CSP / Host API**。
右侧 RPC LOG 能看到 `storage.*`、`window.*`、`files.*` 的每次调用。

### 已知坑

- **`bridge failed to start: spawn EPERM`**：Python bridge 要管道，DSH 沙箱不允许；用普通终端（或对本命令给完整权限）。
- **`python bridge did not signal ready in 8s`**：`uv tool run` 首次解析太慢。本地 patch：
  把 `cli/node_modules/@anna-ai/cli/dist/bridge-*.js` 里 `buildDefaultCommand()` 的
  `["uv","tool","run","--from",...,"anna-app-bridge"]` 改成 `["anna-app-bridge"]`，
  并把 `anna\.uv-bin` 加进 `PATH`（bridge 本体秒起）。
- **`--storage aps` 必须配真模型**：`--no-llm` / `--mock-llm` 只能配 `--storage legacy`。
- **legacy storage 刷新即丢**：跨刷新持久化要用 `--storage aps`（需要 PAT）。
- **`anna.files.*` 在 harness 里未实现**：应用已加**浏览器下载回退**，导出仍可用（会看到 `mode:"download", fallback:true`）。

### 自动跑 harness

harness 起着的时候：

```powershell
node tools/e2e-anna-harness.mjs
```

它会：进 iframe → 检查加载 → 断言不调 `/api/*` → 改标题 → 导出 → 刷新 → 验证 APS 持久化 → 截图。
实测 7/7（`--storage aps` + 真模型）。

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

- [x] App 在 harness iframe 里启动（CSP 通过）
- [x] 加载稿子（不是空壳），不调用 `/api/*`
- [x] 改稿（本地路由 / 对话）
- [x] 导出 pptx（host files 不可用时回退浏览器下载）
- [x] 跨刷新持久化（`--storage aps`）
- [x] 控制台无 JS 异常
- [ ] 一句话生成 8 页且每页有正文（真模型，待跑）
- [ ] agent `edit_page` intent 推进来
- [ ] 接近 256KB 容量提示
- [ ] 联网搜图降级提示
- [ ] 1024×768 无溢出（本地已覆盖，Anna 里待截图）

## 沙箱 vs 普通终端

| 能力 | DSH 沙箱 | 普通终端 |
| --- | --- | --- |
| `anna-app validate` | ✅ | ✅ |
| `anna-app publish` / `status` / `submit-review` | ✅（网络偶尔抖动） | ✅ |
| `anna-app login`（device flow 轮询） | ❌ fetch failed | ✅ |
| `anna-app dev`（Python bridge） | ⚠️ 需完整权限 | ✅ |
