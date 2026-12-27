# 猫星下一步还值得做什么？

2026-12-23 · 给基米的产品评审稿 · Ektra 本轮意见与评审建议，未排期

**给用户的一句话**　猫星是一只安静陪你用 Antigravity 和 Gemini 网页的桌宠。你可以换成喜欢的角色和背景，也能随时看两边还剩多少额度。

**请基米先看这个场景**　我已经用 AGY Console 布置好了反重力，在浏览器里用基米 A。我希望桌面上只留一只基米乃，能看两边的额度。今天收到朋友的整合包，只想取走一张壁纸。明天换掉猫星，原来的 Console 布置还在。这个过程能否完成，决定下一轮工作值不值得做。

## 一、定位与分工

Ektra 的判断是「先是安静的桌宠，再是自定义内容管理器」。建议继续做，前提是新增能力都能单独关闭。用户只要陪伴时，无须配置其他插件或打开监控面板。用户已有桌宠时，也能只留用量入口或按需打开内容管理。

| 入口 | 本地已有基础 | 下一步建议与边界 |
| --- | --- | --- |
| Tauri 桌面端 | 桌宠、Mini Dock、设置中心、桌宠气泡第二页看 Web 用量 | 承担全局入口。AGY 与 Web 分栏显示，支持收起角色。不要在每个宿主复制一套控制台。 |
| Antigravity 宿主 | 外观、官方 /theme 同步、独立汉化开关、宿主额度读取 | 重点做第三方美化内容的预览、选择、应用和恢复。AGY 窗口内不新增角色动画。沿用宿主语言或自选民间汉化，主题和插件切换不改语言。 |
| Gemini Web 和网页 Agent（基米 A） | 独立浏览器扩展、网页美化与用量、弹窗可看 AGY 额度 | 保持单独使用。Agent 属于 Web 的交互场景，先试等待接管、完成和受阻。无可靠信号回待机，尊重减少动态效果。同一事件跨端最多主动提醒一次。 |

“全局”说的是查看入口。每项额度应保留来源、适用范围、周期、重置时间和更新时间。相同的 5 小时或周窗口不证明共用额度池，不能把两个百分比相加或取平均。网页可见内容估算、上下文占用、服务端额度分开标示。断连标出旧值时间或未知，不能显示为耗尽。沿用本机数值和状态同步，不为此传输聊天正文。

据本地 Desktop `d94e2fb`、Web `aa363ef` 及工作树文档整理，已有基础以 [Desktop README](../README.md) 和 [Web README](../../Catstella-web/Gemini-Web-Companion/README.md) 为据。本次未重新验收这些功能。

### 安静是产品定位，通知要有理由

Ektra 补充（2026-12-23）　用户的注意力有限。猫星平时安静陪伴，只在必要时主动报状态。网页端可以独立使用，双端同时开着也应像同一只桌宠。把「少打断人」与「少占资源」分开验收。

建议用两个问题决定是否主动提醒。现在需要用户做什么？用户是否明确要求在这一刻通知？两者都没有时，把状态留在原位，等用户主动查看。以下是待评审的默认行为，保留用户已有的显式偏好。

| 场景 | 建议验收结果 |
| --- | --- |
| 正在打字，基米 A 连续规划、搜索、调用工具 | 原位更新状态，不连弹气泡、不发声、不抢焦点。自动碎碎念维持默认关闭，主动摸头仍即时回应。 |
| 任务停住，必须由用户确认才能继续 | 轻提示一次，说明需要做什么。错过后仍可从挂件查看待办，不反复催促。用户处理后清除，下一次独立请求仍可提醒。 |
| 用户切走后任务完成，或额度发生变化 | 普通完成和数值刷新留在原位。用户订阅的完成提醒、低额阈值提醒按设置触发，重连不重播旧事件。 |
| 同一事件同时到达桌面和网页 | 只主动提示一次。免打扰时两边都静默，恢复后不补弹。关闭桌面端后，网页端仍能独立反馈。 |

## 二、角色身份与竞品重叠

