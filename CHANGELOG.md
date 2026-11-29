# Changelog

## v0.0.44 — 2026-11-29

### 左栏去掉「文件」面板
- 左栏只剩：工作区 / 工程 / 大纲，大纲获得更多竖向空间
- 底层工程文件（deck.json / pages/ / assets/ / exports/ / versions/）照常存在与持久化，只是不再占界面
- 页面操作移到：卡片按钮、右键菜单、大纲、对话
- 右键菜单补「新建一页」

### 修复：搜图 404
- 原因是 8790/8791 还是加载旧代码的进程（`/api/image-search` 路由不存在）
- 重启后路由存在；沙箱网络连不上图库时返回 **502 + 明确提示**（不再是 404）
- 搜图弹层新增「粘贴图片直链」兜底，并显示服务端返回的提示

### 测试
- `e2e-interact` 9/9、`e2e-background` 8/8、`e2e-ui-audit` 33/33
- 全量：19 组单测 + 31 套 e2e + 5 套探索，0 失败

## v0.0.43 — 2026-11-29

### 前端统一优化（防字小 / 防遮挡）
- 所有 10px / 10.5px 文本提到 **11px**（标签、编号、版式角标、文件图标、树图标）
- 所有按钮最小可点区域提到 **≥24px**（主题色块、左栏折叠/加号、文件行操作）
- 工具栏按钮按组包裹，换行时不再把「块」和按钮拆开
- 新增 `tools/e2e-ui-audit.mjs`：在 **1024/1280/1440/1600** 四档检查
  横向溢出、<11px 文字、<24px 按钮、顶栏重叠/裁切、工具栏重叠、对话入口压导航、三栏互压
  → **33/33 通过**

### 新增：页面背景（导入 / 搜索 / 清除 / 应用全部）
- 页面支持 `background { src, fit, dim }`，可整页铺底并压暗（默认 0.25）
- 单页工具栏「背景」菜单：从文件导入…、联网找图…、清除背景、应用到所有页
- DOM / SVG / Canvas（截图、视觉自检）/ pptx 导出四处一致；背景参与工程持久化与撤销

### 新增：联网搜图 / 下载
- 新增 `GET /api/image-search?q=`：**Openverse**（CC 聚合）优先，**Wikimedia Commons** 兜底，返回标题/URL/授权/来源
- 「背景 → 联网找图…」打开搜索弹层：关键词、结果卡片（缩略图 + 授权）、「用这张」
  - 选择「设为背景」或「插入本页」，下载走现有 `/api/fetch-image`（公网/挡内网/≤90KB）
  - 自动记录来源，提示版权
- Agent 新增工具：`search_images`（返回标题/URL/授权）、`set_background`（src 或 url，可 dim/applyAll）

### 测试
- 新增 `test/background.test.js`（5 项）：校验、撤销、应用到所有页、工程往返、渲染
- 新增 `tools/e2e-background.mjs`（8 项）：菜单、文件导入、清除、应用全部、搜索弹层（fetch 桩）
- 全量：19 组单测 + 31 套 e2e + 5 套探索，0 失败

### 说明
- 当前沙箱只放行模型接口，Openverse/Wikimedia 连不上；搜图接口已实现，UI 用桩验证，
  本机联网运行时可直接用。连不上时会明确提示「搜图服务不可用」

## v0.0.42 — 2026-11-29

### 交互
- **中间区域直接拖**：不再只靠左上握把；编辑文字时按住块中间拖也能移动，且不丢文字
- **右键菜单**：
  - 块上：复制块 / 删除块 / ＋文本块 / ＋图片块 / ＋分隔线 / 复制本页 / 删除本页
  - 空白处：插入块、复制/删除本页
  - Esc 或点外面关闭
- **底部对话入口改成对话样式**：圆角面板 +「对话」标签 + 只读输入框 +「展开」按钮；
  点击任意位置直接打开对话覆盖层（带历史），不再是可打字的窄条

### 测试
- 新增 `tools/e2e-interact.mjs`（9 项）：只读入口、点击开对话、中间拖动、右键插入/删除、Esc 关菜单
- 全量：18 组单测 + 29 套 e2e + 5 套探索，0 失败

## v0.0.41 — 2026-11-29

### 新增：图片填充方式（裁切 / 拉伸 / 适应）
- 图位渲染支持 `media.fit`：`cover`（裁切）、`fill`（拉伸铺满）、`contain`（完整显示留边）
- 单页工具栏出现「图片：裁切 / 拉伸 / 适应」下拉，切换即时生效
- DOM / SVG / Canvas（截图、视觉自检）/ pptx 导出四处一致
- 导出：
  - 裁切：先按框比例裁好再嵌入（修掉"竖图被 PowerPoint 拉扁"）
  - 拉伸：原图直接按框尺寸放入（PowerPoint 里就是拉伸）
  - 适应：`sizing: contain` 等比放进框内

### 修复
- **导出的图片被拉伸变形**：pptxgenjs 对 data URI 算不出 cover 裁切，`srcRect` 全 0 → PowerPoint 拉伸。
  改为导出前自己裁切（1024 宽，按框比例），实测竖图 400×800 → 导出内 1024×576，比例 16:9

### 测试
- 新增 `tools/e2e-imagefit.mjs`（6 项）：三种模式切换、拉伸导出不裁切
- 新增 `tools/e2e-portrait.mjs`（3 项）：竖图预览 cover、导出内图片 16:9
- 全量：18 组单测 + 28 套 e2e + 5 套探索，0 失败

## v0.0.40 — 2026-11-29

### 新增：视觉自检（用 V4.1-Flash 的多模态能力看图）
- `deepseek-flash` 即 DeepSeek-V4.1-Flash，`input_modalities` 含 `image`，可直接吃截图
- 新增 `bundle/app/vision.js`：把页面 Canvas 渲染成 PNG → 以 `image_url` 发给模型 → 解析 `{ok, issues[]}`
- 三个入口：
  1. 单页工具栏「视觉检查」：看当前页并给出结论
  2. 工作 agent 工具 `review_page`：agent 可自己"看一眼"再改
  3. agent 任务结束自动看一眼**改动过的第一页**（只报问题，不打扰）
