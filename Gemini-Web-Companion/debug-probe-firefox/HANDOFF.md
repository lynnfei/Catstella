# HANDOFF · 星语探针FF 交付与审阅交接（2026-11-29）

> 交接对象：代码审阅者（Gemini / Antigravity）。
> 目的：审阅 `debug-probe-firefox/` 是否可正式 merge 进仓库，并决定探针工具的采纳方式。
> 结论先行：**本目录为纯新增交付，未修改任何现有文件**（`git status` 可验证：唯一相关条目是 `?? Gemini-Web-Companion/debug-probe-firefox/`；同工作树中 `skin.css/skin.js/skin-browser.cjs` 的 M 状态是用户在本次交付之前就存在的在途改动，与本交付无关）。

---

## 1. 背景与任务

用户报告：Firefox 上使用 Gemini 网页端 + Catstella 主扩展**明显卡顿**（Chromium 系无此问题），原因不明。本次任务三段：

1. **适配 Firefox 版开发监听探针**（基于 Chromium 版 `../debug-probe/` v0.2.0）；
2. **只读排查主扩展代码**，定位 Firefox 特有卡顿嫌疑；
3. **实机测量归因**（用户实装探针复现，探针回传数据定罪）。

约束：**不修改任何现有代码**（诊断优先，修复另立 roadmap）。全程遵守。

## 2. 交付物清单（全部新增）

| 文件 | 作用 | 备注 |
| --- | --- | --- |
| `manifest.json` | MV3 Firefox 清单 | `background.scripts` + gecko id `kg-debug-probe-firefox@antigravity` + `strict_min_version 115` |
| `probe.js` | 内容脚本：只读采样 + 性能监听 | 见 §4 设计决策 |
| `background.js` | event page：回传 17877 + 状态维护 | 顶层同步注册 onMessage（event page 唤醒要求） |
| `popup/popup.html` + `popup/popup.js` | 状态面板 + **一键授权站点权限** | Firefox MV3 特有必需品，见 §4-2 |
| `collector.cjs` | 本机收集器（零依赖 Node ≥18，127.0.0.1:17877） | NDJSON 落盘 `capture/`，控制台中文摘要 |
| `report.cjs` | 离线归因报告（jank × mutation × 标记交叉） | `node report.cjs` 直接跑 |
| `README.md` | 使用说明（载入/授权/复现/A-B 对比/收尾） | — |
| `capture/*.ndjson` | **实测数据（非代码）** | 2026-11-29 会话 1016 条。**merge 时不应入库**，见 §7-6 |

## 3. 与 Chromium 版（`../debug-probe/` v0.2.0）的关系

- DOM 采样逻辑（thinking/upload/edit 三类 + 壁纸时间线指纹法）**逐段移植保持一致**，便于跨浏览器 A/B 对比；
- 差异全部来自 Firefox 平台：background 形态、权限模型、回传双通道（§4）；
- **新增**性能监听层（Chromium 版没有）：`jank` / `perf` / `longtask` / `loaf` / `inputdelay` / `marker` / mutation 风暴计数；
- 未抽取公共模块以避免触碰 Chromium 版文件（红线约束）。merge 时是否抽 shared 由审阅者拍板（§7-2）。

## 4. 关键设计决策（审阅重点）

1. **`background.scripts` 而非 `service_worker`**：Firefox MV3 不支持 service worker，event page 要求 onMessage 顶层同步注册（已做）。
2. **一键授权 popup 是必需品而非锦上添花**：Firefox MV3 的 `host_permissions` 为用户手动授权制（临时载入 `about:debugging` 也不自动授权），不授权则内容脚本根本不注入。popup 提供 `permissions.request({origins})` 一键授权 + 注入状态/回传状态诊断。
3. **回传双通道**：background fetch 优先；失败（含权限缺失、event page 状态异常）降级为内容脚本直连 POST `Content-Type: text/plain`（简单请求跳过 CORS 预检；收集器 CORS 全开兜底）。实测主通道 `via:"bg"` 100% 成功，降级路径冒烟通过。
4. **只读红线继承**：绝不修改页面、绝不发送消息、绝不触发交互、绝不 preventDefault；标记监听全部 `{passive:true, capture:true}` 或仅记录。探针自身开销：每 2s 一次批量回传 + 每 300/400/500ms 三类轻量轮询（可用 `localStorage['kg-probe-ff-dom-sample']='0'` 单关 DOM 采样，性能监听不受影响）。
5. **壁纸指纹法**沿用 v0.2.0：data URL 不落原文，记 `len + 4 采样字符`，实测足以区分 0.98-1.69MB 的不同壁纸且省流量。
6. **端口 17877 与 Chromium 版复用**：两者不会同时需要；collector.cjs 对 EADDRINUSE 有中文提示。
7. **`longtask` 在当前 Firefox 未产出条目**（feature-detect 自动跳过），主线程阻塞证据由 `inputdelay`（PerformanceEventTiming）承担 —— 实测有效（dur 即任务时长，delay≈0），这一经验已写入 §6。

