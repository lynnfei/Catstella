# 多插件隔离共存与同机资源差值实测报告（2026-12-24）

> 对应评审主文档：[REVIEW_CATSTELLA_DIRECTION.md](REVIEW_CATSTELLA_DIRECTION.md)（第三、五、十节）。
> 本文记录在 100% 隔离临时环境中，对三款外部 Antigravity 插件与 Catstella 原生 Tauri 桌面端进行真实多进程共存验证与同机 CPU / 内存 / 滚动 FPS 差值测量的客观结果。

## 一、测试环境与隔离边界

- **宿主与运行时**：Windows（x64），Node.js `v22.23.2`，Microsoft Edge 独立隔离配置（`--user-data-dir` 位于 `%TEMP%\catstella-coexist-lab-1224\`，`--remote-debugging-port=0 --remote-debugging-address=127.0.0.1`），165 Hz 显示刷新率。
- **被测组件与精确版本**：
  - **Catstella Desktop**：本地工作树 Tauri debug 二进制（`catstella-tauri.exe`，`--isolated --data-dir=<temp> --host-cdp-port=<port> --bridge-port=<free> --no-transcripts --no-hotkeys`，默认 `--gpu-mode=low-mem` 禁用 WebView2 GPU）。
  - **AGY Console（`agy-monitor`）**：`v1.6.5`，commit `42ac81c`（2026-12-20），MIT 许可。通过 `resolvePaths({ appDataDir, hostAsarPath: '', devToolsActivePortFile, allowLiveCdp: true })` 与 `createCdpThemeBridge` 隔离运行（**不触发 `asar_apply_worker` 或实机快捷方式修改**）。
  - **Agy Powertools（`agy-powertools`）**：`v2.20.20`，commit `daef6b3`（2026-12-24），MIT 许可。通过 `startNativeIntegration` + `startSidecarWebUi` 指定隔离 `home` / `dataDir` / `portFile` 运行（禁用快捷方式与自动重启钩子）。
  - **OrangeOrca（`gemini-chan-antigravity-pet`）**：`v2.1.0`，commit `611002d`（2026-12-21），软件 MIT（`assets/` 与 `docs/images/` 美术素材明确排除在 MIT 之外，本次仅作运行态隔离实测，未复制任何代码或美术资产）。通过本地 `electron.exe`（Electron `45.1.0`）指定 `GEMINI_CHAN_DATA_DIR=<temp>` 与 `--user-data-dir=<temp>` 隔离启动真实桌面宠。
- **隔离仿真宿主页面**：本地回环 HTTP 工作台（`http://127.0.0.1:<port>/`，标题 `Catstella Coexist Lab - Antigravity`），包含 `.agy-sheet`、200 轮长对话（用户气泡 + Assistant Markdown + 代码块 + 表格）、`.surface-composer-card` + `#antigravity.agentSidePanelInputBox` + `<textarea>`、`[data-testid="model-selector-trigger/panel"]`、IME 候选框探针、`[data-agy-management-page="1"][data-testid="agy-powertools-page"][data-agy-powertools-root="panel"]` 及 `window.nY` 额度缓存。
- **安全核验**：全程未修改真实 `%USERPROFILE%\.gemini\config\*`、`%APPDATA%\Antigravity\*`、`%USERPROFILE%\.antigravity-cat-widget\*` 或 Antigravity `app.asar`；仅按子进程 PID 清理测试进程，用户实时运行的 `Catstella`（`PID 29904`）与 `Antigravity` 实例零干扰。

## 二、真机多进程共存验证矩阵与发现缺陷

### 1. 实测暴露并当场修复的两个 Catstella 共存缺陷