- 真实模型实测（故意写溢出的一页）：
  ```
  ok=false
  issues: ["大标题与正文文字严重重叠","正文多行文字相互叠压无法阅读",
           "顶部文字与标题重叠并被遮挡","下方存在大片空白区域"]
  ```
  正常页返回 `{"ok":true,"issues":[]}`

### 测试
- 新增 `tools/e2e-vision.mjs`（4 项）：按钮、结论、`__dsVision` 结构化返回
- 全量：18 组单测 + 26 套 e2e + 5 套探索，0 失败

### 更新边界
- F-82「改完先截图自检」现在成立（视觉判读，不再只靠几何估算）
- 视觉调用成本：每页一张图、一次请求；自动自检只查一页

## v0.0.39 — 2026-11-29

### 重构：agent loop 改用工具调用（和 DSH 同一套模式）
- 新增 `bundle/app/tools.js`：**一份工具定义（18 个）+ 一个执行器**，对话层与工作 agent 共用，不再各写一套
- `runAgentLoop` 重写：原生 function calling，最多 **12 步**，支持一轮多个工具调用
- 对话层 `chat-tools.js` 改为薄封装，复用同一执行器（`CHAT_TOOLS === TOOL_DEFS`）

### 修掉的问题
1. **协议分裂**：agent 不再要求"文字里塞 JSON"，纯文字回复直接当总结
2. **覆盖用户手改（F-42）**：任务执行期间用户手改过的页，agent 写入前会**跳过并说明**（单测覆盖）
3. **删页确认**：agent 调 `delete_page` 时停下（`needs_confirm` + `pendingAction`），由用户回复「确认」再执行
4. **未知工具**：立即停止并说明"工具不存在"，不再空转 12 步
5. **页号越界**：`write_page` 等直接报"第 N 页不存在（共 X 页）"，不再静默钳到最后一页
6. **自检**：任务结束返回 `validate` 结果（空页/溢出/缺备注），有 error 时在对话里提示
7. 步数上限 8 → 12；工具报错回灌给模型，可继续修正

### 测试
- `test/agent.test.js` 重写（9 项）：多工具、确认、手改保护、越界、上限、模型失败、done
- `tools/explore-agent-fail.mjs` 改为工具调用脚本：纯文字、未知工具、工具报错、网络错误、步数上限，0 问题
- 全量：18 组单测 + 25 套 e2e + 5 套探索，0 失败

### 仍存在的边界
- 截图 PNG 只在浏览器内可用（`__dsScreenshot`），in-app 无视觉模型，不能自动"看图"；自检靠 `validate`
- MCP/Executa 的 28 个工具是平台侧另一套命名（`deck_*`），与 app 内 18 个并存

## v0.0.38 — 2026-11-29

### 新增：打字时也能拖
- 每个块左上角新增**白色拖动握把**（悬停可见），按它拖 = 移动块，**编辑文字时也可用**，不会抢走输入焦点
- 拖动结束会先把正在输入的文字写回，再重排版面，**不会丢字**
- 右下角橙色手柄仍用于缩放

### 测试
- `e2e-addblock` 扩到 10 项：编辑中拖动、文字不丢、删除/撤销、导出含新文字
- 全量：18 组单测 + 25 套 e2e，0 失败

## v0.0.37 — 2026-11-29

### 新增：新增 / 删除块（人可以直接排版）
- 单页工具栏新增「＋文本」「＋图片」「＋线」「删除块」
- 新增文本块：`contenteditable` 直接输入，失焦写回；可拖动/缩放
- 新增图片块：点击打开选图，走原有压缩链路
- 新增分隔线块：强调/分隔用
- 单击块选中（给删除用），不重渲染以免破坏双击编辑；`删除块` 未选中时禁用
- 删除块可撤销；在自动布局上操作时会先冻结布局，撤销回到自动布局
- 新操作：`add_block` / `insert_block` / `delete_block`（都有逆操作）
- 自定义文本走 `blockText()`：DOM / SVG / Canvas / pptx 导出四处一致

### 测试
- `test/blocks.test.js` 扩到 10 项：add_block 撤销、delete_block 原位恢复、blockText 优先
- 新增 `tools/e2e-addblock.mjs`（9 项）：加文本/图片/线、拖动、改字、选中删除、撤销、导出含新文字
- 全量：18 组单测 + 25 套 e2e，0 失败

## v0.0.36 — 2026-11-29

### 新增：版本快照（看得见的"保存"）
- 顶栏「版本」：保存当前版本、列表（时间 / 页数 / 标签）、一键恢复
- 版本存在工程里：`versions/01-<id>.json`，左栏文件树可见、可读
- 恢复是**可撤销操作**（Ctrl+Z 退回恢复前）；最多保留 5 个版本
- 版本包含：标题、主题、每页文字/布局/备注、块几何（不含图片二进制，图片按页 id 保留）
- 刷新后版本仍在（随工程持久化）

### 关于保存的模型（写清楚）
- **编辑即自动保存**：每次操作写工程文件并提示「保存中… → 已保存 HH:MM」
- **「版本」= 手动检查点**：用于"改坏了想回去"，不是每次编辑都存
- 两者区别：自动保存是当前状态；版本是历史快照

### 测试
- 新增 `test/versions.test.js`（5 项）：上限 5、恢复可撤销、删页恢复、版本文件读写、块几何
- 新增 `tools/e2e-versions.mjs`（9 项）：弹层、保存、versions/ 文件、恢复、撤销、刷新
- 全量：18 组单测 + 24 套 e2e，0 失败

## v0.0.35 — 2026-11-29

### 改：块直接拖，不再需要"排版模式"
- 单页里**鼠标移到块上就出虚线框和橙色手柄**，按住块拖 = 改位置，拖右下角 = 改尺寸
- 去掉「排版」开关；首次拖动自动把自动布局冻结成 blocks，**一次撤销**退回自动布局
- 新增「重置版式」按钮（仅在页面有冻结布局时出现），一键恢复自动排版，可撤销
- 拖动与编辑共存：移动超过 4px 才算拖动，双击仍进入文字编辑；编辑中不触发拖动