## 5. 实测归因结论（2026-11-29，1016 条数据）

> 详细数据：`capture/kg-probe-firefox-20261129.ndjson`，重跑 `node report.cjs`。

| 场景 | 实测 | 判定 |
| --- | --- | --- |
| 壁纸交叉淡入 | 15min 内 4 次 xfade（0.98-1.69MB data URL），**每次 xfade-start 后 1-2s 内必现 285-867ms 停顿**（四轮全中） | 🔴 单次最大停顿源 |
| 流式输出 | mutation 峰值 add 586/s、attr 241/s，DOM 2831→3034，每 1-3s 一次 103-582ms jank + 616ms 主线程任务×8 | 🔴 持续卡顿源 |
| 滚动 | mut 冻结状态下连续 14 次 109-854ms jank + 30s 内 412 条事件阻塞（120-200ms/条） | 🔴 合成层重采样 |
| 标签页激活/回切 | 无 xfade 也复现 440-448ms；有挂起 xfade 时达 721ms | 🔴 同 ① 机制的首帧版 |
| 静止页面 | 空闲窗口零 jank 零阻塞 | ✅ 常驻定时器（tracker/usage）全部无罪 |

机制对应（只读排查阶段定位的代码位置）：

1. **xfade/激活停顿** = 壁纸交叉淡入（`content/wallpaper.js` start()）叠加 skin.css 58 处 backdrop-filter 玻璃栈（`[data-kg="card"]` blur(25px) 等）；Gecko/WebRender 每帧重光栅 backdrop，无 Chromium 缓存路径。skin.css:941 注释佐证团队已踩过 Gecko backdrop 采样坑。
2. **流式卡顿** = mutation 风暴 × skin.css:382/522 嵌套 `:has()` 失效重算 + 玻璃卡增高重光栅 + `content/fade.js` ResizeObserver 读写交错（读 4-5 rect + 写 6 项全屏层 style）。
3. **滚动卡顿** = 10-11 张玻璃卡在（可模糊的）1-1.7MB 壁纸上滚动重采样，纯合成层成本（mut 冻结证明与脚本无关）。

## 6. 修复方向（**未实施**，供 roadmap 立项；审阅者可评估优先级）

1. 壁纸：xfade 在 Firefox 下降载（跳过淡入直接 commit / 淡入用缩尺寸版本）；data-URL 入库前压缩（≤500KB 量级）；桌面桥同步节流去重。
2. 玻璃：Gecko 降档变量（blur 25→12px、去 saturate、或流式期间临时降档）。
3. `:has()`：skin.css:382/522 改为 data-kg 标注驱动（skin.js 架构本就产出语义标记，改造成本低）。
4. fade.js：流式期间降频 / signature 已含 `chat.top`，可对 auto-scroll 场景加最小间隔。
5. 验证闭环：本探针原样保留，修复前后跑同场景对比 jank 频次/主线程 dur 即可量化收益。

## 7. Merge 前审阅清单（请逐项拍板）

1. **构建接入**：当前为源目录 `about:debugging` 直载，未接 `scripts/build.js`。是否产出 `dist/debug-probe-firefox/` 或保持源目录直载（探针是开发工具，直载可能更合适）。
2. **与 Chromium 版去重**：`probe.js` 采样段与 `debug-probe/probe.js` 高度重复。是否抽 `shared/` 公共模块？本次因红线未动旧文件。
3. **权限最小化复核**：`host_permissions` 仅 gemini + 127.0.0.1 两项，`permissions` 为空，无 tabs/storage 依赖（popup 经 onMessage/status 消息获取状态）。
4. **工具落位**：`collector.cjs`/`report.cjs` 留在包内还是挪 `tools/`？（参考：Chromium 版收集器历史上是临时脚本已清理，本次自带以自洽。）
5. **命名/版本**：`kg-debug-probe-firefox@antigravity`、v0.3.0（继承 Chromium 版 0.2.0 的采样语义 + 新增监听层，故 minor +1）。
6. **`capture/` 不入库**：`.gitignore` 增加忽略（本次未改 .gitignore，属 merge 时动作）；ndjson 含会话 URL 与壁纸指纹，属本机诊断数据。
7. **文档交叉引用**：是否在 `Gemini-Web-Companion/HANDOVER.md` 与根 `CHANGELOG.md` 记一条（注意根 CHANGELOG 有并行会话撞号惯例，需带 `-ext`/工具类前缀）。
8. **采纳口径**：作为常驻开发工具（与 debug-probe 并列）或仅保留本包待修复验证后归档。

## 8. 验收步骤（详版见 README.md）

1. `node .../debug-probe-firefox/collector.cjs` → 2. `about:debugging` 临时载入 manifest.json → 3. 工具栏探针图标一键授权 → 4. 刷新 Gemini 页复现操作 → 5. 收集器出摘要 / `node report.cjs` 出归因 → 6. 收尾：Ctrl+C + 移除探针。
