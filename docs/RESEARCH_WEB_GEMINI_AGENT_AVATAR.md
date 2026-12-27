# Gemini Web Agent（网页端）亚克力四芒星替换为自定义动画角色技术研判

2026-12-24 · Catstella Web Companion 技术预研（只读调研 + 本地隔离 Mock 验证，未修改真实扩展或真实页面）

## 一、研判目标与安全边界

研究在现有 `Catstella-web/Gemini-Web-Companion` 架构基础上，如何**安全、无侵入、可一键完整复原**地将网页端 Gemini / Gemini Agent 界面中的原生亚克力四芒星（Sparkle / Agent 状态徽标）替换为创作者自绘的动画角色。

- **严格边界**：不修改真实浏览器扩展代码、不安装扩展、不改动账号或官方设置、不读取聊天正文与登录凭据、不向真实站点发起额外网络请求、不使用任何未授权第三方美术素材。
- **当前验证范围**：已完成现有 `Catstella-web` 源码静态分析、公开资料检索及本地隔离 DOM Mock 自动化验证（见 [prototypes/web-agent-avatar-mock/](../prototypes/web-agent-avatar-mock/)）；真实 `gemini.google.com` Agent Mode 线上 DOM 标签名与实时属性名仍需在创作者确认立项后，于本人浏览器做一次只读元素核验。

## 二、官方自定义能力边界

1. **官方界面现状**：Google Gemini 网页端官方设置仅提供外观模式（System / Light / Dark）、少量强调色板（如 Fluid / Calm / Steady / Bold）及 Gems 提示词配置，**不提供将助手四芒星或 Agent 运行徽标替换为自定义角色动画的官方接口**。
2. **原生四芒星渲染机制**：
   - 网页端采用 Angular + CDK Overlay + Trusted Types（`require-trusted-types-for`）架构，核心四芒星通常由内联 `<svg>`、自定义 Web Component（如 `bard-avatar` 及回复头/Agent 顶部状态容器）配合 CSS 关键帧、SVG 动画或轻量 Canvas/Web Animations 驱动；在 Agent 多步工作流期间，顶部或步骤卡片中的星标还会动态切为工具态/加载态动画。
   - 由于 Google 频繁进行 A/B 类名混淆，依赖具体混淆 CSS 类名极易失效；必须沿用 `Catstella-web` 现有 `content/skin.js` 的**产品级语义锚点策略**（如 `model-response`、`bard-avatar`、`model-thoughts`、ARIA 状态属性等）并保留优雅降级能力。

## 三、核心架构：非破坏性覆盖层（严禁改写 Angular DOM 树）

### 为什么不能直接替换或删掉原 `<svg>` / `bard-avatar` 子节点？

Angular 运行时会持有其模板创建 DOM 节点的引用，在流式输出更新、步骤切换或 SPA 路由切换时执行 `removeChild` / 属性补丁。若扩展直接 `replaceWith()`、`remove()` 或重写原容器 `innerHTML`，将引发：
- Angular 视图协调异常（`NotFoundError`）或状态指示器卡死；
- 宿主在一次变更检测后重新插入原生星标导致双图标叠影；
- 违反 `gemini.google.com` 的 Trusted Types CSP 策略。

### 推荐方案：CSS 视觉遮蔽 + 隔离锚定覆盖层（Zero DOM Mutation of Host Children）

1. **宿主锚点零删改**：定位原四芒星容器（例如 `bard-avatar` 或 Agent 状态星标槽位）后，**仅**在容器上添加声明式标记 `data-kg-avatar-host="1"` 与当前状态 `data-kg-avatar-state="idle|thinking|working|failed"`，通过 CSS 对原生星标叶节点（如 `svg`, `canvas`, `img`, `.avatar-spinner`）施加 `opacity: 0 !important; visibility: hidden !important;`（绝不用 `display: none`，以免改变父级 flex/grid 尺寸或截断屏幕阅读器焦点）。
2. **覆盖层隔离挂载**：
   - **优先方案（外置浮层平面 / Shadow DOM）**：与 `skin.js` 的 `fixedFade` 同理，在独立于 Angular 视图树的 `#kimino-agent-avatar-layer`（Shadow DOM 封装样式，避开页面 CSS 污染与 Trusted Types `innerHTML` 限制，全部用 `document.createElement` 创建）中维护对应宿主节点的同步定位槽，或仅在非模板管理的只读容器中使用 `position: absolute; inset: 0; pointer-events: none; aria-hidden: true` 的轻量兄弟节点。
   - **位置同步**：仅对可见视口内的宿主槽位启用 `IntersectionObserver` + `ResizeObserver`（并在页面滚动/窗口缩放时用单个 `requestAnimationFrame` 合并同步），避免对历史长对话里几百条旧消息逐个挂载动画实例——**默认仅对最新活动回合（Active Turn）与 Agent 顶部状态星启用动画角色，历史已完成回合使用轻静态关键帧或保持原星**。