### 测试
- `e2e-blocks` 重写（9 项）：直接拖动改坐标、手柄改尺寸、撤销两层、导出 pptx 几何、重置版式、Esc 回看板
- `e2e-dblclick` / `e2e-edit` / `e2e-image` 全部仍绿（拖动不抢双击）
- 全量：17 组单测 + 23 套 e2e，0 失败

## v0.0.34 — 2026-11-29

### 右栏只放 PPT：对话历史从右栏移除
- 右栏不再有"对话"面板，页面缩略图**占满整个右栏高度**
- 对话只存在于覆盖层（点右下竖条 / 点底部输入框 / Ctrl+J 打开）
- 保留一个隐藏的 `#chatLog` 镜像节点（不显示、不占位），兼容旧逻辑与测试

### 点底部输入框 = 立刻弹出对话历史
- 点击/聚焦底部输入框直接打开对话覆盖层，焦点落到覆盖层输入框，草稿带过去
- 关闭对话时不再把焦点还给底部输入框（避免立刻又弹开）

### 图片意图：不再让模型说"我没能力"
- 本地路由识别"找图/配图/插图片"：
  - 没给链接 → 回复可操作方案并**直接打开图片选择器**（多选导入）
  - 给了链接 → 服务端抓图后放到指定页
- 新增 `POST /api/fetch-image`（开发服务器）：公网 http/https、挡内网 SSRF、≤90KB、只收图片
- 对话工具新增 `fetch_image`（模型可直接调）；抓图记录 `source` 并提示版权

### 兜底
- 工作 agent 遇到"模型不会工具格式/坏 JSON"且一步未执行时，**自动退回普通工具对话**，不再把"输出里没有 JSON"丢给用户

### 测试
- 新增 `tools/e2e-chat-image.mjs`（7 项）：点输入框开对话、找图回复、URL 抓图、来源记录
- `e2e-layout` 适配"右栏无对话"
- 全量：17 组单测 + 23 套 e2e，0 失败

## v0.0.33 — 2026-11-29

### 新增：Block 模型（页面 = 可移动的块）
- 新增 `bundle/core/blocks.js`：
  - `materialize(page, theme)`：把自动布局"冻结"成带坐标的块（英寸）
  - `getBlocks(page, theme)`：有 `page.blocks` 用冻结的，没有就回退自动布局（**向后兼容**）
  - `validateBlocks`：类型/数量/边界校验（≤30 块，不能出画布）
- 新操作 `set_blocks`（可撤销；`blocks:null` 表示恢复自动布局）
- 渲染链路统一走 `getBlocks`：**DOM / SVG / Canvas / pptx 导出**都吃同一份几何
- 工程文件往返保留 blocks（`pages/*.page.json` 里带 `blocks`）

### 新增：排版模式（移动 / 缩放块）
- 单页工具栏「排版」开关：进入时冻结布局，显示虚线框 + 右下角缩放手柄
- 拖动块改变位置、拖右下角改尺寸；松手写回 `set_blocks`（Ctrl+Z 可撤销）
- 排版模式下文字不可编辑（避免拖动时误触发输入）；退出后恢复双击编辑

### 新增：Esc 从单页回看板
- 单页里按 `Esc` → 回看板（并退出排版模式）；对话打开时 `Esc` 仍先关对话

### 测试
- 新增 `test/blocks.test.js`（7 项）：冻结、回退、校验、撤销、持久化、HTML/SVG 坐标
- 新增 `tools/e2e-blocks.mjs`（9 项）：排版模式、拖动改坐标、撤销、**导出 pptx 采用新坐标**、Esc 回看板
- 全量：17 组单测 + 22 套 e2e，0 失败

## v0.0.32 — 2026-11-29

### 新增：版权提示与来源追踪
- `media.source`：网络图片记录来源 URL（本地导入不带）
- `deck_fetch_image` 返回 `notice`："图片来自网络：请确认你有权使用（版权/授权），并保留来源"
- 图位 HTML 的 `title` 显示「来源：URL（网络图片，请确认版权）」，悬停可见
- 文件树里网络素材标「网络图」
- 本地导入素材的提示追加："请确认你拥有这些图片的使用权（版权）"
- README 增加「图片与版权」小节（含 SSRF/体积限制说明）

### 测试
- `test/tools.test.js` 断言来源写进页面数据、返回带版权提示
- `test/render.test.js` 断言网络图在 HTML 里带来源与版权提示（10 项）
- 全量：16 组单测 + 21 套 e2e，0 失败

## v0.0.31 — 2026-11-29

### 新增：多媒体素材（人导入 → 素材库 → 分配到页）
- 顶栏「图片」按钮：**多选**导入，逐张压缩（先降质量、再缩尺寸，≤88KB）
- 未分配的图存进工程 `assets/<id>.jpg`（`session.assets`），左栏文件树可见
- 点素材 → **分配到当前页**；分配后它变成"挂在页上的图片文件"（`assets/<pageId>.jpg`），素材库少一张
- 刷新后素材与已用图片都在（工程文件持久化）

### 新增：AI 抓图工具（MCP/Executa）
- `deck_fetch_image {sessionId, pageIndex, url}`：**服务端下载**图片并放到某页
  - 只允许公网 `http/https`，挡内网/回环（SSRF）；超时 15s；>5MB 拒绝；非图片拒绝；>90KB 拒绝并提示先压缩
- `deck_attach_image {sessionId, pageIndex, dataBase64, mime}`：agent 自己拿到 base64 时用
- 说明：浏览器内的 app/agent 受 CSP 限制不能跨域抓图，**抓图必须走 MCP/Executa 侧**；平台 agent 也可以先 `web_fetch` 拿 URL 再调 `deck_fetch_image`

### 测试
- `test/tools.test.js` 扩到 11 项：attach/fetch、内网拦截、非图片拒绝
- 新增 `tools/e2e-assets.mjs`（6 项）：多选导入、素材库、分配到页、刷新后持久化
- 全量：16 组单测 + 21 套 e2e，0 失败

## v0.0.30 — 2026-11-29

### 重构：对话改用原生工具调用（function calling）
修掉真实环境里最常见的故障：**「出错了：输出里没有 JSON」**——之前要求模型把动作塞进文字 JSON 里，模型一自然回话就报错，而且错误占满对话。

