# 星语探针FF · Catstella Debug Probe (Firefox) v0.3.0

Firefox 版只读诊断探针。用途：定位 **Firefox 上 Gemini 网页端 + Catstella 主扩展的卡顿根因**。
Chromium 版基线在 `../debug-probe/`（v0.2.0，service_worker）；本目录是独立副本，**不影响任何现有代码**。

## 红线（与 Chromium 版一致）

- 只读采样：绝不修改页面、绝不发送消息、绝不触发交互事件、绝不 preventDefault。
- 回传目标仅限本机 `127.0.0.1:17877`。
- 测完即收：收集器 Ctrl+C，about:debugging 移除探针。

## 与 Chromium 版的差异

| 项 | Chromium 版 | Firefox 版 |
| --- | --- | --- |
| Background | `service_worker` | `background.scripts`（MV3 event page） |
| host 权限 | 安装即生效 | **MV3 是用户手动授权制**，需工具栏一键授权 |
| 回传通道 | 仅 background fetch | background 优先，失败降级内容脚本直连（收集器已开 CORS） |
| 采样内容 | DOM 采样 + 壁纸时间线 | 同左，**另加性能监听层**（见下） |

## 性能监听层（针对本次卡顿排查新增）

| kind | 含义 | Firefox 支持 |
| --- | --- | --- |
| `jank` | rAF 帧间隙 >50ms；>100ms 时单发记录（1s 节流），附带当刻 DOM 变更计数 | ✅ |
| `perf` | 每 20s 汇总：帧数/jank 数/最大间隙/mutation 每秒序列/累计值 | ✅ |
| `longtask` | 主线程长任务 >80ms | feature-detect，未支持自动跳过 |
| `loaf` / `inputdelay` | 长动画帧 / 输入延迟 | feature-detect |
| `marker` | scroll/pointerdown/keydown 标记（500ms 节流），用于对齐卡顿与操作 | ✅ |
| `mut` 计数 | documentElement 级 childList+attributes(style/class) 只计数，flush 时随每条记录携带 | ✅ |

DOM 采样（thinking/upload/edit 三类轮询）可用 `localStorage.setItem('kg-probe-ff-dom-sample','0')` 单独关闭（jank/mutation 监听不受影响），刷新页面生效。

## 使用步骤

1. **启动收集器**（另开终端，保持运行）：
   ```
   node D:\Catstella-web\Gemini-Web-Companion\debug-probe-firefox\collector.cjs
   ```
2. **载入探针**：Firefox 打开 `about:debugging#/runtime/this-firefox` → 「临时载入附加组件…」→ 选本目录 `manifest.json`。
   注意：临时载入的扩展在 Firefox 重启后会消失，需重载。
3. **授权站点权限**（关键，Firefox MV3 特有）：点击工具栏上的探针图标 → 弹窗点「授权站点权限」。
   也可在 `about:addons` → 星语探针FF → 「权限」标签手动开启。需要 `gemini.google.com` 与 `127.0.0.1` 两项。
4. **打开/刷新** Gemini 页面，控制台应出现 `[星语探针FF] 只读诊断已启动`；收集器终端开始滚动摘要。
5. **复现卡顿**：正常对话 + 滚动 + 切换会话。留意控制台摘要里的 `jank最大xxms` 与 `mut(+…/@…)`。
6. **A/B 对比**（定位是否主扩展所致）：`about:addons` 临时禁用「Catstella · Gemini Web Companion」→ 刷新页面 → 重复同样操作 → 对比 jank/mut 数值。
7. **收尾**：Ctrl+C 停收集器；`about:debugging` 移除探针。

## 数据位置与字段

- 落盘：`capture/kg-probe-firefox-YYYYMMDD.ndjson`，一行一条记录。
- 每条记录：`recvAt`(收集时间) `via`(bg=background/cs-fallback=直连) `seq` `ts` `url` `vis` `skin`(主扩展皮肤激活) `dom`(节点总数) `sheets` `kg.*`(主扩展标记数) + 各 kind 自有字段。
- `skin:true` 且 `jank` 高 → 主扩展嫌疑；`skin:false` 仍 jank → 页面/浏览器自身嫌疑。

## 文件清单

- `manifest.json` — MV3 Firefox 清单（gecko id：`kg-debug-probe-firefox@antigravity`）
- `probe.js` — 内容脚本（只读采样 + 性能监听）
- `background.js` — event page（回传 + 状态）
- `popup/popup.html` + `popup/popup.js` — 状态/一键授权
- `collector.cjs` — 本机收集器（零依赖 Node，NDJSON 落盘）