3. **一键 100% 复原原星**：`destroy()` 或关闭开关时，仅移除所有 `data-kg-avatar-host` / `data-kg-avatar-state` 属性、移除 `#kimino-agent-avatar-layer`、断开所有 Observer，原生 `<svg>` 与全部 Angular 引用毫发无损，0ms 瞬时恢复原亚克力四芒星。

## 四、动画素材格式技术选型

| 格式 | Alpha 透明通道 | 帧率 / 暂停 / 减动效控制 | 明暗主题边缘表现 | 体积（64–128px @2x，8–12 帧） | 浏览器兼容与 CSP | 建议结论 |
| --- | --- | --- | --- | --- | --- | --- |
| **透明序列帧精灵表（PNG / WebP Strip + CSS `steps(N)` 或 Canvas）** | 完整 8-bit Alpha | **完全可控**（可随时 `paused`、切静态帧、按状态切换 FPS、无缝适配 `reduced-motion`） | 极佳（无白边锯齿） | 40–180 KB（WebP 更小） | 100% 兼容 Chromium / Firefox / Zen，纯 `<img>` / CSS `background-image` 过 Trusted Types | **首推主力格式** |
| **透明动画 WebP（Animated WebP）** | 完整 8-bit Alpha | **弱**（无法用原生 CSS 暂停或指定定格帧，必须配 1 张静态 `idle.webp/png` 做减动效回退） | 极佳 | 35–140 KB | Chromium / Firefox 均支持 | **次选 / 创作者直出兼容格式**（需强制配套静态回退帧） |
| **透明 APNG** | 完整 8-bit Alpha | 弱（同 Animated WebP，需静态回退帧） | 极佳 | 90–300 KB | 现代浏览器支持 | 可作为创作者素材导入兼容项 |
| **透明 GIF** | 仅 1-bit 二值透明 | 弱且无法暂停 | **差**（深浅主题切换时边缘易出现明显白边/黑边杂色） | 80–260 KB | 兼容但画质差 | **不推荐作为主力格式** |

**推荐资产包规范（与 Catstella 现有 `catstella-pack.json` 角色目录自然对齐）**：
- 最低门槛：**1 张静态待机图** `idle.png` / `idle.webp`（即可跑通全部状态，缺省状态优雅回退到 `idle` + 轻状态徽章）；
- 标准动画角色包：每个状态可选提供水平精灵表（如 `idle-sheet.webp`、`thinking-sheet.webp`、`working-sheet.webp`、`failed-sheet.webp`）＋声明式元数据（`frameWidth`, `frameHeight`, `frameCount`, `fps`, `pixelArt: boolean`, `anchor`），或直接提供 `animated.webp` + 必选静态 `still.png` 回退帧。

## 五、四态状态机（`idle` / `thinking` / `working` / `failed`）与无隐私侵入信号源

严格禁止读取聊天正文文本、用户账号或 Cookie，仅基于现有 `Catstella-web` 架构中的**结构化网络流状态 + DOM 语义属性**驱动状态机：

| 目标状态 | 可靠信号源（零正文读取） | 防抖与回退策略 | 视觉表现建议 |
| --- | --- | --- | --- |
| **`idle`** | 默认态；流结束（`STREAM_COMPLETE`）且无错误/等待标志；任何不可靠或缺失信号的兜底状态 | 从 `working`/`thinking` 返回时保持 ≥ 350ms 最小驻留，防高频闪烁 | 轻呼吸或静止待机帧（页面后台 `document.hidden` 时强制暂停） |
| **`thinking`** | `KIMINO_INTERCEPTOR` 发出 `STREAM_START` 且存在展开/活跃的思考容器（`model-thoughts` / `[data-test-id="thinking-process"]`）或初始首字未到达阶段 | 超过 400ms 未转工具态则稳定呈现思考态 | 托腮/耳灯闪烁/思考点动效 |
| **`working`** | 流式输出进行中（存在停止生成按钮 `[aria-label*="Stop"]` / `[aria-busy="true"]` / Agent 工具执行进度条 `[role="progressbar"]`） | 仅在可靠结构信号存在时进入；Agent 多步切换间保留 500ms 滞回窗口避免回跳 `idle` | 忙碌操作/飞行/道具施法动效 |
| **`failed`** | `KIMINO_INTERCEPTOR` 捕获 `RATE_LIMIT_HIT` / `STREAM_COMPLETE(successful=false)` 或宿主 `[role="alert"]` / `[data-test-id="error-message"]` 错误节点出现 | 显示 6 秒后或下一次用户新发请求时自动复位至 `idle` | 委屈/叹气/感叹号静态或轻抖动效（不连弹气泡） |