- 新增 `bundle/app/chat-tools.js`：6 个工具（`rewrite_page` / `update_field` / `add_page` / `delete_page` / `set_theme` / `create_deck`）
- 流程：模型调工具 → 工具结果回灌 → 模型给出**自然语言回复**；不再要求 JSON
- 破坏性工具（删页）默认拒绝执行，会回灌"需要用户确认"让模型去问
- 兜底：模型只回文字也能正常显示（`chatOnce` 解析失败不再抛错）；旧版 JSON 格式仍能识别
- 打通工具透传：`platform.js` → `tools/serve.mjs` → 上游；`anna.llm` 不支持工具时自动退化为纯文本回复

### 实测
- 假上游：工具调用链 10/10（含"纯文字回复不报错"）
- 真模型（deepseek-flash）：`把第 2 页的结论改短一点，只留一句判断`
  → 回复「第 2 页的结论已压缩成一句话，只留一个核心判断。」，`lead` 实际变为「规模创纪录，变化在体系」，**无 JSON 报错**

### 测试
- 新增 `test/chat-tools.test.js`（9 项）：工具定义、改字段/插页/换主题、删除需确认、create_deck 回调、工具循环、纯文字回复、工具失败回灌
- 全量：16 组单测 + 20 套 e2e，0 失败

## v0.0.29 — 2026-11-29

### 新增：第二组冲突测试（`tools/e2e-conflict2.mjs`，8 项）
- 导入与导出同时进行：都完成、状态一致、不卡死
- 覆盖层开着按 Ctrl+Z：能撤销，覆盖层不关
- 连续给多页放图：触发 220KB 容量提示（实测 254KB，Anna 上限 256KB）
- agent 跑到一半用户手改同一页：状态一致、无异常（**已知缺口**：agent 会覆盖手改，`deck_diff` 未接）
- 双标签页打开同一工程：最后写赢（**已知缺口**：另一标签的改动会丢，属 last-write-wins）

### 修复
- **大图上传直接失败**：`compressImage` 原来只降质量不降尺寸，高熵大图压到 291KB 就报"太大"。
  现在先降质量、再逐级缩小尺寸（1280→300），实测 2.32MB 噪声图 → 84KB，可正常放入

### 测试
- 全量：15 组单测 + 20 套 e2e（新增 conflict2），0 失败

## v0.0.28 — 2026-11-29

### 新增：组件互操作综合测试（`tools/e2e-conflict.mjs`，23 项）
把各功能交叉叠加，验证不变量：
- 五处计数一致：**页数 = 看板卡片 = 大纲行 = 缩略图 = pages/ 文件数**
- 覆盖层开着时：文件树改名、换主题、切工程、导入、导出，均不破坏一致性，覆盖层不丢
- 覆盖层与右栏消息始终镜像一致（含切工程后）
- 图片上传 → 复制工程（图片跟着走）→ 导出（pptx 里内嵌图片）
- 事务 + 单步混合撤销顺序：第一次退单步，第二次退 agent 事务
- 刷新后：页数、工程数、文件树、对话记录都在

### 修复
- **切工程后覆盖层消息与右栏不一致（7 vs 3）**：`renderChat` 只清了右栏，覆盖层在累积；改为同时清空两处

### 测试
- 全量：15 组单测 + 19 套 e2e + 5 套探索，0 失败

## v0.0.27 — 2026-11-29

### 新增：破坏性操作确认（验收 F-45）
- 统一"两步确认"：按钮第一次点变「确认?」，**3 秒内再点**才执行
  - 看板卡片删除、幻灯片工具栏删除、文件树删除、工程删除
- 对话里说"删掉第 N 页"不再直接删：先回「要删除第 N 页吗？回复确认执行，取消放弃」，只有回复「确认」才执行；对话里也可回复「取消」

### 新增：工程级操作（验收 F-03）
- 工程行悬停出现 `✎ 重命名` / `⧉ 复制一份` / `✕ 删除`
- 重命名：行内输入，回车提交
- 复制：页、图片、主题、备注全带走，标题加「副本」
- 删除：两步确认；删除当前工程后自动切到别的工程（全删光则建一个空工程）；库级操作不可撤销（与产品定义一致）

### 测试
- `e2e-workspace` 扩到 15 项：重命名/复制/删除工程、对话删页先确认再执行
- `e2e-edit` / `e2e-editor` 适配两步确认
- 全量：15 组单测 + 18 套 e2e + 5 套探索，0 失败

### P0 剩余
- `deck_screenshot` 出 PNG（现在返回 SVG）+ agent 改完自检
- 动工前接 `deck_diff`、回复带 diff 摘要

## v0.0.26 — 2026-11-29

### 新增：事务撤销（验收 F-70）
- core 增加 `beginTransaction` / `commitTransaction` / `rollbackTransaction`
  - 事务内的多步操作只占 **一条** 撤销记录；一次 Ctrl+Z 全退，一次重做全上
  - 单步事务自动退化成普通撤销；空事务不留记录；回滚不污染撤销栈
- 接入点：
  - 对话产生的多步动作（`runActions`）合成一次撤销，并提示"本次 N 处改动"
  - 工作 agent 的整个多步任务合成一次撤销（"共执行 3 步（2 处改动），Ctrl+Z 一次全部撤销"）

### 修复
- **撤销删除页会换页 id**：`delete_page` 的逆操作改用 `keepId`，恢复同一页 id，避免文件/图片引用断开

### 测试
- 新增 `test/txn.test.js`（5 项）：多步一次全退/全上、单步退化、空事务、回滚、失败混入
- `e2e-agent` 增加"一次撤销退回 agent 全部改动"断言（8 项）
- 全量：15 组单测 + 18 套 e2e，0 失败

## v0.0.25 — 2026-11-29

### 新增：给人用的编辑能力
**页面工具栏（进入单页时出现）**
- 版式切换：封面 / 要点 / 左图 / 右图 / 两栏（按钮高亮同步）
- 备注编辑器：展开输入，失焦写回
- 复制这一页 / 删除这一页
- 有图时出现「移除图片」

**文件树操作**
- 文件区「＋」新建一页（插在当前页后面）
- 页文件悬停出现 `✎ 重命名`（行内输入框，回车提交）/ `✕ 删除`
- 点击页文件仍可跳转；`assets/` 点击跳到挂图页