1. **AGY Console `v1.6.5` 汉化越界（已修复并复测通过）**
   - **现象**：实测 `agy-monitor v1.6.5` 通过 CDP 注入了 7 个真实节点：`#agy-monitor-cdp-theme`、`#agy-monitor-composer-style`、`#agy-monitor-native-hud`（挂载于 `#root` 内）、`#agy-monitor-ambient-stage`、`#agy-monitor-ambient-composer`、`#agy-monitor-ambient-pill`、`#agy-monitor-native-hud-portal`。此前 [localize.cjs](../Antigravity-Dream-Skin/src/host/localize.cjs) 仅按旧版 `v1.0.8` 排除了 `#agy-monitor-cdp-hud*`，开启 Catstella 民间汉化后，实测将 `#agy-monitor-native-hud` 与 `#agy-monitor-ambient-pill` 内的英文探针 `"Settings"` 改写成了 `"设置"`。
   - **修复**：将 `preserveManagementPage` 排除选择器扩展为 `[data-agy-management-page],[data-agy-powertools-root],[data-testid="agy-powertools-page"],[id^="agy-monitor-"]`。复测 `consoleBleed = []`。
2. **Powertools 管理页被 Catstella 皮肤扫描打标（已修复并复测通过）**
   - **现象**：开启 Catstella 宿主皮肤（`dreamSkin.enabled = true`）时，[theme.cjs](../Antigravity-Dream-Skin/src/host/theme.cjs) 的 `scan()` 对 `.agy-sheet` 内的 `<section data-agy-management-page="1">` 打上了 `data-agy-dream-chrome`（`mgmtHasDreamAttr = true`），会覆盖第三方插件管理页原有背景。
   - **修复**：在 `theme.cjs` 新增 `externalPlugin` 跳过守卫（`[data-agy-management-page],[data-agy-powertools-root],[data-testid="agy-powertools-page"],[id^="agy-monitor-"]`），覆盖文章、表格与通用元素扫描循环。复测 `mgmtHasDreamAttr = false`、`consoleDreamMarked = 0`。

### 2. 共存通过矩阵（修复后重跑全绿）

| 套件 | 测试场景与启动/退出顺序 | 实测结论 | 关键观测事实 |
| --- | --- | --- | --- |
| **1A** | AGY Console 管全部外观（`wp-1` + `glass` + `sakura` + HUD），Catstella 管桌宠与额度（`dreamSkin=false`） | **PASS** | 7 个 Console DOM 节点完整；零双壁纸；无 `agy-dream-active-v2`；输入框草稿、模型菜单、IME 候选框无遮挡；Catstella 同端口读到 `quota5h=78, quotaWeekly=64, agyNoticeOwner="desktop"` |
| **1B** | AGY Console 在场 + Catstella 开启独立汉化（`uiLanguage="zh-CN"`，`dreamSkin=false`） | **PASS**（修复后） | 宿主侧栏 `Settings -> 设置`；Powertools 管理页与 Console `native-hud` / `ambient-pill` 均保持原英文，零越界 |
| **1C** | 槽位拆分：Console 让出壁纸（`backdropEnabled=false`）保留输入框样式与 HUD，Catstella 接管壁纸（`dreamSkin=true`） | **PASS** | 仅存 `#agy-dream-wallpaper-v2`，无 `#agy-monitor-cdp-theme`；Console `#agy-monitor-composer-style` 与 HUD 完好；`consoleDreamMarked = 0` |
| **1D-A** | 正序退出：Console 先启 → Catstella 开皮肤 → Catstella 移除皮肤并退出 | **PASS** | `#agy-dream-wallpaper-v2` / `agy-dream-active-v2` 清除干净，Console 输入框样式与 HUD 100% 保留 |
| **1E** | 反序退出 + Mini Dock：Catstella `mini-dock` 与 Console 并行 → Console 退出 | **PASS** | `agyNoticeOwner` 稳定保持 `"web"`（桌面端静默）；Console 退出后 DOM 清零，Catstella 桥接保持健康 |
| **2** | Agy Powertools `v2.20.20` + Catstella（同时开皮肤与汉化，共享同一 `DevToolsActivePort`） | **PASS**（修复后） | Powertools Sidecar Web UI HTTP `200`，`debugPortReached=true` 且命中工作台目标；管理页零汉化越界且 `mgmtHasDreamAttr=false`；Catstella 退出后 Powertools 仍维持连接 |
| **3** | OrangeOrca `v2.1.0` Electron 桌宠 + Catstella `Mini Dock` | **PASS** | 双方单实例锁、目录、端口互不冲突；Catstella `Mini Dock` 保持静默（`agyNoticeOwner="web"`），无第二只常驻完整桌宠 |
| **4** | 三方组合：AGY Console + Powertools + Catstella 同端口并行，依次退出 Catstella → Console | **PASS** | 三方同时连接同一 CDP 端口无争抢；Catstella 先退不伤 Console/Powertools；Console 再退后自身清理干净且 Powertools 仍在线 |