> 扩展说明：未来如接入 Agent「等待用户接管（`waiting`）」状态，可作为 `working` 与 `idle` 之间的独立第五态，仅在页面出现明确的确认/审批控件容器时触发，无可靠信号一律退回 `idle`。

## 六、DPI、明暗主题、减少动态、键盘无障碍与兼容性设计

1. **HiDPI 清晰度**：
   - 网页端星标常见渲染槽位在 `24×24 CSS px`（消息行头像）到 `48–72 CSS px`（Agent 顶部/欢迎态主徽标）之间。
   - 建议源帧按 **2×–3× 分辨率**提供（最小 `96×96` 像素/帧，推荐 `128×128` 或 `192×192`），缩放渲染时普通手绘用 `image-rendering: auto`，像素风角色按清单显式声明 `pixelArt: true` 启用 `image-rendering: pixelated`。
2. **明暗主题自适应**：
   - 沿用宿主已有的主题检测（检测 `body` / `chat-window` 计算背景亮度或 `dark-theme` / `data-theme` 标记），而非硬编码颜色。
   - 为覆盖层槽位提供极轻的自适应轮廓光晕（亮底用微暗柔和投影 `drop-shadow(0 1px 2px rgba(24,18,42,0.18))`，暗底用微亮柔和外缘 `drop-shadow(0 0 3px rgba(255,255,255,0.22))`），确保浅发（粉毛）与深发（紫毛）在浅色和深色主题下都清晰可辨。
3. **减少动态（`prefers-reduced-motion` + 扩展内开关）**：
   - 监听 `window.matchMedia('(prefers-reduced-motion: reduce)')` 并与用户设置开关取或。
   - 开启减少动态时，精灵表停在 `frame 0`（静态高清晰关键帧）、关闭一切位移动画，仅通过**不同状态的静态差分表情 + 静止状态小角标**（思考点 / 工作星 / 失败叹号）区分 `idle` / `thinking` / `working` / `failed`。
4. **键盘无障碍与交互保真**：
   - 原四芒星若包裹在 `<button>` 或带 `tabindex` / `aria-label` 的交互元素中，由于我们仅隐藏视觉叶节点（`opacity: 0; visibility: hidden`）且覆盖层为 `pointer-events: none; aria-hidden: true`，原生键盘 `Tab` 聚焦框（`:focus-visible`）、`Enter`/`Space` 触发、以及屏幕阅读器播报 100% 保持原样。
5. **兼容性与故障安全（Fail-Closed）**：
   - **Trusted Types**：全部 DOM 构造使用 `document.createElement` + `textContent` + `setAttribute`，零 `innerHTML`。
   - **DOM 漂移兜底**：若页面改版导致语义锚点未命中，模块静默退出并保持原生四芒星，绝不产生空白占位或异常抛错。
   - **多端与低功耗**：`document.hidden === true` 时暂停所有动画与定位轮询；与 `Catstella` 桌面端同步开关解耦，网页端可独立开关「替换星标为角色动画」。

## 七、本地隔离 Mock 原型与自动化验收结果

已在 [prototypes/web-agent-avatar-mock/](../prototypes/web-agent-avatar-mock/) 构建完全离线、零外部美术素材、零网络请求的本地隔离验证夹具：
- [index.html](../prototypes/web-agent-avatar-mock/index.html)：模拟 Angular 风格 `<bard-avatar>` 与可聚焦按钮包裹的亚克力四芒星 `<svg>`，支持切换 `idle`/`thinking`/`working`/`failed`、明暗主题、减少动态、高 DPI 缩放、模拟 Angular 节点更新及一键开关复原；
- [mock-avatar-replacer.js](../prototypes/web-agent-avatar-mock/mock-avatar-replacer.js)：实现非破坏性覆盖层引擎（Shadow DOM 样式隔离 + 精灵表 `steps()` 驱动 + 减动效静态回退 + 零 DOM 节点破坏 + `destroy()` 瞬时复原）；
- [verify.mjs](../prototypes/web-agent-avatar-mock/verify.mjs)：Playwright 自动化验证脚本，覆盖四态切换、明暗主题对比度变量、减少动态停帧、键盘 `Tab`/`Enter` 可达性、模拟 Angular 更新原 `<svg>` 不抛错、以及 `destroy()` 后原亚克力四芒星 100% 复原。