**保存状态**
- 顶栏显示「保存中…」→「已保存 HH:MM」

### 测试
- 新增 `tools/e2e-editor.mjs`（13 项）：工具栏、版式、备注、复制/删除、文件树新建/重命名/删除、保存状态
- 全量：14 组单测 + 18 套 e2e，0 失败

## v0.0.24 — 2026-11-29

### 新增：编辑 PPT 与文件系统的工具（MCP/Executa 从 18 → 26）
**编辑类**
- `deck_set_title`：改稿名
- `deck_duplicate_page`：复制某页并插到它后面
- `deck_set_layout`：改版式（text-only / left-image / right-image / two-col / hero）
- `deck_set_image`：设图，支持 `src`（data URI）或 `path`（服务端读本地文件转 base64，>90KB 拒绝）
- `deck_export_pptx`：把当前内容**真的写成 .pptx 文件**（默认 `./exports/<标题>.pptx`，返回路径/字节数/页数）

**工程文件类**
- `deck_files`：列出工程文件（deck.json / outline.md / pages/ / assets/ / exports/）
- `deck_read_file`：读文件内容（图片只返回大小）
- `deck_write_file`：按文件写页（title/lead/bullets/notes）或 `deck.json`（title/theme）；非 pages/* 与 deck.json 一律拒绝

**app 内工作 agent** 同步补了 `duplicate_page` / `set_layout` / `set_image`

### 测试
- 新增 `test/tools.test.js`（8 项）：改标题、复制页、改版式、设图与超限拒绝、文件读写与路径限制、导出落盘
- 全量：14 组单测 + 17 套 e2e，0 失败

## v0.0.23 — 2026-11-29

### 落地：对话层（可随时召唤、盖住画布大部分）
- 画布右侧竖条「对话」按钮（垂直居中），点开 → 面板盖住画布 **88%**，四周留边 + 背景暗化，明确"底下是看板"
- **点面板外 / `Esc` / 顶栏「收起」→ 收回成竖条**；`Ctrl+J` 随时召唤 / 收起
- 草稿在"底部输入条"和"面板输入框"之间**双向携带**
- 消息两处镜像（面板 + 右栏），新增未读点；一个句柄同时更新两份（修掉"进度只更新一份"的镜像 bug）
- 右栏"页面"标题从主题名改为 **页面 N 页**

### 测试
- 新增 `tools/e2e-chat-overlay.mjs`（14 项）：默认态、88% 覆盖、留边、草稿、两处镜像、点外部收起、Ctrl+J、Esc、未读点
- 全量回归：17 套 e2e + 5 套探索 + 13 组单测，0 失败

## v0.0.22 — 2026-11-29

### 架构补全：工程 = 一个目录，目录里是文件
- 新增 `bundle/core/project.js`：会话 ⇄ 工程文件的双向映射
  ```
  deck.json                 元信息（标题 / 主题 / 页序 / 版本）
  outline.md                结构大纲（派生，只读）
  pages/01-封面.<id>.page.json   每页内容
  assets/<pageId>.jpg       图片（从 data URI 拆成独立文件）
  exports/<name>.pptx       导出产物（记录归档）
  ```
- 存储改为按工程存（`ds.project.<id>.v1` 里是文件 map）；旧的整块 deck JSON 仍可读入（迁移）
- 左栏改成：**工作区 → 工程 → 文件树（可滚动）→ 大纲**
  - 点页文件 → 跳到那一页；点图片 → 跳到挂着它的页；点 deck.json / outline.md / exports/* → 说明
- 导出成功后 `exports/<文件>` 出现在工程里；工程体积估算，超过 220KB 提示接近 Anna 256KB 上限
- 工作 agent 新增**文件级工具**：`list_files` / `read_file` / `write_page_file`（agent 可以像读工程一样逐文件读写）

### 测试
- 新增 `test/project.test.js`（6 项）：会话⇄文件往返、页序以 deck.json 为准、文件树分组、体积、页文件校验
- agent 13 项（含文件工具）；e2e-layout 14 项（文件树 + 导出后 exports/ 出现）

### 还没做
- 导入 pptx 仍**不抽取图片**（assets/ 只在应用内选图时产生）
- 没有"文件编辑器"（点 .page.json 不能直接改原始 JSON，编辑走看板/agent）
- 没有真实文件系统：文件存在应用存储里，导出的 .pptx 是唯一落到用户磁盘的产物
- 文件名/删除等文件操作还没有

## v0.0.21 — 2026-11-29

### 布局重构（VSCode / DSH 风格）
- **左栏**：工作区 → **文件树**（演示稿 `▤ 标题 / 页数`、导出文件 `⇩ 文件名`）→ 大纲
- **中栏**：看板 / 幻灯片 + **输入框固定在底部居中**（像 DSH 的 composer，宽 ≤760px）
- **右栏**：**页面缩略图**（两列 16:9）+ 对话记录
- 导出记录持久化（`ds.exports.v1`，最多 20 条），刷新后左栏仍能看到导出过的文件

### 修复
- 缩略图被 flex 压缩成 42px 高（`aspect-ratio` 被 `flex-shrink` 干掉）：加 `flex: 0 0 auto`
- 缩略图缩放用的是旧容器宽度：布局后再按实际宽度重算（`fitThumbs`）

### 测试
- `tools/e2e-layout.mjs`（14 项）：三栏存在、输入框居中贴底、缩略图/对话位置、1024 宽不溢出、导出后文件树出现文件

## v0.0.20 — 2026-11-29

### 新增（看板 = 真实版式）
- 看板卡片不再显示"文字摘要"，而是**这一页 16:9 的真实渲染**（共用 `renderSlideHTML` 与 `layouts.js` 几何）
- 卡片最小宽度提到 360px，缩略图按卡片宽度自动缩放；备注显示在缩略图下方
- 双击卡片 → 进入幻灯片视图；在幻灯片里**双击任意文本字段就地改**（标题/结论/要点），点图位换图

### 新增（图片 / 多媒体）
- `media.src` 支持 `data:image/…` base64（schema 校验：必须 data URI、≤90KB）
- 选图 → `compressImage`（最长边 1280、JPEG 0.72 起步，逐步降质到 ≤88KB）→ 写回 `update_block media`
- 四端渲染：DOM `<img>`（看板/幻灯片）、SVG `<image>`、Canvas `cover` 绘制、pptx `addImage`（导出内嵌）
- 测试：`tools/e2e-image.mjs` 11 项（选图 → 压缩 → 显示 → 导出 pptx 里有 media part）
- 测试图生成器：`tools/make-image.mjs`（纯 Node 写 PNG，不依赖图像库）

### 测试
- 单元 99、端到端 120、探索 38

### 已知限制
- 导入 `.pptx` 仍**不导入图片**（只导文字）；导出时图片会内嵌
- 单图 ≤90KB（受 Anna 单值存储 256KB 限制），一张稿放多图的总体积需要留意

## v0.0.19 — 2026-11-29

按上一轮清单继续探索"大文件 / 加密 / 超页数 / 窄桌面"：

### 修复
- **70 页的稿子整份导入失败**（"最多 60 页"）：改为截断到 60 页并继续导入，
  提示写明"原文 70 页，超出 60 页上限已截断"。UI 与 `deck_import_pptx` 工具同步。
- **1024 宽顶栏过挤**：窄屏隐藏与左栏项目列表重复的顶栏下拉、缩小徽标；
  三栏改为 `210 / 1fr / 300`，看板卡片从 397px 回到 463px。

### 验证（无代码改动，确认行为正确）
- 加密/非 zip 文件（OLE 头）：306ms 失败，提示"不是有效的 zip/pptx"
- 20MB 垃圾文件：303ms 失败，不卡死
- 导入 60 页后渲染正常，无横向溢出（`scrollWidth === innerWidth`）

### 新增
- `tools/explore-io2.mjs`（7 项）：加密头 / 20MB / 70 页 / 1024 宽三栏与卡片宽度

## v0.0.18 — 2026-11-29

继续按"真实点击"探索导入/导出与 agent 失败路径，修掉 3 个问题：

### 修复
- **agent 失败时总结永远是"达到步数上限"**：坏 JSON、未知工具、工具报错、模型调用失败全都报成步数上限。
  现在循环记录 `stopReason` 并给出对应说明（"模型输出不合法…稿子没有改动" / "工具「rm_rf」不存在" / "「write_page」失败：第 99 页不存在" / "模型调用失败：boom"）。
- **空稿导出会产出一个 39KB 的空 pptx**：改为明确拒绝并提示"先让 agent 生成或加一页"。
- **`write_page` 报错用内部下标**（"页不存在: 98"）：改为面向用户的"第 99 页不存在（共 6 页）"。

### 新增（探索测试）
- `tools/explore-io.mjs`（6 项）：空稿导出、坏文件导入、正常导入、导入后切项目、连点导出、生成中导出
- `tools/explore-agent-fail.mjs`（6 项）：坏 JSON / 未知工具 / 工具报错 / 中途网络错误 / 步数上限
- agent 单测补到 12 项（四种失败原因各一条）

## v0.0.17 — 2026-11-29

真鼠标探索测试（`tools/explore.mjs` / `tools/explore-traps.mjs`）点出来 8 个真问题，全部修复：

### 修复（"进得去出不来"）
- **折叠左栏后展开按钮被一起隐藏**：按钮在 `ws-wrap` 里，`display:none` 后尺寸 0×0，再也点不回来。
  现在按钮放在左栏顶部独立的 `.rail-head`，永远可见可点。
- **点「＋工作区」弹原生 `prompt` 卡死页面**（无头/沙箱环境直接阻塞渲染）。改成左栏内联输入：回车创建、Esc 取消。
- **模型请求没有超时**：上游挂起时 `busy` 永久为真、输入框看起来"死了"。本地客户端加 60 秒超时并给出可读错误。

### 修复（越点越乱）
- **空项目里说主题会再建一个项目**，原空项目永远留在列表。现在就地开工（新增 core `set_title` op）。
- **新建工作区被创建两次**：Enter 提交后 blur 又提交一次。加了一次性提交守卫。
- **请求飞行中切项目**：回来的动作会落到新项目上。加会话守卫，切走后丢弃动作并提示。
- **生成中切项目**：取消生成，并清掉还没生成出任何页的空稿，避免残留空项目。
- **`?fresh=1` 覆盖显式 `?mode=step` / `?view=slides`**：重置时保留显式 URL 参数。

### 新增
- `tools/explore.mjs`（14 项）与 `tools/explore-traps.mjs`（5 项）：真实鼠标点击的探索测试，专查"卡住 / 退不出来 / 串稿"
- core 新增 `set_title` 操作（可撤销）

## v0.0.16 — 2026-11-29

### 新增（工作 agent 循环）
- `bundle/app/agent.js`：app 内的"计划 → 调工具 → 观察 → 继续"循环，最多 8 步
- 11 个工具（都直接作用于当前稿、可撤销）：
  `get_state` / `get_page` / `set_outline` / `write_page` / `rewrite_page` /
  `update_field` / `add_page` / `delete_page` / `set_theme` / `validate` / `done`
- 触发：对话里出现「整份 / 每页 / 逐页 / 整体 / 批量 / 从头」，或用 `window.__dsAgent(goal)` 直接调
- 每一步都在聊天里留痕（第 N 步 + 工具返回摘要），结束给总结与步数

### 实测
- 真模型（flash）：4 步 / 3.5 秒完成"把第 1 页写成封面"——get_state → write_page → validate → done
- 截图：[docs/screenshots/agent-loop.png](docs/screenshots/agent-loop.png)

### 测试
- 单元 95（新增 agent 10）、端到端 105（新增 e2e-agent 7）

## v0.0.15 — 2026-11-29

### 新增（仿 DSH 的信息架构）
- 左栏改成三层：**工作区 → 项目 → 大纲/页面**，中间才是 PPT 看板，右边对话
- 工作区可新建（`＋`）；项目可新建（`＋`）并在工作区间归属；切换项目恢复该稿的对话
- 结构与归属持久化（`ds.workspaces.v1`），刷新后还在

### 新增（本地指令路由，性能）
- `bundle/app/router.js`：常见指令不再调模型，直接执行
  - 换主题 / 改第 N 页标题·结论·备注 / 加页 / 删页 / 重写成两栏
  - 实测**约 120ms** 回话（模型路径约 1–3s，省一次调用）
- 兜底逻辑不变：匹配不到才走对话模型

### 测试
- 单元 85（新增 router 8）、端到端 98（新增 e2e-workspace 9）

## v0.0.14 — 2026-11-29

### 新增（对话层）
- `bundle/app/chat.js`：模型每句话回一块文字（`reply`）+ 可选动作（`actions`），动作白名单：
  `rewrite_page` / `update_field` / `add_page` / `delete_page` / `set_theme` / `create_deck`
- 对话记录按稿子持久化（`ds.chat.<deckId>.v1`），刷新/切稿都还在
- **不再每句话新建 session**：只有空稿、或模型判定 `create_deck` 时才新建；其余动作只改当前稿（actor=agent，可撤销）

### 新增（增量渲染，去掉刷新感）
- `paintBoard` / `paintOutline` / `paintThumbs`：按页 hash 只替换变化的节点
- 验证：改一页后其他卡片/大纲行/缩略图**节点被复用**、看板滚动位置不变（e2e-noflicker 7/7）

### 修复
- 双击同时触发 click 判定与原生 dblclick → `beginEdit` 进两次、挂两个 blur 提交器，导致**一次编辑提交两条历史**，撤销只弹掉空提交
- `update_block` 值未变化时不再写历史
- 撤销/重做前先退出编辑态（否则正在编辑的卡片会被增量渲染跳过，出现"数据撤回、界面没变"）

### 测试
- 单元 77（新增 chat 6）、端到端 81（新增 e2e-chat 10、e2e-noflicker 7）

## v0.0.13 — 2026-11-29

### 修复
- **真鼠标双击无法编辑**：第一次点击触发选中重渲染，DOM 节点被替换后浏览器不再补发 `dblclick`。
  改为在 `click` 里自己做双击判定（同一字段 420ms 内二次点击），并在 `select` 时对同一页提前返回、不再重渲染。
  旧的合成 `dblclick` 测试绕过了这条路径，因此一直"通过"——已补真实鼠标事件的 e2e。

### 新增
- 左栏大纲**可收起**：折叠到 62px 只留页码，给看板让出宽度；状态持久化（`?rail=min` 可直接进折叠态）
- `tools/e2e-dblclick.mjs`：用 CDP `Input.dispatchMouseEvent` 走真实"点选 → 双击 → 输入 → 回车 → 撤销"路径（7 项）

## 未发布

- 默认模型切换为 **`deepseek-flash`**（`tools/serve.mjs` 的 `LLM_MODEL`，缺省值一直是 flash）；8791 真模型服务已改用 flash 复测：8 页生成 6/6 通过，截图更新为 flash 产出。需要更强内容时设 `LLM_MODEL=deepseek-v4-pro` 即可。

## v0.0.12 — 2026-11-29

### 新增（M4 闭环：让 agent/用户都能"看"）
- `bundle/core/render-svg.js`：页面 → **SVG**（纯字符串，浏览器/Node 通用），带中文折行与避头尾
- `bundle/app/canvas-render.js`：页面 → **Canvas PNG**（1280×720），卡片上的「⇩」一键导出
- `deck_screenshot` 工具（第 18 个）：返回单页 SVG，供 agent 核对版式
- `inspect()` 增加**溢出检测**：`deriveBlocks` 带出未截断的内容高度，超出框高报 `overflow`
- 测试：render 7 / tool-screenshot 3 / e2e-png 9

### 修复
- 图位块的内容高度用错宽度（`contentW` → 文本列宽）
- 开头引号被折到下一行（避头尾规则补 ASCII 引号）
- 开发服务器加 `Cache-Control: no-store`，避免改完 JS 仍加载旧模块

### 证据
- [docs/screenshots/canvas-png.png](docs/screenshots/canvas-png.png)：Canvas 导出的封面页

## v0.0.11 — 2026-11-29

### 新增
- **主题色板**（顶栏三色点）：一键换母版，存量页同步、落盘
- **卡片操作**：悬停/选中出现「复制 / 删除」，都走 ops 可撤销；删到只剩一页会拒绝并提示
- **空状态**：没有页时显示引导（"在右边说一句主题"）
- 撤销按钮在无历史时禁用
- core `newPage` 支持 `written`，复制页保留"已写内容"状态
- `tools/e2e-edit.mjs`：换主题 / 复制 / 删除 / 撤销 / 最后一页保护，9 项

### 测试
- 单元 61 + 端到端 56 = **117**

## v0.0.10 — 2026-11-29

### 新增
- **意图通道**（Anna 主 agent → 窗口）：`platform.onIntent` 订阅 `entry_payload`
  - `{ action: "create_deck", topic }` → 起一份新稿
  - `{ action: "edit_page", page, instruction }` → 只重写那一页（走 ops，可 Ctrl+Z）
  - `{ action: "restyle", theme }` → 换主题
  - 本地平台把入口挂到 `window.__dsIntent`，便于开发与测试直接投递
- `prompts.buildRevisePrompt` + `pipeline.revisePage`：改稿只改单页，带风格锚
- 本地开发也接了这条通道，`tools/e2e-intent.mjs` 8 项断言

### 发布准备
- Logo：[`docs/branding/logo-512.png`](docs/branding/logo-512.png)（512×512，平台自动裁 256）
- 截图：看板 / 幻灯片 / 真模型生成结果
- 商店文案写进 `app.json`（name/slug/tagline/description/category）
- 发布清单：[`docs/release.md`](docs/release.md)，含命令、自检、已知限制
- `anna-app apps publish --dry-run` 已验证到 **"no PAT on disk"**（项目结构、manifest、元数据均合法）

### 测试
- 单元 61、端到端 47（含 intent 8）

## v0.0.9 — 2026-11-29

### 新增
- **平台适配层** `bundle/app/platform.js`：`llm / storage / files / window` 四件套
  - 本地：`/api/complete` + `localStorage` + `<a download>`
  - Anna：`anna.llm.complete` + `anna.storage.*` + `files.upload_init → PUT → finalize → download`
  - 用 `?wid=` 判断是否在 Anna iframe 里，避免本地每次探测都请求 404 的 SDK
- `storage.js` 改为异步、走适配层（Anna 侧就是平台存储）
- `manifest.json` 清理：`required_executas: []`（不再被 gate）、view 尺寸 1200×800、`system_prompt_addendum` 写入意图协议
- `test/platform.test.js`：用假 Anna 对象断言调用的是宿主 API（5 项）

### 验证
- `anna-app validate --strict` → `✓ validate passed`
- **真宿主验证**（`anna-app dev --no-llm`）：bundle 在 Anna iframe 里 `platform=anna`，6 页正常渲染；
  RPC 日志可见 `storage.get ds.library.v1 → value:null`、`storage.set ds.deck… → ok`，且页面 `localStorage` 为空
  → 证明写入走的是 `anna.storage` 而不是本地存储。证据：[docs/screenshots/anna-harness.png](docs/screenshots/anna-harness.png)
- 回归：smoke 10 / gen 6 / export 6 / persist 6 / import 5 / step 6 全绿

### 已知限制
- harness 的 `legacy` 存储后端是 **per-window**：刷新 iframe 会拿到新 `wid`，数据读不到（因此重新落到演示稿）。
  线上 Anna 的 `storage` 按 app+user 持久化，需在真实账号里确认一次。

## v0.0.8 — 2026-11-29

### 新增
- `tools/e2e-step.mjs`：逐步模式的闸门验证——出大纲后**必须**停下等确认，确认前零正文，确认后才逐页写

### 验证
- 逐步模式 6/6：`?mode=step` 生效 → 4 页结构 → 0 条正文 → 点「确认大纲」→ 3 条要点 + 完成提示

## v0.0.7 — 2026-11-29

### 新增
- **导入 `.pptx`**：顶栏「导入」→ 选文件 → 解析成页面（只导文字，超限截断并提示）
- `core/pptx.js` 改为**浏览器可用**：用 `DecompressionStream('deflate-raw')` 解压，去掉 `node:zlib` / `node:fs` 的静态依赖；解析因此变成异步
- 工具层支持异步 handler：MCP `tools/call` 与 Executa `invoke` 统一 await，stdio 循环等待结果
- `toPages()` 抽到 core，工具层与 UI 共用同一份映射
- `tools/e2e-import.mjs`：CDP `DOM.setFileInputFiles` 塞入 fixture → 断言 3 页

### 修复
- 导入把 `node:` 模块带进 bundle，浏览器整页崩（CORS 拒绝 `node:zlib`）
- `e2e-export` 未 await 异步解析导致读不到页数

### 证据
- 导入 e2e 5/5；回归 smoke 10/10、gen 6/6、export 6/6、persist 6/6
- 单测：core 17 / pptx 11 / diff 4 / layouts 9 / pipeline 10 / export 5

## v0.0.6 — 2026-11-29

### 新增
- **持久化**：索引 `ds.library.v1` + 每份文档 `ds.deck.<id>.v1`（与 Anna storage 同构，单值不膨胀）
- 启动恢复上次稿子；没有则建演示数据并落盘
- 顶栏文档下拉框：多份稿子之间切换
- 所有改动（编辑/排序/撤销/生成）自动落盘
- `tools/e2e-persist.mjs`：改字 → 刷新 → 内容仍在，6 项断言
- `?fresh=1` 参数：清空本地存储，保证 e2e 从干净状态开始

### 修复
- e2e 之间共用 localStorage 互相污染（改用 `fresh=1`）

### 证据
- 持久化 6/6：编辑 → 刷新仍在；索引与下拉框正常
- 回归：smoke 10/10、e2e-gen 6/6、e2e-export 6/6

## v0.0.5 — 2026-11-29

### 新增
- **导出 `.pptx`**：`bundle/app/export.js` 用 `layouts.js` 的同一份几何生成幻灯片（13.333×7.5）
  - 5 种版式 → 文本框/形状/图位空框；主题色进背景与文字
  - 备注写入 notesSlide；文件名清洗非法字符
- `bundle/vendor/pptxgen.bundle.js`（自托管，CSP 允许）
- 导出按钮接通，浏览器直接下载；`docs/samples/demo-deck.pptx` 可样例
- `tools/e2e-export.mjs`：真实浏览器点导出 → 文件落地 → 自家解析器校验
- 几何一致性测试：pptx 里的坐标（EMU）与字号必须等于 `layouts.js` 的值

### 修复
- `layouts.js` 的 `text()` 被误改导致语法破坏（已恢复并补 `roleText` 导出）

### 证据
- 导出：6 页 / 85KB，解析回来页数与文本一致，坐标误差 ≤ 2 EMU
- 测试：core 17 / pptx 11 / diff 4 / layouts 9 / pipeline 10 / export 5 / smoke 10 / e2e-gen 6 / e2e-export 6

## v0.0.4 — 2026-11-29

### 新增
- **生成管线接通**：聊天框输入主题 → `generateOutline`（结构）→ `fillPages`（逐页，并发 2）→ 画布实时出现
- `bundle/app/prompts.js`：提示构建（大纲/单页）+ JSON 容错解析 + 归一化（截断、非法版式兜底）
- `bundle/app/pipeline.js`：重试（坏 JSON 一次）、取消（停止按钮）、进度事件
- `bundle/app/llm.js`：有 Anna 运行时走 `anna.llm.complete`，否则走本地 `/api/complete`
- `tools/serve.mjs` 增加 `/api/health` 与 `/api/complete`（OpenAI 兼容，默认关思考）
- `tools/e2e-gen.mjs`：真实浏览器 + 模型，跑完"输入主题 → 生成 → 校验"
- `test/mock-upstream.js`：按提示类型返回大纲/正文的假上游（支持页数、延迟、坏 JSON）

### 修复
- 卡片墙丢失网格（`mountBoard` 把卡片塞进了容器而不是 `.board`）
- 顶栏标题与大纲页数不随生成更新

### 证据
- 截图：`docs/screenshots/generated.png`（mock 模型生成 4 页）
- 测试：core 17 / pptx 11 / diff 4 / layouts 9 / pipeline 10 / smoke 10 / e2e-gen 6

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