### 3. AGY Console `v1.6.5` 外观槽位可拆分性（源码 + 真机实证）

回答评审稿第五节问题「Console 哪些外观项能单独让出，哪些只能整组互斥」：

- **可独立让出**：
  1. **宿主壁纸**（`backdropEnabled` / `activeWallpaperId`）：独立走 `wantCdpCssFor()` → `#agy-monitor-cdp-theme`，可单独关闭让给 Catstella（套件 1C 已实证）。
  2. **桌面宠物**（`extensions/desktop_pet/AgyDesktopPet.cs`）：独立 C# 伴生进程，与壁纸和 HUD 完全解耦。
  3. **宿主界面汉化**（`prefs.language`）：独立开关。
- **CDP 模式下同属 `syncHudAll()` 挂载组**：
  - 悬浮遥测 HUD（`#agy-monitor-native-hud`）、输入框美化（`#agy-monitor-composer-style`）与氛围特效（`#agy-monitor-ambient-stage`/`pill`）在 CDP 模式下均由 `hudEnabled === true && hudInjectionMode !== 'uia'` 统一触发挂载；在该组开启的前提下，输入框可单独设 `composerStyle: "default"` 关闭、氛围特效可单独设 `ambientEffect: "none"` 关闭。
- **补充边界**：`agy-powertools` 在真实 Antigravity 宿主中会进一步解析真实前端 `/main.js` 内部打包符号以挂载原生 React 控件；本隔离工作台仅提供最小 `/main.js` 桩脚本，因此套件 2 验证的是 **CDP 同端口共享、Sidecar Web UI、目标匹配、`[data-agy-management-page]` 汉化/皮肤隔离与退出恢复**，未模拟 Powertools 对真实 Antigravity 闭源前端包的 React Fiber 注入。

### 4. OrangeOrca `v2.1.0` Win32 置顶与窗口重叠实测

通过 Win32 `EnumWindows` / `GetWindowLong(GWL_EXSTYLE)` / `GetWindowRect` 实测结果：

| 组合 | OrangeOrca 可见窗口与属性 | Catstella 可见窗口与属性 | 矩形重叠数 |
| --- | --- | --- | --- |
| 双方均开完整桌宠 + `alwaysOnTop=true` | 3 个独立置顶透明穿透窗（`WS_EX_TOPMOST \| WS_EX_LAYERED \| WS_EX_TRANSPARENT`）：`Desktop Pet`（`640×320`）、`Quota Ring`（`340×424`）、`Context Ring`（`340×424`），均锚定右下角 | 1 个主置顶透明穿透窗（`360×604`，`WS_EX_TOPMOST \| WS_EX_TOOLWINDOW \| WS_EX_LAYERED \| WS_EX_TRANSPARENT`），默认亦在右下角 | **3**（视觉上两只角色重叠，因双方外框均为穿透窗，空白区不拦截点击） |
| OrangeOrca 开桌宠 + Catstella 切 `Mini Dock` | 同上（3 窗） | 外框仍为 `360×604` 穿透窗，仅保留右下角小胶囊命中区 | 外框仍交叠（需拖动任一方或将 OrangeOrca 切至 `side: "left"` 避免胶囊贴近环边缘），但视觉上已无第二只角色 |
| OrangeOrca `alwaysOnTop=false` + Catstella `Mini Dock` | **0 个可见窗口**（当 Antigravity 非前台焦点时 OrangeOrca 自动隐藏） | 1 个 `Mini Dock` 窗 | **0** |

## 三、同机 CPU / 内存 / 滚动 FPS 差值基准（无自沾染单次采样）

