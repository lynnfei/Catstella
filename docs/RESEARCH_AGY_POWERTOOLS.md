# Agy Powertools 技术调研与 Catstella 协同方案

> **调研日期**：2026-12-23  
> **调研对象**：[`WhiteBr1ck/agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools)（`v2.20.19` · `7,270 Stars` · 适配 Antigravity 2.33–2.43+）  
> **文档用途**：供项目评审与跨工具讨论使用（仅记录源码已核查事实与工程建议，不涉及生产代码变更）。

---

## 一、核心结论

- **同名区分**：Chrome Web Store 上存在一个闭源同名扩展 *Gemini PowerTools*，与本调研对象无关；本文全文仅针对开源的 `WhiteBr1ck/agy-powertools`（Antigravity 2.0 本地增强插件）。
- **许可证结论**：主仓库确认采用 **MIT License**（`Copyright (c) 2026 WhiteBr1ck and contributors`），主体代码及绝大部分组件均可按 MIT 合规借鉴或保留版权声明复用；唯一非 MIT 依赖为 Office 预览包内的 `docx-preview`（Apache-2.0），不引入该模块即无额外许可约束。
- **架构定位**：完全零侵入宿主（不修改 `app.asar` 与客户端二进制），采用官方插件目录 + 官方 Sidecar + `--remote-debugging-port=0` / `DevToolsActivePort` 只读挂载。
- **与 Catstella 的关系**：**高度互补、边界清晰**。建议猫星选择性吸收 4 项底层技术细节，并补齐双插件共存礼让机制；不向多账号、自动同意、外部子代理或免 TUN 代理方向扩展。

---

## 二、许可证与合规审计

已直接核查仓库根目录 `LICENSE`、`package.json` 及 `lib/vendor/NOTICE.txt`（2026-12-23）：

| 范围 | 许可证 | 说明与 Catstella 建议 |
| --- | --- | --- |
| 主体仓库源码（`lib/`、`sidecars/`、`scripts/`） | **MIT License** | 保留版权与许可声明即可合法借鉴或移植算法逻辑 |
| 日历交互（改编自 HextaUI、`react-day-picker`、`date-fns`） | **MIT License** | `lib/vendor/NOTICE.txt` 已明示归属 |
| 多语种界面字典（含 13 种语言及社区贡献） | **MIT License** | 部分巴西葡萄牙语词条署名 `Copyright (c) 2026 qqxpee` |
| Office 预览打包（`lib/office-preview-vendor.js`） | **Apache-2.0**（`docx-preview`）+ **MIT / zlib**（`JSZip`、`pako`） | 猫星无需 Office 预览能力，**跳过不引入** |

### 宿主零侵入核查
- 插件本体安装于 `~/.gemini/config/plugins/agy-powertools/`，数据隔离在 `~/.gemini/antigravity/plugin_data/agy-powertools/` 与 `~/.gemini/antigravity/sidecar_data/agy-powertools/`。
- `plugin.json`、`hooks.json`、`mcp_config.json`、`sidecars/inspector/sidecar.json` 均走 Antigravity 官方插件协议。
- CDP 连接沿用 `--remote-debugging-port=0` 与 `Antigravity/DevToolsActivePort`，不改写客户端安装包。

---

## 三、职责边界与明确不跟进项

| 能力 | 归属决策 | 原因 |
| --- | --- | --- |
| **免 TUN 本地代理** | **不跟进** | Antigravity 官方已修复 TUN 相关问题，无需猫星介入 |
| **多账号隔离与自动切号** | **交给 Powertools / Magpie** | 涉及系统凭据库与切号重启流，超出猫星轻量陪伴定位 |
| **自动同意（Auto Allow）** | **交给 Powertools / Magpie** | 属高风险工程自动化能力，与桌宠/皮肤核心无关 |
| **外部子代理（Codex / ACP）** | **交给 Powertools / Magpie** | 重型多 Agent 调度不属于猫星职责范围 |
| **Office 文档预览 / 网页转存** | **不跟进** | 偏 IDE 生产力工具，且涉及 Apache-2.0 打包依赖 |

> 猫星继续坚守核心定位：**首先是桌面宠物，其次是跨端个性化内容管理器**。

---

## 四、四大可借鉴技术细节（基于源码实测）

### 4.1 Antigravity 官方 Sidecar + 侧栏 Web UI 协议

**参考源码**：`sidecars/inspector/sidecar.json`、`sidecars/inspector/main.mjs`、`lib/sidecar-ui.mjs`

- **清单声明**（`sidecars/inspector/sidecar.json`）：
  - `"has_web_ui": true`
  - `"restart_policy": "always"`（宿主托管启停与保活）
  - `"ui_config.views": [{ "path": "/", "entrypoint": "SIDECAR_UI_ENTRYPOINT_AUX_PANE", "title": "Powertools" }]`
  - `"env": { "NODE_USE_ENV_PROXY": "0" }`（避免本地回环请求被系统代理劫持）
- **宿主通信与鉴权**（`lib/sidecar-ui.mjs`）：
  - 宿主通过环境变量注入 `ANTIGRAVITY_SIDECAR_WEB_PORT`、`ANTIGRAVITY_SIDECAR_UI_TOKEN` 与 `ANTIGRAVITY_APP_DATA_DIR`。
  - 侧车从 `<ANTIGRAVITY_APP_DATA_DIR>/lib/node_modules/sidecar_sdk/preload.js` 读取 SDK 注入前端。
  - HTTP 服务仅监听 `127.0.0.1:<port>`，对 API 请求使用 `crypto.timingSafeEqual` 恒定时间比对 `x-sidecar-token` 请求头或 `?token=` 查询参数。
  - 界面自动继承宿主 `--background`、`--foreground`、`--card`、`--border` 等语义变量与 `color-scheme: light dark`。
- **对 Catstella 的启发**：
  - 猫星 0.9.0 已跑通零 CDP 官方 `/theme` 插件适配；Powertools 实证了 `AUX_PANE` 侧栏 Web UI 也是一条成熟官方通道。
  - 未来可评估提供一个可选的**轻量侧栏管理/设置入口**（不替代当前 Tauri 独立桌宠本体，尤其适合开启 Mini Dock 模式的宿主内用户）。

### 4.2 额度校准、7 天匀速参考刻度与燃速曲线

**参考源码**：`lib/account-helpers.mjs`、`lib/quota.mjs`

1. **`weeklyPaceSummary`（7 天匀速参考刻度）**
   - 核心公式：
     - `expectedRemainingFraction = remainingMs / cycleDurationMs`（默认 `cycleDurationMs = 7d`，下限 1 天）
     - `deltaFraction = remainingFraction - expectedRemainingFraction`
   - 5 档节奏状态判定：
     - `untouched`：`remainingFraction >= 0.999`
     - `early`：`elapsedMs < 6h`（周期刚开启时抑制误报）
     - `fast`：`deltaFraction <= -0.10`（消耗落后匀速线 10% 以上）
     - `surplus`：`deltaFraction >= 0.05`（领先匀速线 5% 以上）
     - `steady`：其余匀速区间
   - 衍生直观指标：`dayIndex`（当前第 `X / 7` 天）、`dailyBudgetFraction`（剩余日均可用预算）、`projectedDaysLeft`（按当前日均燃速预计可用天数）与 `willLastUntilReset`。
   - **落点**：直接补强桌面详细用量弹窗（Lab A `prototypes/usage-detail-popup-study/` 与后续 `usage.js` 实装）中的周额度条/环参考刻度。

2. **`buildBurnCurveSparkline`（单调燃速曲线）**
   - 使用水平切线三次贝塞尔曲线（`M x0 y0 C midX y0, midX y1, x1 y1`）避免曲线过冲越出 `[0%, 100%]`。
   - **跨周期跳变截断**：遍历有序采样点时，一旦相邻点剩余比例回升 `>= 0.15`，即认为发生额度重置，仅截取最新周期段绘图。

3. **模型池归类与服务端漂移容错**
   - `resolveModelQuotaGroup` 会先解析 `Orchestrator (<inner>)` 括号内真实模型名，再映射至 `gemini` / `argon` / `claude` 额度池。
   - `lib/quota.mjs` 为服务端重置时间抖动设定了清晰阈值：
     - `RESET_TIME_JITTER_MS = 60_000`（60 秒内视为同一周期抖动）
     - `WEEKLY_SAME_CYCLE_DRIFT_MS = 6 * 60 * 60 * 1000`（周窗口 6 小时内漂移且无明显回弹 `<= 0.01` 时不分裂周期）
     - 采样曲线上限 `MAX_CURVE_POINTS = 32`，压缩时始终保留首点基线与最新尾部。
   - **落点**：用于核对并加固 Catstella `src-tauri/src/transcript.rs` 与 `host-quota.cjs` 的边界处理。

### 4.3 Antigravity 2.x CSS 变量作用域、稳定选择器与热重载安全阀

**参考源码**：`docs/CUSTOM_CSS_AGENT.md`、`lib/custom-css-themes.mjs`

- **关键避坑（暗色变量被反盖问题）**：
  - Antigravity 2.x 将 `.dark` 类挂在 `<html>`（`:root.dark`），却把实时主题变量定义在 `body[data-agy-theme]` 上。
  - 若浅色规则写 `body, body[data-agy-theme]` 而深色规则只写 `:root.dark, body.dark`，深色模式下 `<body>` 仍会命中浅色规则并覆盖继承的深色变量。
  - **正确作用域写法**：
    - 浅色：`:root, body, body[data-agy-theme]`
    - 深色：`:root.dark, :root.dark body, :root.dark body[data-agy-theme], body.dark, body[data-agy-theme].dark`
- **已验证稳定语义变量**：`--background`、`--foreground`、`--card`、`--card-border`、`--card-edge`、`--popover`、`--sidebar`、`--sidebar-secondary`、`--sidebar-border`、`--muted-foreground`、`--primary`、`--onyx-frame`、`--onyx-well`、`--onyx-raised`、`--onyx-selected`、`--onyx-key`。
- **已验证稳定 DOM 选择器**：
  - `[data-testid="user-input-step"]`（用户消息块）
  - `[data-testid="agent-response"]`（助手回复块）
  - `.surface-composer-card`（输入卡片容器）
  - `[data-testid="model-selector-trigger"]` / `[data-testid="model-selector-panel"]`（模型选择按钮与弹层）
  - `.agy-row-actions` / `[data-testid="conversation-archive-button"]`（侧栏悬停操作）
  - `[data-agy-management-page]`（Powertools 管理页，**任何主题或猫星 CSS 都不得隐藏**）
- **安全阀参考**：Active CSS 独立存放在插件数据目录，4 秒热重载且带总开关（Kill-Switch），禁用立即卸载 `<style>` 而不删文件——猫星本地第三方主题管理可参照此恢复体验。

### 4.4 双插件共存策略与伴生生态规范

**参考源码**：`lib/launcher.mjs`、`lib/lifecycle.mjs`、`docs/COMPANION_PLUGINS.md`、`plugins/registry.json`

- **天然兼容点**：双方均使用 `--remote-debugging-port=0` 与 `DevToolsActivePort` 发现接口，CDP 通道不会抢占锁死。
- **三大潜在冲突点与建议礼让机制**：
  1. **界面汉化冲突**：双套 `zh-CN` 字典同时改写 DOM 文案，可能造成闪烁或词条来回覆写。
  2. **样式与气泡着色冲突**：Powertools 的 Custom CSS 与猫星 CDP 梦境皮肤/气泡透明度可能叠加失真。
  3. **启动参数并发修补**：双方后台均可能检查并向快捷方式写入 `--remote-debugging-port=0`。
- **建议共存方案**：
  - 猫星启动时以**只读**方式检查 `~/.gemini/config/config.json` 中 `plugins["agy-powertools"].enabled === true`（不读写 Powertools 自身数据或凭据）。
  - 检测到已启用时，在设置页与 OOBE 温和提示并提供一键「Powertools 共存模式」：自动关闭猫星内置汉化、跳过快捷方式重复修补，聚焦**桌宠陪伴 + 官方 `/theme` 或动态壁纸 + Gemini Web 联动**；且保证不覆盖 `[data-agy-management-page]`。
- **伴生目录生态**：`docs/COMPANION_PLUGINS.md` 定义了 `agy-powertools-mods-<slug>` 命名规范与只读精选目录 `plugins/registry.json`（已收录 Windows 托盘助手、会话图片墙、ACP 子代理桥等）。远期若猫星需面向 Powertools 用户发布极简桥接包，可走该标准通道，当前主仓无需强绑定。

---

## 五、Catstella 落地优先级建议

| 优先级 | 事项 | 改动范围 | 预期收益 |
| --- | --- | --- | --- |
| **P0** | 桌面详细用量弹窗引入 `weeklyPaceSummary` 7 天匀速参考刻度与 `early` 保护 | 先补 Lab A 原型，再落 `usage.js` / `transcript.rs` | 一眼看懂周额度是否超速消耗，直接解决当前弹窗不直观痛点 |
| **P0** | 只读检测 `agy-powertools` 启用态 + 一键共存礼让（关内置汉化 / 避让快捷方式 / 禁盖管理页） | `src-tauri/src/` 只读检测 + HUD 提示 | 消除 7k+ Star 同类工具并存时的双汉化与样式打架风险 |
| **P1** | 接入 `buildBurnCurveSparkline` 风格燃速曲线 + 周期重置漂移容错阈值核对 | `usage.js` / `transcript.rs` / `host-quota.cjs` | 避免跨周期折线跳变与服务端重置抖动误分裂 |
| **P1** | 校对猫星 AGY 主题 CSS 暗色作用域与稳定 `data-testid` 选择器清单 | `theme.cjs` / `agy_theme_plugin.rs` | 降低随 Antigravity 2.x 版本更新的样式回归成本 |
| **P2** | 验证官方 Sidecar `AUX_PANE` 作为可选轻量伴生壳的可行性 | 独立 Spike（不影响主桌面进程） | 为 Mini Dock 用户提供宿主侧栏直达入口 |
| **P2** | 评估是否以 `agy-powertools-mods-*` 提交纯轻量伴生入口 PR | 独立伴生仓库 | 与既有 Antigravity 生态良性互补 |

---

## 六、同步立项待办：Gemini Web Agent（基米 A）智能角色动画适配

- **触发背景**：网页端 Gemini Agent（基米 A）已激活，目前尚缺乏类似 Muse 的智能角色动画反馈。
- **规划方向**（纳入下一版候选待办，见 `docs/ROADMAP.md`）：
  1. 在 `Catstella-web` 扩展侧补充 Agent 模式感知与精细执行状态机（规划中、网页浏览/点击操作、工具运行、等待用户接管/确认、完成或受阻）。
  2. 将状态机映射至连续、轻量的角色动画与表情差分（尊重 `prefers-reduced-motion` 与现有毛玻璃/底部渐隐回归约束）。
  3. 动画与关键帧资产与即将启动的 **Aica 动画项目** 协同规划，统一角色规范与帧资产格式，避免重复制作。
