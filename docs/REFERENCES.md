# 社区参考与借鉴清单（External Technical References）

> 记录在保留 Catstella 自身架构边界的前提下，从开源社区仓库调研并筛选出的可借鉴方案、词库资产与适配经验。任何代码或词条合入时，须同步在根目录 [NOTICE.md](../NOTICE.md) 按原仓库许可证保留署名致谢。

---

## 1. `3169657175/Antigravity-Chinese`（AGY Hub v1.4.7 · MIT License · 收录于 2026-11-28）

- **仓库地址**：https://github.com/3169657175/Antigravity-Chinese
- **许可证**：MIT License
- **调研基线**：AGY Hub `v1.4.7`（面向 Antigravity `2.34.0` Windows 客户端）

### ✅ 可借鉴与复用项

1. **增量汉化词库、动态正则模板与前端审计方案**（`app/patch-workbench/locales/zh-CN.json`、`docs/LOCALIZATION_ENGINE.md`、`app/patch-workbench/audit-localization.js`）
   - **增量词条补充**：`zh-CN.json` 内含 `schemaVersion: 1`、`messages` **3,230 条**。与 Catstella 当前 [zh-CN.json](../Antigravity-Dream-Skin/assets/localization/zh-CN.json)（5,418 条）交叉比对后，确认包含 **1,074 条**尚未收录的 Antigravity `2.32`–`2.34` 新增 UI 文案，例如：
     - 主页动态问候：`What can we get done today?`、`Hey there, what should we build today?`、`Welcome back. Where should we pick up?`、`Good to see you. What's next?`
     - 模型/额度与模式：`Gemini 4 Argon Weekly Limit`、`Fast Mode`、`Application Settings`、`Demoted`、`Change…`
     - 设置、Hooks、插件与语音错误提示：`Failed to read hooks.json:`、`Failed to write hooks.json:`、`Voice preview failed to play:`、`Failed to fetch available MCP servers:` 等
   - **动态正则模板（`templates`，35 条）与受限片段（`fragments`，11 条）**：带严格起止锚点的模板可直接启发 `localize.cjs` 的动态翻译规则，避免把 `of` 之类短词全局误替换：
     - 问候拼名：`^Hi (.+?), what can we get done today\?$` → `你好 $1，今天想一起完成什么？`
     - 数量/状态：`^(\d+) tools? enabled$`、`^(\d+) tools? available$`、`^Modified in\s+(\d+)\s+(?:projects?|项目列表|个项目)\.?$`
   - **只读前端资源审计思路**：`audit-localization.js` 通过定位客户端 `resources/bin/language_server.exe` 内嵌 ZIP 中的前端构建脚本（如 `main.js`）并配合 AST 上下文（`@babel/parser`）提取候选文案，只读且不触碰用户对话数据库、账号或令牌，适合作为后续追踪官方新版本漏译的自检手段。

2. **本机 Language Server 实时额度直连通道**（`app/antigravityLanguageServerQuota.js`、`app/antigravityQuotaBridge.js`）
   - 当官方客户端未开启 `--remote-debugging-port` 时，可通过发现本机 Language Server 的回环 HTTPS 端口与 `x-codeium-csrf-token`，直接 POST `/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`（请求体包含 `{ forceRefresh: true }` 或对应帧载荷）。
   - 解析以下 5 个额度桶的 `remainingFraction`（兼容区分 `0%` 与缺失字段）：
     - `gemini-weekly`
     - `gemini-5h`
     - `3p-weekly`
     - `3p-5h`
     - `gemini-argon-wtu-weekly`
   - **价值**：可作为 Catstella 未来“**免开启 CDP 也能读实时额度**”的备用 / 增强数据链路（现有 CDP 链路仍保留为首选与皮肤注入通道）。

3. **Antigravity 2.32–2.34 侧栏自适应与新版页面壁纸防遮挡思路**（`app/patch-workbench/runtime-rules.json`、`app/themeController.js`）
   - `runtime-rules.json` 记录了新版客户端侧栏宽度及外层 DOM 变化时的更宽松几何探测策略（放宽左边距 `x <= 8`、宽度 `180 .. min(420, innerWidth * 0.42)`、高度阈值并清理旧 `data-agy-sidebar-layer` 标记）。
   - 同时针对 2.32+ 新版主内容根节点、Automation（自动化）和 Customization（自定义功能）页面做了防实色背景遮挡壁纸的适配，可在后续适配官方升级时参考对照。

### ❌ 明确不采用项（Catstella 架构红线）

- `Antigravity-Chinese` 采用写入官方安装目录 `resources/app.asar` 与 `preload` 的离线重打包补丁模式（升级公式时需重打兼容包）。
- **Catstella 坚持零改写官方安装包 / `app.asar`、仅通过 CDP 与独立外观层无侵入挂载的路线**；因此仅借鉴其 MIT 词库、动态模板、只读资源审计、Language Server 额度协议及 CSS 适配经验，不引入其 ASAR 改写、代理网关与多账号切号模块。

---

## 2. 已合入社区参考索引

- **`antigravity-cn-community/Antigravity-Chinese-Localization`**（MIT License）
  - 仓库地址：https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization
  - 状态：已在 Desktop `v0.7.2` 筛选合入 2,900+ 词条至 [zh-CN.json](../Antigravity-Dream-Skin/assets/localization/zh-CN.json)（并维持 `Orchestrator` 原文、上下文感知 `New` / `NEW`），已于 [NOTICE.md](../NOTICE.md) 规范署名。