> 测量方法：所有场景复用同一隔离 Edge 200 轮长对话宿主，启动前静置稳态等待，每阶段持续 5 秒、每 1.5 秒执行单次无自沾染 `Win32_Process` + `Get-Process` 全进程树采样（递归统计所有子孙进程，严格排除采样器自身进程）。CPU 以**单核百分比**计（`ΔTotalProcessorTime / ΔWallTime × 100%`）；内存记录 **Private Bytes（私有提交，核心指标）** 与 **Working Set（工作集）**；`hidden` 阶段通过 CDP 将宿主窗口最小化并等待 1.5 秒后测量。

### 1. 各场景整机总计与分组明细

| 场景 | 空闲 Total Priv / WS (MB) | 空闲 CPU（单核%） | 200 轮滚动 Total Priv (MB) / CPU% / FPS | 宿主最小化 Total Priv (MB) / CPU% | 组件自身独立占用（Idle Priv / WS / CPU%） |
| --- | --- | --- | --- | --- | --- |
| **S0：宿主基线（Edge 200 轮）** | 437.1 / 770.3（冷启回落至稳态 ~344） | 0.0% | 389.5 / 1.65% / **163.6 FPS** | 336.8 / 0.0% | 宿主稳态参考：~344 MB Priv / 553 MB WS / 0% CPU |
| **S1：宿主 + Catstella（Pet，关皮肤）** | 468.1 / 886.8 | 23.58% | 481.2 / 13.85% / **164.4 FPS** | 465.4 / 19.82% | Catstella（7 进程）：**123.8 / 334.0 MB**，CPU **23.58%**（见下因） |
| **S2：宿主 + Catstella（Mini Dock，关皮肤）** | 468.5 / 904.5 | 5.39% | 465.9 / 4.10% / **164.9 FPS** | 427.6 / 1.61% | Catstella（7 进程）：**115.9 / 324.7 MB**，CPU **5.01%**（最小化 **0.92%**） |
| **S3：宿主 + Catstella（Pet，开皮肤）** | 550.8 / 997.3 | 28.55% | 562.3 / 10.07% / **163.6 FPS** | 535.3 / 21.14% | 宿主因皮肤增加 **+75.5 MB Priv**（344→420），滚动仍 **163.6 FPS** |
| **S4：宿主 + AGY Console `v1.6.5`（壁纸+玻璃+樱花+HUD）** | 562.2 / 814.8 | 37.28% | 564.4 / 24.79% / **73.5 FPS** | 448.2 / 0.52% | Console Node（2 进程）：**66.4 / 62.7 MB**，CPU **0.53%**；**宿主内增量 +151.5 MB Priv、+36.8% CPU**（最小化回落至 0.52%） |
| **S5：宿主 + AGY Console + Catstella（Pet，关皮肤）** | 668.6 / 1122.3 | 33.62% | 674.4 / 49.28% / **129.6 FPS** | 655.6 / 21.44% | 相对 S4 叠加 Catstella：**+120.1 MB Priv**，Catstella CPU 23.1% |
| **S6：宿主 + AGY Console + Catstella（Mini Dock）** | 624.2 / 983.8 | 2.59% | 559.8 / 8.38% / —¹ | 622.3 / 39.64%² | 相对 S4 叠加 Mini Dock：**+115.1 MB Priv**，空闲 CPU 仅 **2.39%** |
| **S7：宿主 + Agy Powertools `v2.20.20`** | 613.7 / 670.8 | 0.0% | 529.7 / 0.24% / —¹ | 498.2 / 0.0% | Powertools Node（2 进程）：稳态 **89.0–100.4 MB Priv**（冷启首帧 125 MB），CPU **0.0%** |
| **S8：宿主 + Powertools + Catstella（Pet，关皮肤）** | 619.9 / 911.1 | 18.37% | 599.3 / 23.37% / —¹ | 621.5 / 19.48% | Powertools **89.8 MB / 0.2% CPU**；Catstella **122.8 MB / 18.2% CPU** |
| **S9：宿主 + OrangeOrca `v2.1.0`（Electron 桌宠）** | 816.6 / 1151.5 | 5.41% | 768.5 / 7.17% / **158.0 FPS** | 754.2 / 3.17% | OrangeOrca（6 Electron 进程）：稳态 **356.3–365.6 MB Priv / 646–655 MB WS**（冷启 427 MB），CPU **2.9%–5.4%** |
| **S10：宿主 + OrangeOrca + Catstella（Mini Dock）** | 896.4 / 1455.9 | 7.81% | 896.3 / 8.41% / **164.7 FPS** | 851.2 / 2.68% | OrangeOrca **359.0 MB / 1.3% CPU** + Catstella Mini Dock **116.1 MB / 6.5% CPU**（最小化 1.0%） |