- [OrangeOrca](https://github.com/OrangeOrcaDraws/gemini-chan-antigravity-pet) 的侧栏之外确有可选 Electron 桌宠。Windows 上打开 Always on Top 可覆盖其他应用，关闭后跟随 AGY 的前台状态。角色与两个计量环可分别显隐。跨应用可见不代表退出 AGY 后还会更新数据。猫星与它存在实质重叠，轻量程度要在同机同场景比较后再说。
- **Ektra 已明确**　内置角色保持基米乃，不因模型切换加入小克或自动换人。按 Aica 的 Orchestrator 设定，能力变化可以体现在装备或皮肤上。建议先用现有计量条加橙色和文字标记，模型与额度池按真实来源分别显示，避免把共享池误标成单一模型。保留用户手选的第三方角色。
- [Mist Lake](https://github.com/bevis7781/antigravity-pet-theme) 参考水彩鸟的落脚位置、主题与宠物包的分离。Ektra 记得张姐曾在 X 展示相似效果，未核到原帖，作者及素材归属以仓库署名和具体许可为准。

## 三、第一优先做 AGY Console 共存

[AGY Console / agy-monitor](https://github.com/aishadiaodeqishui/agy-monitor) 同时涉及壁纸、输入框、氛围特效、透明桌宠与额度气泡。把它列为首要视觉参考和兼容对象。先允许用户指定每一块由谁负责。发现插件存在不等于功能正在运行，状态未知就交给用户选。关闭猫星只能清理猫星创建的资源，不能改写对方的文件或开关。

| 优先验证的组合 | 操作与通过条件 |
| --- | --- |
| Console 管外观，猫星管桌宠与双端额度 | 关闭猫星宿主美化，保留用量与桌宠。检查首页、长对话、输入法候选、模型菜单、内置浏览器和管理页。无双背景、白屏或遮挡。 |
| Console 管桌宠，猫星仅留 Mini Dock | 手动收起猫星角色。切换窗口、最小化、恢复和重开，确认无第二只常驻角色、重复提示或点击拦截。 |
| 猫星管理一项外观，其他项沿用原样 | 先确认目标槽位可独立控制。若对方整套生效且不能拆，提示冲突并允许取消。按两种启动顺序测试，任一方退出后另一方仍可用。 |
| 网页 Agent 与桌面同时运行 | 用隔离样例切换前台，检查任务只提示一次、双端数据来源清晰、断连有提示，减少动态效果时仍能识别等待接管。 |

**后续顺序建议**　先用本地样例验证上述开关和恢复逻辑，再选 Console、[Powertools](https://github.com/WhiteBr1ck/agy-powertools) 和 OrangeOrca 分别做单插件实测。Powertools 主验汉化、管理页和计量，OrangeOrca 主验置顶与重复桌宠。最后才组合测试。AGY Beautify 留作补充样本。使用隔离配置，记录版本、启动顺序、启用模块与退出恢复结果。对比同机空闲、长对话滚动、隐藏后的 CPU、内存与唤醒情况，分别记录宿主基线和增加猫星后的差值。

## 四、内容管理的第一条完整路径

1. 用只有一张待机图、一张壁纸和一组配色的样例包。导入前列出作者、许可、目标端、将修改的槽位、回退项及不支持项。
2. 只选壁纸，检查角色、配色、输入框、语言和第三方配置不变。遇同名默认保留旧件，允许另存副本。应用失败应恢复原状。
3. 重开后确认选择保留，再撤回。若用户已在别处修改同一项，提示差异，不能把后来的修改一起覆盖掉。
4. 再测只取角色、只取配色和整套应用。空白配置重导入，核对角色帧、署名及许可。沿用[既有兼容评审](REVIEW_AGY_COMPATIBILITY.md)的帧解析、同名资源及 JSONC 样例。

共存不等于能解包对方插件。优先处理已有明确格式和授权的声明式资源。猫星内容包、官方主题和本地脚本主题各走原入口，不执行陌生插件代码，不复制外部美术资产。账号切换、代理、自动审批等继续交给专用工具。

## 五、第一轮评审问题

- 用现有「外观、用量、连接」能否完成开头的场景？若能，先不增加新的一级入口。
- Console 哪些外观项能单独让出？哪些只能整组互斥？哪些还需要真机证据？请把「可以共存」和「可导入内容」分开标注。
- 用量数据在哪些情况下会被重复显示或误读为同一池？哪一步可以删掉，同时保留双端查看和离线独立使用？

本轮只记录方向。未安装外部插件，未实测真机共存或性能，未决定支持 Console 私有格式。附 [九仓库离线图册](../../Development/AGY-visual-review-1223/Catstella-AGY-Gallery.html) 与 [基米的 Powertools 调研](RESEARCH_AGY_POWERTOOLS.md)。

## 六、基米回评与本地实施记录（2026-12-23）

- 沿用现有外观、用量和连接入口。Mini Dock 留在原陪伴形态，统一包选择放在外观导入对话框。本轮没有新增一级导航。
- Console 的背景、输入框、氛围特效能否分开控制，全部待隔离真机验证。共存只要求互不抢占，暂不解析 Console 私有格式。统一包导入只接收 v1 声明式静态包，官方 JSONC 的本次改动仅覆盖只读扫描，不从插件目录推断启用状态。
- 全局查看集中在桌面，AGY 和 Web 分栏，各标注来源、周期、重置与更新时间。Web 弹窗默认看 Web，AGY 用量设为可折叠附栏。断连显示旧值时间或未知。跨端同一事件只由一侧主动提示。这些是后续界面和通知工作，本轮未改 Web 和提醒策略。

### Tauri 外观导入的本地断点

1. 统一包先预览，勾选静态壁纸、角色、配色与透明度。同名资源默认未勾选，明确勾选才另存副本。提交时复核冲突。只取壁纸不改主题、语言和角色。原来关闭的宿主美化保持关闭。
2. 角色导出复用运行时查帧规则，包括根目录、frames、proud-v3 与 PNG 优先级。包级署名与单项来源分开，未注明的作者和许可显示未知。含署名的壁纸副本会有同名 .credit.json 记录。未实现通用跨格式转换、撤销历史或交互式署名编辑。
3. 主题扫描兼容行注释、块注释、尾逗号和字符串里的网址。解析失败、超限或不支持的文件给出提示。扫描与整合包导入是两条独立路径。
4. Edge Beta 走实际设置页文件选择、取消、仅勾选冲突壁纸。临时测试桥接到 Rust 的 pack-preview 和 pack-import，读取新实例配置后仍为 pack-smoke-2，旧件、violet、gemini-star-v1 保持原样。测试桥已移除。常驻测试分别覆盖 HUD 交互和 Rust 处理。原生 Tauri 调试窗口两轮隔离启动均超时，未验证实际 WebView2 窗口与原生 IPC，也未安装外部插件。
5. 复查入口为 [Rust 内容包测试](../src-tauri/src/content_pack.rs)、[主题扫描测试](../src-tauri/src/agy_theme_plugin.rs)、[设置页回归脚本](../tools/verify-090-oobe-minidock.cjs)。临时样例在 %TEMP%\catstella-review-1223-target\sample.zip，隔离配置在同目录的 edge-fixture 中。下次从原生窗口启动排查开始，保留已有用户配置隔离。

## 七、第二轮本地断点 · 2026-12-23

本节更新上一轮用量和共存进度。两个既有工作树均为本地源码状态，未安装或发布。

- **外观**　「沿用宿主或其他插件外观」先关闭猫星的 CDP 皮肤，再停用猫星加载的本地主题。保留桌宠、用量、汉化、已导入文件与宿主原生预设。遇到其他皮肤占用相同入口时不调用其接口，撤销前重新核对所有者。若要用回猫星，仍需在外观里重新选用。
- **用量**　设置中心在原有用量页分列 AGY 和 Web。5 小时、周窗口和重置提示独立，手动、估算、缓存与断连另标。网页采样时间与联动心跳分开，未提供时间时显示未知。Web 工具栏弹窗打开时从现有活动标签快照读取网页用量，AGY 附栏默认折叠。关闭用量同步后隐藏该栏。无新增轮询、站点权限或跨源求和。
- **通知**　新版桌面桥声明由桌面负责 AGY 审批、错误提示，网页挂件不再重复播报。展开工具栏弹窗可看到等待确认或受阻状态。旧桌面桥沿用旧逻辑。AGY 额度提醒由桌面负责，Web 自己的额度和任务留在网页。未引入跨设备事件账本，也未对外部插件提示做拦截。
- **本地验证**　Rust 定向 9 项、Web 后台 2 项通过。Edge Beta 的冷启动样例保留外部样式层、设置按钮与输入内容，设置页验证退出两种猫星皮肤、零值与断连。344px Web 弹窗覆盖默认、展开、断连与关闭同步。网页挂件通过原有兼容路径，额外的桌面接管提示断言在临时测试脚本验证，未写回受限的既有测试文件。网页接口采用隔离模拟数据，未使用真实账号。
- **原生阻塞**　临时源码副本跟踪到创建首个宠物 WebView2 窗口的 pet_builder.build()，未进入设置页。GPU 子进程反复以 0xC0000022 退出，临时目录和项目下的新配置均复现。回环调试连接另报 EACCES。已清理项目内临时配置与测试进程，未修改系统权限。日志摘要在 %TEMP%\catstella-review-1223-target\native-probe-gpu.log。下一次应在支持 WebView2 的隔离环境复核原生窗口、IPC、重开和跨进程提醒。尚未安装 AGY Console，真实壁纸、输入框、特效与外部桌宠的兼容性仍待实测。

[桌面分栏截图](../../Development/Usage-review-1223/desktop-quota.png) · [Web 默认](../../Development/Usage-review-1223/web-quota.png) · [Web 展开](../../Development/Usage-review-1223/web-quota-expanded.png) · [Web 弹窗测试](../../Catstella-web/Gemini-Web-Companion/test/popup-quota-browser.cjs)

## 八、基米接续复核、原生隔离验收与 AGY Console 共存验证 · 2026-12-24

基于第七节交接完成了两轮未提交改动的代码复核、问题修复、原生隔离 Tauri WebView2 验收及 AGY Console（`agy-monitor`）隔离 DOM 共存测试。全部过程未接触真实用户配置、未修改 Electron、未安装外部插件至宿主目录、未提交或推送。

### 1. 代码复核发现与修复

- **桌面端通知所有权与防重复**（[state.rs](../src-tauri/src/state.rs)）：原 `build_companion_state_payload` 写死了 `agyNoticeOwner = "desktop"`。现按运行态动态计算：关闭主动气泡（`bubbleOn == false`）返回 `"none"`（两端均静默）；`mini-dock`、桌面窗口隐藏（`!window_visible`）或 `web_owns_display` 时交回 `"web"`；其余正常桌宠可见态返回 `"desktop"`。
- **Mini Dock 与桌宠气泡静默及断连口径**（[renderer.cjs](../Antigravity-Cat-Widget/src/renderer/renderer.cjs)）：
  - `syncDialogueDirector` 在 `mini-dock` 或窗口隐藏态跳过主动弹窗与提示音；
  - `renderMiniDock` 改为静默在 `#mini-dock` 上标出 `data-alert="waiting" | "error"` 并在悬停 `title` 追加「等待确认 / 任务受阻」；
  - 桌宠气泡 `quota` / `webQuota` 页对齐 `side-quota.js` 与 HUD：断连/过期时不再把旧百分比当实时余量显示，优先读取 `fiveHourRemainingPct` / `weeklyRemainingPct` 并展示带未来时间戳校验的采样时间。
- **Web 端重连不重播旧事件与静音尊重**（[widget.js](../../Catstella-web/Gemini-Web-Companion/content/widget.js)、[popup.js](../../Catstella-web/Gemini-Web-Companion/popup/popup.js)）：
  - `syncAgyTalk` 同时尊重 `agyNoticeOwner === "desktop"` 与 `"none"`；断连时保留 `lastAgyTalkKey` 不清空，避免重连后把同一条未过期事件再次弹出；仅在桌面在线且事件明确清除时重置；
  - 工具栏弹窗 `renderAgyQuota` 修正离线手动记录文案为「Gemini 手动记录（未连接宿主）」。
- **设置页与汉化保护**（[settings.js](../src-tauri/settings-hud/settings.js)、[localize.cjs](../Antigravity-Dream-Skin/src/host/localize.cjs)）：
  - `pack-import` 成功后显式执行 `data = await api.get(); render();`，不单纯依赖异步广播；`renderQuota` 的 `time(ts)` 补充未来时间戳守卫；
  - `localize.cjs` 在 `preserveManagementPage` 排除集合中加入 AGY Console 的 `#agy-monitor-cdp-hud`、`#agy-monitor-cdp-hud-popover`、`#agy-monitor-cdp-hud-guide`。

### 2. 原生隔离 Tauri WebView2 验收（`0xC0000022` 定位）

- **根因结论**：原日志（`native-probe-gpu.log`）中的 `GPU process exited unexpectedly: exit_code=-1073741790`（`0xC0000022`）及 `EACCES` 系受限沙盒环境所致，并非 Catstella 的 WebView2 初始化缺陷。
- **实测结果**（使用 `%TEMP%\catstella-review-1223-target\debug\catstella-tauri.exe` 与全新隔离目录 `--isolated --data-dir=%TEMP%\catstella-native-verify-1224`，`--no-host --no-transcripts --no-hotkeys`）：
  - 首次启动（`--settings --test-settings-cycle --exit-after-ms=18000`）：`ok: true`、`artReady: true`（`384×384`）、`sideQuotaReady: true`、`transparentStyleOk: true`、`settingsOpenedViaClick: true`、`settingsDestroyedAfterClose: true`、真实 IPC 保存 `scale: 240` 与 `theme: "pink"`，`stderr.log` 为空，无 `0xC0000022`；
  - 二次重开（`--exit-after-ms=9000`）：`exitCode=0`、`ok: true`、`displayScale: 240`、`artReady: true`、`sideQuotaReady: true`，持久化回读正常；临时目录已清理。

### 3. AGY Console（`agy-monitor`）隔离共存验证

- 新增 [verify-agy-console-coexistence.cjs](../tools/verify-agy-console-coexistence.cjs)，按 `aishadiaodeqishui/agy-monitor`（MIT，`v1.0.8` 结构）构建隔离 DOM 夹具验证：
  - 正序（猫星启用皮肤 → `REMOVE_OWN_SKIN` 停用 → 开启汉化）：`.agy-dream-active-v2` 与 `window.__agyDreamSkinV2` 卸载干净，宿主 `.agy-sheet`、Console `#agy-monitor-cdp-theme` / `#agy-monitor-composer-style` / `#agy-monitor-cdp-hud` 及用户输入草稿完好，Console HUD / popover / guide 与 Powertools 管理页未被汉化改写；
  - 反序（外部皮肤所有者占坑）：`REMOVE_OWN_SKIN` 不调用外部 `status()` / `destroy()`；
  - `Mini Dock` 模式（模拟 Console 托管桌宠）：接收 `model-waiting` 时保持静默无气泡，仅更新 `data-alert="waiting"` 与 `title`；宿主断连/过期时读数切回 `—`。
- 注：真实安装 `agy-monitor` / `agy-powertools` / `OrangeOrca` 的同机宿主机联测仍待在独立测试配置中按需开展。

### 4. 本轮全量验证结果

- Desktop：`prepare:frontend` PASS；`npm test` **140/140** PASS；`cargo test` **68 passed / 0 failed / 1 ignored**；`verify:hud` PASS；`verify-cold-skin.cjs` PASS；`verify-090-oobe-minidock.cjs` PASS；`verify-agy-console-coexistence.cjs` PASS。
- Web：`npm test` **34/34** PASS；`test/popup-quota-browser.cjs` PASS（含新增离线手动记录断言）；`test/interaction-browser.cjs` PASS；`test/tracker-browser.cjs` PASS。

## 九、第四轮推进：7 天匀速刻度、内容包冲突安全撤回与原生全链路 IPC 验收 · 2026-12-24

- **7 天匀速参考刻度（Clean-Room MIT）**：在 [usage-metrics.js](../src-tauri/settings-hud/usage-metrics.js) 新增 `weeklyPace(remainingPct, resetInput, now, cycleStartMs)`，仅接受可信未来重置时间戳，前 6 小时标记 `early` 抑制误报，产出 `fast`（落后 ≥ 10%）/ `surplus`（领先 ≥ 5%）/ `steady` / `untouched`。已接入 [usage.js](../src-tauri/settings-hud/usage.js) 与 [usage.css](../src-tauri/settings-hud/usage.css) 的 1 周额度条参考刻度竖线及悬停/文案提示，并补充单测至 [side-quota.test.cjs](../Antigravity-Cat-Widget/test/side-quota.test.cjs)。
- **内容包冲突安全撤回闭环**：在 [content_pack.rs](../src-tauri/src/content_pack.rs) 与 [main.rs](../src-tauri/src/main.rs) 新增 `last-pack-import.json` 回执及 `pack-revert-status` / `pack-revert` 动作，并在现有「外观」卡片（[settings.html](../src-tauri/settings-hud/settings.html)、[settings.js](../src-tauri/settings-hud/settings.js)）按需显示「撤回上次导入」按钮（无回执自动隐藏，不新增一级导航）。撤回时逐槽核对当前值与导入后快照：未改动的槽位恢复原值；已在别处修改的槽位保留新值并报告冲突。新增 Rust 单测 `revert_restores_unchanged_slots_and_preserves_later_external_edits`。
- **Web 跨端通知去重浏览器回归**：新增 [notice-dedup-browser.cjs](../../Catstella-web/Gemini-Web-Companion/test/notice-dedup-browser.cjs)，实测验证 `agyNoticeOwner = "desktop"` 与 `"none"` 静默、`"web"` 接管显示、断连清理且重连同步骤**不重播**、新步骤正常提醒、以及桌面离线时 Web 自身反馈独立可用。
- **原生隔离 Tauri 内容包全链路 IPC 验收**（在 [main.rs](../src-tauri/src/main.rs) 仅 `--isolated` 生效的探针中跑通）：预埋同名旧件 `pack-smoke.png` 后执行两次独立进程启动：
  - 导入轮（`IMPORT_EXIT=0`）：`previewOk: true`、`wallpaperConflict: true`、`importOk: true`、`importedWallpaperId: "pack-smoke-2.png"`、`afterWallpaperId: "pack-smoke-2"`、`themeUnchanged: true`、`charUnchanged: true`、`revertHasReceipt: true`、原旧件内容未被修改；
  - 冷重开撤回轮（`REVERT_EXIT=0`）：重启回读 `beforeWallpaperId: "pack-smoke-2"`、`hadReceipt: true`、`revertOk: true`、`conflicts: []`、`afterWallpaperId: "gemini-character-sheet-v1"`，临时目录已清理。
- **本轮验证结果**：
  - Desktop：`prepare:frontend` PASS；`npm test` **141/141** PASS；`cargo test` **69 passed / 0 failed / 1 ignored**；`verify:hud`、`verify-090-oobe-minidock.cjs`、`verify-cold-skin.cjs`、`verify-agy-console-coexistence.cjs` 全部 PASS。
  - Web：`npm test` **34/34** PASS；`popup-quota-browser.cjs`、`notice-dedup-browser.cjs`、`interaction-browser.cjs` 全部 PASS。
- **下一步候选断点**：在独立测试配置中实装真实 `agy-monitor`（AGY Console）/ `agy-powertools` / `OrangeOrca` 做宿主机单插件与组合共存及内存/CPU 差值测量；以及按原型选型推进桌面详细用量弹窗重做、Web 浮窗拆分和基米 A 智能角色动画适配。

## 十、第五轮推进：三插件隔离真机多进程共存验证、两个实测缺陷修复与同机资源差值基准 · 2026-12-24

在 100% 隔离临时沙盒（未触碰真实 `~/.gemini/config/plugins/`、`%APPDATA%\Antigravity`、用户配置及 `app.asar`）中，实际拉取并运行了三款目标外部插件与 Catstella 原生 Tauri 二进制（`--isolated --host-cdp-port`），完整记录见 [BENCHMARK_COEXISTENCE_2026-12-24.md](BENCHMARK_COEXISTENCE_2026-12-24.md)。

### 1. 实测版本与通过矩阵

- **AGY Console（`agy-monitor v1.6.5` / `42ac81c`，MIT）**：正序/反序启停、Console 管全套外观 + Catstella 管桌宠与额度（零双壁纸、同端口读到额度）、Console 让出壁纸保留玻璃输入框与 HUD + Catstella 接管壁纸（槽位拆分）、以及 `Mini Dock` 静默共存均 **PASS**。同时源码与实测确认：Console `v1.6.5` 的壁纸、独立 C# 桌宠与宿主汉化均可单独让出；输入框美化与氛围特效在 CDP 模式下依附于 `hudEnabled` 挂载组（组内可分别关闭）。
- **Agy Powertools（`v2.20.20` / `daef6b3`，MIT）**：与 Catstella 共享同一 `DevToolsActivePort` 并行连接、Sidecar Web UI 正常响应、开启 Catstella 皮肤与汉化时 `[data-agy-management-page]` 零改写、Catstella 退出后 Powertools 维持在线，**PASS**（注：未模拟对 Antigravity 闭源 `/main.js` 的 React Fiber 注入）。
- **OrangeOrca（`gemini-chan v2.1.0` / `611002d`，软件 MIT、美术非 MIT 禁用复用）**：通过隔离 Electron 进程实跑真实桌面宠，验证与 Catstella 无单实例锁/目录冲突；Win32 `WS_EX_TOPMOST` 实测确认 OrangeOrca `alwaysOnTop=true` 打开 3 个右下角置顶透明穿透窗、`alwaysOnTop=false` 在非 Antigravity 前台时自动隐藏为 0 窗；双方均在右下角开完整桌宠会视觉重叠，Catstella 切 `Mini Dock` 可消除第二只常驻角色并保持桌面静默（`agyNoticeOwner="web"`），**PASS**。
- **三方组合（AGY Console + Powertools + Catstella）**：同端口同时在线并按 Catstella → Console 顺序干净退出，各阶段 **PASS**。

### 2. 实测当场捕获并修复的两个共存缺陷

- **[localize.cjs](../Antigravity-Dream-Skin/src/host/localize.cjs)**：`agy-monitor v1.6.5` 新增 `#agy-monitor-native-hud` 与 `#agy-monitor-ambient-pill` 等节点，原 `v1.0.8` 排除列表漏排导致猫星汉化越界改写其内部英文；已扩展为 `[data-agy-management-page],[data-agy-powertools-root],[data-testid="agy-powertools-page"],[id^="agy-monitor-"]`。
- **[theme.cjs](../Antigravity-Dream-Skin/src/host/theme.cjs)**：猫星皮肤 `scan()` 曾为 `.agy-sheet` 内的 Powertools 管理页容器打上 `data-agy-dream-chrome`；已新增第三方插件容器跳过守卫，并在 [verify-agy-console-coexistence.cjs](../tools/verify-agy-console-coexistence.cjs) 补齐常驻回归断言。

### 3. 同机资源差值核心结论（无自沾染进程树采样）

- **内存**：Catstella 全进程树（Rust 主进程仅 `10–11 MB` + 6 个 WebView2 子进程）空闲私有内存 **`116–124 MB`**（`Mini Dock` `116 MB`、`Pet` `124 MB`），约为 OrangeOrca Electron 3 窗桌宠（**`356–427 MB`**）的 **1/3**；开启 Catstella 宿主皮肤在宿主内增 **`+76 MB Priv`** 且 200 轮长对话滚动维持 **`163.6 FPS`**；AGY Console Node 桥本身 **`66 MB`**，但开启其整套壁纸 + 玻璃输入框 + 樱花粒子会在宿主内增 **`+152 MB Priv`** 与 **`+25%–37%`** 单核 CPU 并将滚动压至 **`73.5–129.6 FPS`**；Powertools Node Sidecar 稳态 **`~90 MB`**、CPU **`0%`**。
- **高价值优化线索**：Catstella 在默认 `--gpu-mode=low-mem`（关闭硬件 GPU 走软件合成）下，`Pet` 模式因 `widget.css` 呼吸动画与 `side-quota.css` 流光动画在 165 Hz 屏持续重绘，空闲 CPU 达单核 **`18%–24%`**；切换 `Mini Dock` 停掉角色动画后立刻降至 **`0.9%–5.0%`**。下一阶段可针对软渲染模式增加待机/低频动画节流，兼得低内存与低 CPU。

---

## 十一、2026-12-24 夜间补强与网页端星标替换预研（基米乃接续）

### 1. 优先项一：`Pet` 模式低功耗动画治理（`--gpu-mode=low-mem` 实测闭环）

针对第十节定位的软件合成高 CPU 问题，在保持角色正常互动、任务态动效、紧急额度告警及用户主题动画不变的前提下，完成以下改造：
- **`src-tauri/src/state.rs`**：快照新增 `runtime.gpuMode` 与 `runtime.softwareCompositing` 标志，仅在软件合成模式（`low-mem` / `low-mem-sw` / `disable-gpu` / `disable-gpu-compositing`）启用低功耗节流策略，硬件 GPU 模式不降频。
- **`Antigravity-Cat-Widget/src/renderer/side-quota.css`**：
  - 软件合成模式下将 `sq-gauge-sheen` 昂贵的逐帧 SVG `filter: drop-shadow(...)` 替换为无滤镜步进 `sq-gauge-sheen-sw`（`opacity` + `steps(16, end)`），并统一对 `sq-gem-gleam` / `sq-quota-flow` / `sq-alert-breathe` 降频步进；
  - 修复隐藏槽位泄漏：`.side-widget-slot[data-suppressed="true"] *` 与 `.quota-tooltip[hidden] *` 强制 `animation-play-state: paused !important`（根治 `Mini Dock` 隐藏侧边条仍在后台空转的问题）；
  - `calm` 静置态仅暂停装饰流光，**保留** `.gauge-root[data-critical="true"] .gauge-critical-halo` 的紧急告警呼吸动画。
- **`Antigravity-Cat-Widget/src/renderer/widget.css`**：软件合成模式下为闲置呼吸与槽位条流光使用 `steps(...)` 低频采样；`calm` 静置态仅暂停 `idle`/`offline` 呼吸，保留 `thinking`/`success`/`warning`/`error`/`petting`/`release`/`waking` 全部动态；隐藏窗口 / `Mini Dock` / 休眠进入 `paused` 全停。
- **`Antigravity-Cat-Widget/src/renderer/renderer.cjs`**：新增零泄漏动画功耗状态机（`active` / `calm` / `paused`，默认 8s 无交互无任务自动静置），在立绘就绪、鼠标移入/移动、键盘 `:focus-visible` 聚焦、拖拽、气泡打开、模型/任务状态变化、主题/角色/额度变更及窗口恢复可见时瞬时唤醒；修复弹窗关闭后 Chromium 未触发 `focusout` 导致聚焦标志永久卡死的隐患；恢复时**零 DOM 重建**，并在 `beforeunload` 清理定时器。

#### 同机窄范围前后对照实测（`--isolated --no-host --no-transcripts --no-hotkeys --demo-quota --gpu-mode=low-mem`，3000ms 稳态采样窗口）

| 场景 | 改造前 CPU | 改造后 CPU | CPU 降幅 | 改造前私有内存 (Private) | 改造后私有内存 (Private) | 工作集 (WS) 变化 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `Pet` 启动活跃期（动画全开） | `27.83%` | **`5.35%`** | **-80.8%（5.2×）** | `119.38 MB` | **`111.38 MB`** | `333.88 → 324.22 MB` |
| `Pet` 静置待机（`calm`） | `16.61%` | **`0.00%`** | **-100%** | `142.76 MB` | **`109.24 MB`**（-33.5 MB） | `347.25 → 319.09 MB` |
| `Mini Dock` 静置待机 | `2.24%` | **`0.25%`** | **-88.8%** | `114.93 MB` | **`107.40 MB`** | `330.47 → 321.96 MB` |

- 回归用例：新增 [`tools/verify-pet-low-power-motion.cjs`](../tools/verify-pet-low-power-motion.cjs)，验证软渲染步进、静置暂停、悬停与任务唤醒、静置期紧急额度告警保留、隐藏停转、恢复无 DOM 重建与硬件模式不限频，7/7 通过。

### 2. 优先项二：共存运行态、槽位回滚安全与额度预测可靠性加固

未新增一级入口（维持 `外观` / `用量` / `连接`），未重构 UI，聚焦底层可靠性缺口：
- **AGY Console 运行态 DOM 共存感知（`src-tauri/src/host_orchestrator.rs`）**：
  - `INSPECT_SKIN_JS` 新增只读运行态探测 `externalVisual`（识别 `agyMonitorWallpaper`、`agyMonitorHud`、`powertoolsCustomCss`，零文件目录猜测、零改动第三方节点）；
  - 当 `dreamSkin=false` 且 AGY Console 壁纸活跃时，状态文案准确提示 `已连接 · 沿用外部外观（AGY Console 壁纸运行中）`；当 `dreamSkin=true` 且检测到 Console 壁纸同时运行，状态快照附加 `externalVisualConflict: "agy-monitor-wallpaper"` 提示冲突而非静默叠加；
  - 同步增强 `QUOTA_AND_MODEL_EVAL_JS` 的 `resetText` 正则，兼容 `and`、`hrs?`、`mins?`、`seconds?|secs?` 等变体。
- **内容包回滚防悬空资产保护（`src-tauri/src/content_pack.rs`）**：
  - `inspect_receipt_conflicts` 与 `revert_last_pack` 新增 `can_restore_wallpaper` / `can_restore_character` 校验，若导入前记录的旧壁纸文件或旧角色包后续已被用户删除，回滚阶段拒绝写入悬空路径/无效角色 ID 并明确上报冲突，其余有效槽位不受污染；补充 Rust 单元测试 `revert_guards_deleted_previous_wallpaper_and_character`。
- **额度倒计时解析加固（`src-tauri/src/quota_forecast.rs`）**：
  - 修复空 `"后重置"` 返回 `minutes == 0` 导致预测快照误判归零的边界 Bug；补充对 `"秒"` 与前导 `"<"`（如 `"45秒后重置"`、`"<1分钟后重置"`）的解析并强制 `0 < total_ms <= 8 days` 合法区间校验；扩展单元测试 `cold_zero_full_burn_and_rollover`。

### 3. 优先项三：网页端 Gemini Agent 亚克力四芒星替换为自定义动画角色预研

- 完整技术研判报告已落盘：[`docs/RESEARCH_WEB_GEMINI_AGENT_AVATAR.md`](./RESEARCH_WEB_GEMINI_AGENT_AVATAR.md)（严格只读研究，未改动 `Catstella-web` 或真实页面，未安装扩展、未触碰账号/凭据/正文）。
- 本地隔离 Mock 原型与 Playwright 自动化验证夹具已落盘：[`prototypes/web-agent-avatar-mock/`](../prototypes/web-agent-avatar-mock/)（`index.html`、`mock-avatar-replacer.js`、`verify.mjs`），实测验证通过：
  - 非破坏性 CSS 视觉遮蔽 + Shadow DOM 隔离覆盖层（零删改 Angular `<bard-avatar>` / `<svg>` 子节点，零 `innerHTML` 兼容 Trusted Types）；
  - `idle` / `thinking` / `working` / `failed` 四态切换 + Angular 模拟节点突变不报错；
  - 2× HiDPI 透明精灵表（首选 PNG/WebP 序列帧，拒绝 1-bit Alpha GIF 白边）；
  - 明暗主题自适应轮廓对比、`prefers-reduced-motion` 静态关键帧回退、原生 `<button>` 键盘 `Tab`/`Enter` 无障碍完整保留；
  - 关闭开关后 `destroy()` 0ms 瞬时复原原 `<svg>`（同一 DOM 节点引用毫发无损）。

### 4. 本轮验证清单（已测 vs 未测）与下轮断点

- **已测通过**：
  - 同机稳态基准前后对照（`Pet` 活跃 `27.83%→5.35%`、`Pet` 静置 `16.61%→0.00%`、`Mini Dock` `2.24%→0.25%`）；
  - `cargo test -- content_pack quota_forecast host_orchestrator state`：**22/22 通过**；
  - `node tools/verify-pet-low-power-motion.cjs`：**通过**；
  - `node tools/verify-agy-console-coexistence.cjs`（已补充 `externalVisual` 断言）：**通过**；
  - `node prototypes/web-agent-avatar-mock/verify.mjs`：**通过**；
  - `npm.cmd run prepare:frontend` + `npm.cmd test`（**141/141 通过**）+ `node tools/verify-090-oobe-minidock.cjs`（**通过**）。
- **明确未测（留待创作者醒后决定）**：
  - 未重新运行整套 11 场景三方插件大回归（已由 `BENCHMARK_COEXISTENCE_2026-12-24.md` 证明，本轮仅复测最小关键路径）；
  - 未在真实已登录的 `gemini.google.com` Agent 会话中做实页 DOM 采样（待创作者确认立项与授权后仅做只读核验）；
  - 未做 Catstella 设置中心 UI 视觉重构（待创作者决定是否启用新 UI Skill）；
  - 未修改 Electron、未修改 `Catstella-web`、未 `git commit`/`push`、未热更新或打包发布。

---

## 十二、2026-12-24 夜间收尾复核：低额度警示、快照时效来源与网页公开页只读核验

针对四项可靠性复核清单（停用 Antigravity 独立运行、低额度警示在 `calm`/`paused` 下的可见性、内容包槽位选择/同名保留/回滚、5h/周额度快照时效与来源显示）完成逐项排查，不造额外功能，仅修复实际定位到的真实缺陷：

### 1. 复核结论（无需改动项）
- **停用 Antigravity 独立运行**：`state.rs` 默认 `hostWindowOnly: false`、`standaloneDesktopMode: true`；`main.rs::sync_visibility` 在宿主关闭或仅宿主模式兜底时均能切回桌面独立展示，`host_orchestrator` 断连仅标 `waiting-host` 不隐藏桌宠。无阻塞缺陷。
- **内容包槽位选择、同名保留与回滚**：`content_pack.rs` 已有选槽位、强制确认副本不覆盖原文件、写盘失败回滚新增资产、以及第十一节新增的已删原文件/原角色保护（`cargo test -- content_pack` 全通过）。无新增缺陷。

### 2. 实际修复的两个高价值缺陷

#### 缺陷 A：低额度警示在休眠（`sleeping`）与冒泡期被冻结或吞掉
- **复现场景**：
  1. `Pet` 在可见桌面下进入打盹（`pet.rest === "sleeping"`）且 5h 额度降至 `<= 15%`（`critical`）时，`renderer.cjs::syncMotionPower` 将 `body[data-motion-power]` 设为 `"paused"`，触发 `side-quota.css` 全局暂停，导致可见的侧边耐力条紧急告警光环（`.gauge-critical-halo`）被静默冻结。
  2. `renderer.cjs::syncDialogueDirector` 误判 `!snapshot.quotaWindows?.cacheAvailable`（与 Rust 后端 `online`/`stale`/`cached` 字段脱节），导致断连/过期缓存读数可能误弹警示；且读取原始 `quotaWindows.fiveHour` 而非当前模型池（Claude/GPT 漏报）；更在气泡打开或临时消息尚未消失时无条件推进 `lastQuotaWarnTier`，永久吞掉 `low → critical` 升级告警；点击气泡关闭按钮 `#close` 时未清除 `temporary` 与 `timeout`，致使关闭后的 6 秒内仍被判定为「有临时气泡」而阻塞后续低额度提醒。
- **修复文件**：[`Antigravity-Cat-Widget/src/renderer/renderer.cjs`](../Antigravity-Cat-Widget/src/renderer/renderer.cjs)
  - 可见窗口打盹（`isSleeping`）改走 `power = "calm"`（角色 `.agy-motion` 仍由 `[data-rest="sleeping"]` 停转且 `mascot.dataset.paused="true"`，装饰流光保持暂停，紧急告警光环持续呼吸）；仅窗口隐藏或 `Mini Dock` 走 `paused`。
  - 统一通过 `resolveHostQuotaPool` + `online !== false && !stale && !cached && !manualQuota` 判定有效 5h 读数；修复 `#close` 清理 `temporary`/`timeout`；修复 `low → critical` 升级不被 30 分钟低档冷却或打开气泡吞掉；额度回升至 `> 35%`（新周期恢复）时清除旧周期冷却。
- **最小验证**：[`tools/verify-pet-low-power-motion.cjs`](../tools/verify-pet-low-power-motion.cjs) 新增休眠保告警光环、断连/过期读数零误报、以及 `24% → 10%` 升级不吞告警回归用例，全部通过。

#### 缺陷 B：5h / 周额度快照时效与来源标签不透明
- **复现场景**：Antigravity 未开 CDP、断连或读数过期时，`side-quota.js::resolveSideQuotaMetrics` 虽已安全置空数值（`null`），但徽章仍显示误导性的 `"本机缓存"` 或冷启动 `"本机读取"`，且重置行仅写 `"等待刷新"`，缺少原因区分与上次采样时间；Gemini Web 断连时徽章显示 `"缓存 · 剩余"` 且估算源（`displaySource: "estimate"`）与官方源无区分；桌面主气泡 `quota` 页断连/过期文案也缺少上次采样时间。
- **修复文件**：[`Antigravity-Cat-Widget/src/renderer/side-quota.js`](../Antigravity-Cat-Widget/src/renderer/side-quota.js)、[`Antigravity-Cat-Widget/src/renderer/renderer.cjs`](../Antigravity-Cat-Widget/src/renderer/renderer.cjs)
  - 统一输出 `freshness`、`sampleAt` 与精确来源徽章（`AGY · 未开调试` / `AGY · 已断连` / `AGY · 已过期` / `AGY · 缓存` / `Web · 已断连`）及相对采样时间（如 `宿主已断连 · 上次 12分钟前`、`实时同步 · 3分钟前`）；Web 估算模式显式附加 `· 估算` 区分官方账本；桌面 `quota` 页断连/过期/缓存副文案同步附带上次采样时间。
- **最小验证**：[`Antigravity-Cat-Widget/test/side-quota.test.cjs`](../Antigravity-Cat-Widget/test/side-quota.test.cjs) 新增时效与来源徽章单测（20/20 通过）+ `npm.cmd test`（142/142 通过）+ [`tools/verify-090-oobe-minidock.cjs`](../tools/verify-090-oobe-minidock.cjs) 通过。

### 3. 网页端 Gemini Agent 星标替换：决策文档与公开页只读核验断点
- 已补全 [`docs/RESEARCH_WEB_GEMINI_AGENT_AVATAR.md`](./RESEARCH_WEB_GEMINI_AGENT_AVATAR.md) 第八节「落地决策矩阵与待验证假设（Go / No-Go 门禁）」。
- 通过无痕 Chromium 对未登录公开入口 `https://gemini.google.com/app` 执行一次性只读探测（HTTP `200`，零登录、零私密对话、零注入）：
  - **已实证**：响应头 CSP 强制启用 `trusted-types` 且 `window.trustedTypes.defaultPolicy === false`（零 `innerHTML` 方案被证实为硬约束）；输入区采用原子混淆类名，仅靠 `role`/`aria-label` 语义属性可定位。
  - **明确断点**：公开空白页不渲染回复区与 Agent 星标节点（`bard-avatar` 计数为 `0`），真实 Agent 星标容器、多步切换滞回、焦点环叠层与 SPA 路由原星回退保持为未核验门禁，待创作者本人醒后在已登录空白 Agent 会话中授权只读核验，再决定是否正式立项接入 `Catstella-web`。

---

## 十三、2026-12-25 Astra 高思考只读审查整改落盘（Desktop P0/P1 + Web 分批 1–4）

按 Astra 只读审查路线（Desktop `d94e2fb` / Web `aa363ef`，`0.9.0` 暂不发版）先完成本体 P0 两项隔离验收、再完成本体 P1 ①–⑥ 与收口打磨、最后分批完成 Web Companion 1–4 项改造与矩阵实测。未动 Electron、未改扩展权限、未建分支、未提交/推送/封包。

### 1. Desktop 本体 P0（安全边界与资产保护）
- **P0-1 商店命名空间与来源不明保护**：
  - `src-tauri/src/content_pack.rs`：导入角色若以 `online-` 开头自动重映射至 `local-<slug>` 并写入 `"source": "content-pack"`，彻底与商店命名空间隔离。
  - `src-tauri/src/online.rs` + `src-tauri/src/state.rs`：新增可信安装账本 `online-installs.json` 与 `manifest.json` 的 `"source": "catstella-store"` + `"storeItemId"` 校验；安装/更新/卸载前先校验归属，来源不明目录一律返回 `reason: "unmanaged-conflict"` 拒绝覆盖或删除。
  - `src-tauri/settings-hud/settings.js`：安装态判定改读 `onlineInstalls` 账本，安装/更新/卸载失败绝不误报成功。
  - **隔离实测**：`online::tests::p0_store_protects_local_character_namespace_and_unknown_provenance` 通过（先导入同名本地角色再经商店安装/更新/卸载，原文件 SHA-256 与来源不明目录均完整保留）。
- **P0-2 官方 `/theme` 删除清扫与 ZIP 导出最小集合**：
  - `src-tauri/src/agy_theme_plugin.rs`：新增受管资产账本 `.catstella-managed.json`；删除主题时以 JSONC 解析器扫描所有剩余主题，任一主题不可解析（引用不确定）时保留全部资源，否则仅清理明确归属猫星且无引用的资产；导出 ZIP 仅收 `plugin.json`、受管主题与允许的相对引用资源，排除无关/外来/账本文件。
  - **隔离实测**：`agy_theme_plugin::tests::p0_delete_preserves_foreign_shared_jsonc_and_uncertain_assets_and_zip_excludes_unrelated` 通过。

### 2. Desktop 本体 P1 ①–⑥ 与收口
- **① 额度池诚实性与双窗口独立时效**：`side-quota.js` 禁止 Claude/GPT 缺数回落 Gemini；`host_orchestrator.rs` 拆分 `liveQuery` 与宿主缓存采样时间，重复缓存/断连/隐藏不再续命；`side-quota.js` 与 `prepare-frontend.cjs` 实现 5h/周各自独立 `stale` 且保留真实 `0%`。
- **② 周额度节奏与替代池双窗门槛**：`usage.js` 改传 Rust `quota_forecast` 可信绝对 `samples.weekly.resetAt`（无时间则隐藏节奏）；`usage-metrics.js` 要求替代池同时满足 `altFiveHour >= 40` 与 `altWeekly >= 30` 才推荐。
- **③ 跨端事件单次认领与安静胶囊**：`transcript.rs` 输出无会话内容的 8 位短事件 ID（`short_event_id`）与单调 `seq`/`elapsedMs`，覆盖 `running + waitingUser` 且不同会话同一步不串；`state.rs` 暴露 `agyNoticeOwner`；`renderer.cjs` 引入有界 `claimedEventIds`（64）防重复/断连/静音补弹，移除 16s 长思考与额度变动弹窗，前台仅更新 `#run-status` 胶囊，后台长任务（≥ 30s）完成保留独立提醒。
- **④ 延迟官中/切英文恢复与双壁纸退让**：`localize.cjs` 改 `observedRoots` 为 `Set` 并在退出时清空，常驻轻量 `lang` 属性观察器支持延迟官中退让与切回英文恢复；`host_orchestrator.rs` 轮询同步延迟 `native-zh` 并在检测到 `agyMonitorWallpaper` 时主动退让并上报 `externalVisualConflict`；`settings.js` 连接页呈现两项状态。
- **⑤ 多槽预检暂存回滚与歧义帧拒绝**：`agy_theme_plugin.rs` 引入预检 + 暂存目录 + 失败回滚；`content_pack.rs` 拒绝同名歧义壁纸或重复帧（如 `proud.png` + `proud-v3.png`）、要求撤回凭据写盘成功否则回滚并输出完整逐项 `slotSummary`。
- **⑥ 更新签名链 fail-closed 与单次消费待装**：`online.rs` + `main.rs` + `settings.js` 在 `TRUSTED_PUBLISHER_THUMBPRINT` 未钉死前默认禁用自动执行（返回 `unverified-publisher` / `manualOnly: true`，UI 仅留手动下载 Release 链接），预置 Authenticode 发布者校验、持久化 `pending-update.json`、取消接口与重启单次消费 + 防降级 + SHA-256 复核（`p1_update_blocks_unverified_publisher_downgrade_bad_sha_and_consumes_once` 通过）。
- **收口打磨**：修正 Mini Dock 已用模式条宽方向、Mini Dock 审批/报错顶色优先级、`#mini-dock-quota` 静音不误开气泡、预览图格式/体积限幅、SVG 真命名空间（`<svg ... xmlns="http://www.w3.org/2000/svg">` + 禁 `<script`）与 `angry` 帧一致回退。
- **本体最小验证**：`npm.cmd run prepare:frontend` + `npm.cmd test` **146/146 通过**；`cargo test -- agy_theme_plugin online content_pack quota_forecast host_orchestrator state transcript` **39/39 通过（零告警）**；`verify-pet-low-power-motion.cjs` / `verify-agy-console-coexistence.cjs` / `verify-090-oobe-minidock.cjs` 全通过。

### 3. Web Companion 分批 1–4（`Catstella-web/Gemini-Web-Companion`）
- **Batch 1（每账号单可见读者与真实样本不续命）**：`background.js` 实现 `normalizeTabScope`（未知账号按 `unknown:<tabId>` 隔离）、`electQuotaReader`（每账号仅一个可见读者，焦点优先、隐藏交接）与 `fiveSampleAt`/`weekSampleAt` 严禁被心跳续命（同时保留本地 `estimate` 模式与 `official` 模式独立判定）；`tracker.js` 仅在可见且为读者时轮询 `/usage`；`widget.js` 隐藏时暂停 4.5s 心跳。
- **Batch 2（短事件 ID、路由代次与安静后台提醒）**：`widget.js` `syncAgyTalk` 增加有界 `claimedAgyEventIds`、`routeGeneration`、覆盖 `model-running + waitingUser`，被静音/隐藏抑制的事件立即认领防补弹。
- **Batch 3（隐藏停扫描、去重写与可选离屏优化基准）**：`skin.js` 在 `document.hidden` 时断开主 `MutationObserver` 并清理计时器，对透明度/模糊/聊天样式/铺图模式相同写入去重；接入默认关闭的 `webContentVisibility`（`skin.css` 仅对已完成且不含 `canvas` 的非末尾 `model-response` 启用 `content-visibility: auto`）。
  - **矩阵实测（`test/reading-glass-benchmark.cjs --matrix`）**：100/300 轮 × 1/3 标签 × `virtualize: false/true` 共 8 组全绿，单标签 P95 **6.3 ms**、3 标签并发 P95 **12.1–12.2 ms**、>20ms 帧数为 **0**、JS 堆 **9.54 MB**；`copyOk`/`searchOk`/`liveStreamUpdated` 全通过，末轮与含 `canvas` 轮保持 `visible`、已完成历史轮在开启时为 `auto`。
- **Batch 4（授权自定义角色替换四芒星 · 默认关闭合成页落盘）**：新增独立模块 `content/agent-avatar.js`（默认关闭、零 `innerHTML` 兼容 Trusted Types、Shadow DOM 覆盖层、未知节点 fail-closed 回退、监听 `prefers-reduced-motion` 与 `document.hidden` 暂停、`destroy()` 0ms 还原原星），通过 `test/agent-avatar-browser.cjs` 合成页全项验收。
- **Web 最小验证**：`node --test test/runtime.test.cjs test/timezone-tracker.test.cjs test/turn-watcher.test.cjs` **31/31 通过**；`notice-dedup-browser.cjs`、`popup-quota-browser.cjs`、`skin-browser.cjs`、`tracker-browser.cjs`、`fade-browser.cjs`、`agent-avatar-browser.cjs`、`reading-glass-benchmark.cjs --matrix` 全部通过。

### 4. 明确未测项
- 真实已登录 `gemini.google.com` Agent 会话 DOM 节点与路由切页实测（尚未放开，保持 `agentAvatarEnabled: false` 默认关闭门禁）。
- 真实发布证书指纹（`TRUSTED_PUBLISHER_THUMBPRINT`）钉死与签发安装包后的端到端自动更新演练（当前 fail-closed 保留手动下载 Release）。
- 真实运行中多窗口 Antigravity 宿主热切换官中/英文与真实三方壁纸插件同时启用的人机实录（单测与 mock 回归已覆，真机留待发版前验收）。
- 未触及正在运行的 Catstella 实例、未改 Electron、未做版本发布/打包/提交。

---

## 十四、2026-12-25 终审本地资产风险补强与交接断点

针对终审指出的两项实际本地资产风险完成修复与隔离实测，并在 10:26 前顺手收口 `tracker.js` 选主门控与静态弹窗采样时间不续命问题；10:30 前停止追加，剩余跨端共享 ACK 与真机实测留作清晰断点。

### 1. 本轮已修复与最小隔离证据

1. **`agy_theme_plugin.rs` 明确主题归属校验（禁止认领/覆盖/删导外来或空账本主题）**：
   - `load_managed_ledger_strict` 严格区分 `Ok / Missing / Corrupt`；`scan_status` 仅将账本显式登记主题列入 `managedThemes`，未登记 `.json` 归入只读 `unmanagedThemes` 且不自动认领。
   - `sync_theme_to_dir` 在暂存前与提交前统一校验主题与资产归属，遇到未登记同名主题或同名资产一律拒绝覆盖（要求更换新 ID 另存），账本损坏时拒绝写入。
   - `delete_managed_theme` 先核验账本显式归属再碰磁盘（未登记/缺账本/损坏账本均拒绝且不删文件），保留共享 JSONC 与不可解析主题存在时不删资产的保护。
   - `export_managed_zip` 在账本缺失、损坏或 `themes` 为空时直接拒绝批量导出，仅导出账本明确登记主题及其允许相对引用资源。
   - **隔离证据**：`agy_theme_plugin::tests::final_audit_foreign_same_name_theme_and_empty_ledger_refused` **PASS**（外来同名 `alpha.json`/`alpha-home.png` 在缺账本与空账本下均拒绝导出/删除/同名覆盖、原字节不变，另存 `beta` 后 ZIP 仅含 `beta`）。

2. **先持久化账本/撤回凭据再清备份，且恢复失败绝不删仍在使用的新增资产或谎称已回滚**：
   - `agy_theme_plugin.rs`：`sync_theme_to_dir_with_hooks` 将 `save_managed_ledger` 移入 `stage_dir` 备份保护区间内（并备份原 `.catstella-managed.json`），仅在资产、主题、账本三者全部落盘成功后才清理 `stage_dir`；若提交或账本写盘失败且恢复成功则还原旧文件并清暂存，若恢复本身也失败则**保留 `.stage-*` 恢复目录并在错误中返回完整路径与失败原因**。`delete_managed_theme` 删主题前亦先备份并在账本写入失败时还原或保留备份路径。
   - `content_pack.rs`：`apply_selection_and_receipt` 显式区分 `CleanRollback` 与 `DirtyRestoreFailed`；`save_pack_receipt` 或二段写盘失败时逐项检查恢复结果——仅当旧 `dream_skin.json` 与 `settings.json` 均成功恢复时才删除未使用的新增资产；任一恢复失败时置 `created.committed = true`（**绝不删掉磁盘配置仍在引用的新增资产**）、写出 `pack-recovery-<ms>.json` 快照并在报错中给出恢复文件路径与具体错误、绝不声称“已回滚”。
   - **隔离证据**：`cargo test -- agy_theme_plugin content_pack` **15/15 PASS（0 warnings）**，包含：
     - `agy_theme_plugin::tests::final_audit_second_slot_and_ledger_failure_rollback_and_dirty_backup_retention`（第二槽失败、账本写入失败回滚、账本写入失败叠加恢复失败保留 `.stage-*` 备份目录与路径）；
     - `content_pack::tests::final_audit_receipt_failure_restores_cleanly_or_preserves_assets_and_recovery_on_restore_failure`（凭据写入失败且恢复成功→旧哈希/选择不变且清理未用资产；凭据写入失败且恢复失败→保留仍被引用新增壁纸/角色资产、生成 `pack-recovery-*.json` 且报错不含“已回滚”）；
     - 既有 `p0_delete_preserves_foreign_shared_jsonc_and_uncertain_assets_and_zip_excludes_unrelated` 仍通过。

3. **顺手小修：`tracker.js` 默认非读者门控与静态弹窗重复读数不续命**：
   - `Catstella-web/Gemini-Web-Companion/content/tracker.js`：初始 `_isQuotaReader = false`（fail-closed 直至后台选主）；`fetchUsageLedger` 统一拦截非手动的 `page-load / after-turn / visible / after-reset / periodic / 延迟重试 / scope 切换重刷`，降级时清除待触发重试计时器；`mergeQuota` 对 `resetSource === 'native-dialog'` 重复相同百分比与重置边界的读数保留原 `fiveFetchedAt` / `weeklyFetchedAt` / `fetchedAt`。
   - **隔离证据**：`node --test test/runtime.test.cjs` **30/30 PASS**（含新增 `tracker defaults to non-reader until elected, gates automatic refreshes, and static dialog repeats do not refresh sample timestamps`）。

### 2. 剩余明确断点（留待下轮收口）

1. **跨端同一 `eventId` 共享消费 / ACK 协议（尚未改造）**：
   - 当前 Desktop `renderer.cjs`（142–157）与 Web `widget.js`（2208–2259）仍各自维护本地 `claimedEventIds` / `claimedAgyEventIds` 集合；桌宠隐藏/切换焦点或通知归属交接时，同一 `eventId` 仍可能在另一端补弹一次。
   - **续接方案**：在 Desktop Bridge（`companion_bridge.rs` / `state.rs`）维护短生命周期有界已消费 `eventId` 集合（含静音/隐藏消费），Desktop 与 Web 展示或静音抑制时共同向桥端上报 ACK 并在快照/心跳回包同步已消费 ID，同时更新 `test/notice-dedup-browser.cjs` 等旧通知用例以验证跨端交接零重复。
2. **多标签真实 `/usage` 请求次数与真实页面采样/CPU 实测（未测）**：
   - 现有 `test/reading-glass-benchmark.cjs --matrix` 仅覆盖合成长对话滚动/虚拟化 P95 与 JS 堆，**不能证明**真实多标签 `/usage` 并发请求次数、真实采样行为与真实页面稳态 CPU 占用；多标签实际请求计数与真实页面 CPU/内存采样记为明确未测项，待真机或 Playwright 真实多标签桥接联测补齐。
3. **其余发版前门禁不变**：真实已登录 `gemini.google.com` Agent DOM 核验、真实发布者证书指纹钉死（`TRUSTED_PUBLISHER_THUMBPRINT`）端到端自动更新、以及未触及运行中 Catstella/Electron/未提交发布。

---

## 十五、2026-12-25 候选前最后三项 P1 收口（交回 Astra 针对性只读终审）

按终审 GO 后给定的三个明确任务逐项落盘并隔离实测，不扩功能、不跑大回归、不动 Electron、未发布/提交：

### 1. P1① Windows 大小写不敏感共享资源路径保护
- **修改文件**：[`src-tauri/src/agy_theme_plugin.rs`](../src-tauri/src/agy_theme_plugin.rs)
- **实现要点**：
  - 新增 `normalize_asset_ref_key`：统一清洗 `\` → `/`、去除前导 `./`、压缩重复 `/` 并做 ASCII 小写归一化（`assets/<lower_name>`）；同步写入前对既有主题与资产亦走大小写不敏感归属核验。
  - `collect_all_theme_asset_refs` 大小写不敏感扫描 `.json`/`.JSON` 主题文件；任一主题包含无法可靠归约到 `assets/<file>` 的歧义路径（如 `../`、绝对路径、非常规结构）或解析失败时，返回 `Err(())` 触发保守策略，**保留全部资产**。
  - `delete_managed_theme` 删除孤儿资产前按归一化 key 比对引用集合。
- **隔离证据**：`agy_theme_plugin::tests::p1_case_insensitive_shared_asset_reference_and_uncertain_ref_preserved` **PASS**（验证外来 `ForeignCaseRef.JSON` 引用 `assets/ALPHA-home.png` 与 `.\ASSETS\BETA-home.PNG` 时保留 `alpha-home.png` / `beta-home.png`、清理无引用 `gamma-home.png`，以及 `../catstella-themes/assets/delta-home.png` 歧义路径保资产）。

### 2. P1② 跨端通知原子消费（Bridge 唯一裁决）
- **修改文件**：
  - Desktop：[`src-tauri/src/state.rs`](../src-tauri/src/state.rs)、[`src-tauri/src/companion_bridge.rs`](../src-tauri/src/companion_bridge.rs)、[`src-tauri/src/main.rs`](../src-tauri/src/main.rs)、[`src-tauri/scripts/tauri-widget-api.js`](../src-tauri/scripts/tauri-widget-api.js)、[`Antigravity-Cat-Widget/src/renderer/renderer.cjs`](../Antigravity-Cat-Widget/src/renderer/renderer.cjs)
  - Web：[`Catstella-web/Gemini-Web-Companion/background.js`](../../../Catstella-web/Gemini-Web-Companion/background.js)、[`Catstella-web/Gemini-Web-Companion/content/widget.js`](../../../Catstella-web/Gemini-Web-Companion/content/widget.js)、[`Catstella-web/Gemini-Web-Companion/test/notice-dedup-browser.cjs`](../../../Catstella-web/Gemini-Web-Companion/test/notice-dedup-browser.cjs)
- **实现要点**：
  - `state.rs` 新增有界 `NoticeClaimLedger`（128 条）与 `SharedApp::claim_notice_event(event_id, surface, muted)`，在 `state.runtime` 互斥锁内原子裁决消费权；`build_snapshot` 与 `build_companion_state_payload` 统一经 `resolve_agy_notice_owner` 判定归属、暴露 `claimedNoticeIds`，并在 `owner == "none"`（全局静音）时自动以 `"muted"` 消费活跃事件。
  - `companion_bridge.rs` 新增 `POST /companion/claim-notice`（校验 `X-Catstella-Client`），`main.rs` + `tauri-widget-api.js` 新增 `widget_claim_notice` / `widgetApi.claimNotice`。
  - Desktop `renderer.cjs` 与 Web `widget.js` 统一采用完全一致的规范事件键（`wait:<eventId>` / `err:<eventId>` / `done:<eventId>`），两端展示前均须先经 Bridge 原子认领（`granted === true`）才弹出，静音/隐藏态以 `muted: true` 消费且非当前 owner 表面不抢占消费权。
- **隔离证据**：
  - `cargo test -- agy_theme_plugin companion_bridge state`：**22/22 PASS（0 warnings）**，含 `companion_bridge::tests::p1_atomic_notice_claim_across_pet_minidock_web_mute_reconnect_and_same_step`（覆盖桌宠→Mini Dock→Web→桌宠、静音恢复不补弹、刷新/重连不重播、同步骤新 `eventId` 正常放行、以及 4 线程并发争抢仅 1 胜出）。
  - `npm.cmd run prepare:frontend` + `node tools/verify-pet-low-power-motion.cjs`：**PASS**。
  - `node test/notice-dedup-browser.cjs`：**PASS**（`atomic-bridge pet->minidock->web->pet, mute-no-replay, reconnect-no-replay, same-step-new-event`）。

### 3. P1③ Web 选主生命周期收紧 + 同上下文三合成标签实测
- **修改文件**：
  - [`Catstella-web/Gemini-Web-Companion/content/tracker.js`](../../../Catstella-web/Gemini-Web-Companion/content/tracker.js)
  - [`Catstella-web/Gemini-Web-Companion/content/widget.js`](../../../Catstella-web/Gemini-Web-Companion/content/widget.js)
  - [`Catstella-web/Gemini-Web-Companion/test/runtime.test.cjs`](../../../Catstella-web/Gemini-Web-Companion/test/runtime.test.cjs)
  - 新增 [`Catstella-web/Gemini-Web-Companion/test/multi-tab-quota-browser.cjs`](../../../Catstella-web/Gemini-Web-Companion/test/multi-tab-quota-browser.cjs)
- **实现要点**：
  - `tracker.js` `fetchUsageLedger` 内部 3 次重试循环在每次实际 `fetch` 前（含 800ms / 2000ms 退避等待后）及触发 `KG_USAGE_FALLBACK` 前均重新核验 `!document.hidden && this._isQuotaReader === true` 与 `scope === this.accountScope()`，降级/隐藏/切账号立即中止重试。
  - `tracker.js` `checkRoute` 切换账号时立即撤销旧租约（`_isQuotaReader = false`、清理待触发计时器与旧重置签名），不再沿用旧账号读者资格发请求；`widget.js` 侦测到 `currentScope` 变化立即发心跳请求重新选主，且回包核对 `currentScope === sentScope` 防串租约。
- **隔离证据**：
  - `node --test test/runtime.test.cjs`：**30/30 PASS**（已更新切账号撤销旧资格断言）。
  - `node test/multi-tab-quota-browser.cjs`：**PASS**（同一浏览器上下文 3 合成标签接入真实 `background.js` 选主仲裁器）：
    - `{"ok":true,"tabs":3,"totalUsageRequests":5,"perTab":{"tab1":2,"tab2":2,"tab3":1},"retryAbortedOnDemotion":true,"independentWindowExpiry":true}`
    - 冷启动选主前 3 标签共 `0` 次 `/usage`；首轮选主 Tab1(scope `0`)=1、Tab2(同账号背景)=0、Tab3(scope `1`)=1；隐藏 Tab1 交接 Tab2 后 Tab1 `0` 追加、Tab2=1；Tab2 切 `/u/2` 立即撤旧租约（选主前 `0` 请求），重选后发 1 次 `/usage?authuser=2`；Tab1 500 失败退避期隐藏降级，第 0 次失败后即中止重试（`0` 次多余重试）；5h 与周额度在 `desktopQuota()` 中各自独立过期且保留真实 `0%`。

### 4. 正式发布前保留的三道门槛（未变）
1. 真实已登录 `gemini.google.com` Agent DOM 核验（`agentAvatarEnabled` 维持默认关闭）。
2. 发布者代码签名证书指纹钉死（`TRUSTED_PUBLISHER_THUMBPRINT`）与重启自动更新实测（当前 fail-closed 保持禁用）。
3. 正式安装包与真机验收。

---

## 十六、2026-12-25 0.9.0 本地隔离候选最终收口与冻结记录

按 Astra 终审收尾指令，仅修复最后两处通知边界缺陷并补充三项专项断言，保持既有资产保护与额度逻辑不变、未扩功能、未跑全集、未安装、未发布；完成后正式**冻结 0.9.0 本地隔离候选**，进入隔离体验验收阶段。

### 1. 最后两处修复
1. **禁止隐藏/非选主标签抢占或静音消费前台通知**：
   - [`src-tauri/src/state.rs`](../src-tauri/src/state.rs)（`claim_notice_event`）：先处理全局静音 `owner == "none"`，再严格校验 `surface_owns`，最后才允许当前合法 owner 的表面级 `muted: true` 消费；非当前 owner 表面（即便传 `muted: true`）一律返回 `wrongOwner: true, consumed: false`。
   - [`Catstella-web/Gemini-Web-Companion/background.js`](../../../Catstella-web/Gemini-Web-Companion/background.js)：新增 `electNoticeReceiver()` 选出唯一可见通知接收标签（焦点可见优先，隐藏标签绝不中选），随 `KG_TAB_HEARTBEAT` 下发 `noticeReceiver`，并在 `KG_CLAIM_NOTICE` 入口拦截非中选标签（返回 `notNoticeReceiver: true, consumed: false`，不触达 Bridge）。
   - [`Catstella-web/Gemini-Web-Companion/content/widget.js`](../../../Catstella-web/Gemini-Web-Companion/content/widget.js)：隐藏标签或非 `isNoticeReceiver` 标签完全静默且不发送 `KG_CLAIM_NOTICE`；`owner === 'none'` 由 Bridge 统一消费。
2. **Bridge 通信失败 / `null` 响应严格 fail-closed**：
   - [`Catstella-web/Gemini-Web-Companion/content/widget.js`](../../../Catstella-web/Gemini-Web-Companion/content/widget.js)：移除 `res === null` 视为授权成功的兜底逻辑；仅接受明确 `res?.granted === true`，通信异常、扩展上下文失效或 Bridge 断连时不弹出、不错误标为已消费，待下次同步恢复后再正常认领。

### 2. 三项专项断言与最小隔离证据
- `cargo test -- companion_bridge state`：**14/14 PASS（0 warnings）** — 含 `p1_atomic_notice_claim_across_pet_minidock_web_mute_reconnect_and_same_step` 新增非 owner `muted: true` 不误消费断言。
- `node --test test/runtime.test.cjs`：**31/31 PASS** — 新增 `background elects one visible noticeReceiver and blocks hidden/non-receiver tabs from claiming or muting Bridge notices`。
- `node test/notice-dedup-browser.cjs`：**PASS**（`dual-tab-hidden-no-steal, null-bridge-fail-closed-and-recover, mute-recovery-no-replay, pet-handoff-same-step-new`）— 覆盖双标签竞争（隐藏页先收事件零请求、前台页正常弹一次）、`null` 通信失败不弹且恢复后正常弹一次、全局静音恢复不补弹、以及桌宠交接与同步骤新事件。

### 3. 测试边界准确标注与正式发布前三道门槛
- **合成环境边界标注**：`test/multi-tab-quota-browser.cjs` 与 `test/notice-dedup-browser.cjs` 均为**合成多标签环境**（人工覆写 `document.hidden` 并显式驱动选主与消息仲裁），用于验证请求计数控制与通知去重逻辑；**真实浏览器多标签焦点切换、扩展消息延迟与真实后台页面稳态 CPU 占用仍未实测**。
- **0.9.0 本地隔离候选状态**：**已冻结（可进入隔离体验验收，暂不发布）**。
- **正式发布前保留的三道门槛**：
  1. 真实已登录 `gemini.google.com` Agent DOM 核验（`agentAvatarEnabled` 维持默认关闭）。
  2. 发布者代码签名证书指纹钉死（`TRUSTED_PUBLISHER_THUMBPRINT`）与重启自动更新实测（当前 fail-closed 保持禁用）。
  3. 正式安装包与真机验收。