## 八、落地决策矩阵与待验证假设（Go / No-Go 门禁）

### 1. 公开空白页只读核验记录（2026-12-24，零登录、零注入、无状态无痕上下文）

已通过独立无痕 Chromium 对未登录公开入口 `https://gemini.google.com/app` 执行一次性只读探测（HTTP `200`，未触发登录、未进入任何私密对话、未写入页面 DOM）：
- **已证实假设（Verified）**：
  1. **Trusted Types 强制约束成立**：响应头 CSP 明确包含 `trusted-types`，且 `window.trustedTypes.defaultPolicy === false`。这证实生产环境严禁使用 `innerHTML` 拼接覆盖层，本方案全量使用 `document.createElement` + `textContent` + Shadow DOM 是必需前提。
  2. **原子混淆类名频繁变更成立**：公开页输入框等节点呈现原子化混淆类名（如 `x9f619 xeuugli ...`），仅凭语义属性（如 `role="textbox"`、`aria-label`）可稳定定位，再次印证严禁绑定混淆 CSS 类名。
- **保留明确断点（Blocked / Unverified on Blank Page）**：
  - 未登录空白首页仅渲染欢迎输入区，**不包含对话回复树与 Gemini Agent 运行星标容器**（页面中 `bard-avatar` 计数为 `0`，未加载回复/Agent Web Components）。因此，**真实 Agent 会话中的星标节点标签名、多步工作流属性与实时状态 DOM 仍处于未核验状态**，留待创作者在本人已登录的 Agent 会话中授权执行一次只读检查。

### 2. 待验证假设与落地门禁清单

| 维度 | 核心待验证假设 | 当前验证状态 | 正式立项前必过门禁 |
| --- | --- | --- | --- |
| **真实渲染节点** | Agent 顶部/步骤卡片与回复左侧四芒星是否仍挂载在 `<bard-avatar>` 或可稳定识别的语义容器内，还是已迁至新版无自定义标签的原子 DOM + 内联 `<svg>` / `<canvas>` / Lottie | 公开页未出现回复/Agent 容器（**待实页只读确认**） | 在已登录空白 Agent 会话中只读采样 1 次，确认不依赖混淆类名的稳定锚点与 `ResizeObserver` 边界盒 |
| **状态判定信号** | `idle` / `thinking` / `working` / `failed` 能否完全靠 `KIMINO_INTERCEPTOR` 流状态 + `aria-busy` / `[role="progressbar"]` / `[role="alert"]` 准确区分，零正文读取 | 本地 Mock 与 `Catstella-web` 拦截器协议已对齐（**Agent 多步切换滞回待实页确认**） | 核实 Agent 多步工具调用间隙是否存在短暂 `STREAM_COMPLETE` 抖动，避免动画频繁回跳 `idle` |
| **无障碍可访问性** | 仅隐藏视觉叶节点（`opacity: 0; visibility: hidden`）+ 外置 `pointer-events: none; aria-hidden: true` 覆盖层，在真实页面是否 100% 保留原生 `<button>` 的 `:focus-visible`、键盘 `Tab`/`Enter` 与屏幕阅读器播报 | 离线隔离 Mock 已自动化通过（**待实页焦点环叠层复核**） | 确认覆盖层 `z-index` 不遮挡宿主焦点环，且宿主不存在裁切覆盖层的 `overflow: hidden` 冲突 |
| **原星瞬时回退** | 关闭开关、切账号/路由或锚点漂移失效时，能否 0ms 完整恢复原生亚克力四芒星且零 Angular/框架异常 | 离线隔离 Mock 已验证同一 `<svg>` 引用零破坏复原（**待实页 SPA 路由切换复核**） | 验证新建对话、切换历史会话与关闭开关后控制台零错误、无残留监听器和双星叠影 |

### 3. 待创作者拍板事项（不强行正式立项）

1. **是否正式立项接入 `Catstella-web`**：上述门禁 1 需一次本人已登录 Agent 页面的只读 DOM 采样；未完成采样前，保持研究原型与决策文档停留在 `Catstella` 仓库内，不修改 `Catstella-web` 生产扩展。
2. **视觉落点范围**：仅替换 Agent 模式活跃回合 / 顶部主徽标，还是连同历史回复左侧头像一并静态替换？
3. **素材格式优先级**：以「透明 2× PNG/WebP 序列帧精灵表」为唯一主力，还是额外兼容「Animated WebP + 必选静态回退帧」？