> 注¹：S6/S7/S8 连续切窗后隔离 Edge 窗口被后台遮挡触发 Chromium `rAF` 节流（测得 `fps=0`），首轮未遮挡同测中 S6 为 `132.8 FPS`、S7/S8 均为 `165.1 FPS`（零掉帧）。
> 注²：S6 `hidden` 末尾出现 Catstella 短时瞬态峰值（进程数短升至 10），同配置在 S2/S10 最小化稳态均为 `0.9%–1.0% CPU`、`118–121 MB Priv`。

### 2. 关键性能结论与定位

1. **内存对比（Catstella 显著轻于 OrangeOrca Electron 桌宠）**：
   - Catstella 全进程树（Rust 主进程仅 `9.9–10.9 MB` + 6 个 WebView2 子进程）私有内存仅 **`116–142 MB`**（Working Set `325–351 MB`）；作为对照，本机实时运行的正式 release 版 `Catstella.exe` 主进程为 `29.6 MB WS / 50.2 MB Priv`。
   - OrangeOrca Electron 45 桌宠（3 个透明窗口对应 6 个 Electron 进程，含单个 `165.9 MB` 渲染/GPU 进程）稳态私有内存 **`356–427 MB`**（Working Set `646–711 MB`），约为 Catstella 的 **3 倍**。
   - AGY Console 与 Powertools 的 Node Sidecar 本身均在 **`66–90 MB`** 私有内存区间；真正吃内存与帧率的是 AGY Console 开启整套 CDP 壁纸 + 玻璃输入框 + 樱花粒子后在**宿主进程内部**产生的 `+151 MB Priv`、`+25%–37% CPU` 及 200 轮滚动掉帧（`164 → 73.5–129.6 FPS`）。
2. **重要发现：Catstella `Pet` 模式的空闲 CPU 偏高根因（高价值后续优化项）**：
   - 进程明细显示：`catstella-tauri` Rust 主进程自身几乎零消耗（`0.062s`），消耗集中在单个 WebView2 合成进程（`Pet` 模式 `2.938s` vs `Mini Dock` 模式 `0.547s`，差 **5.4 倍**）。
   - **根因**：Catstella 默认 `--gpu-mode=low-mem` 为省内存关闭了硬件 GPU（`--disable-gpu`），导致 `360×604` 透明分层窗口走 CPU 软件合成；而 `Pet` 模式默认运行 `widget.css` 的 `@keyframes agy-breath` 与 `side-quota.css` 的 `sq-gem-gleam` / `sq-gauge-sheen` / `sq-quota-flow` 无限循环 CSS 动画，在 165 Hz 屏幕上触发持续软渲染重绘（单核 `18%–24%` CPU，且在未启用 `hostWindowOnly` / `reducedMotion` 时宿主最小化也不会自动停帧）。切换 `Mini Dock` 隐藏角色动画后，CPU 立即降至 **`0.9%–5.0%`**。
   - **后续优化建议（已记录，未在本轮擅改渲染样式）**：在 `--gpu-mode=low-mem` 或静置/宿主隐藏态下自动暂停或降频呼吸/流光 CSS 动画，可将 `Pet` 模式待机 CPU 压回 `Mini Dock` 同级的 `1%–5%`，同时保持 `~120 MB` 内存优势，全面优于 Electron 方案。
