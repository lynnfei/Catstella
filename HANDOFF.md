# Catstella Web · 当前交接说明

## 2026-12-10 · Gemini Web 主题滚动卡顿排查（待修）

用户反馈开启 Web 主题后滑屏明显卡顿。本次只排查和记录。基线为 Web 工作树 feat/browser-extension 的 df3e7c9，扩展源码 1.5.4。manifest.json 实际加载 Gemini-Web-Companion/content/ 下的 skin.js、skin.css、fade.js 和 wallpaper.js。两个本地 dist 目录的清单仍标 1.5.3，四个主题文件与源码 SHA-256 一致。实际浏览器装载的版本、配置和会话尚待确认。

### 已确认的问题

1. **增量标注之后仍全量扫描消息列。** [skin.js](Gemini-Web-Companion/content/skin.js#L322) 的 updateGeometry 每次都会读取现有会话与面板几何，并遍历所有 model-response 做宽度检查，即使列宽没变。本应局部处理的节点新增由 body 观察器接收，通过 queueMutation 和 60 ms 合并后的 flushAnnotations 到达该路径（同文件 356–374、493–527、631–652 行）。复现是在滚动时每四帧向一个回复尾部追加一个按钮，共 25 次。两轮玻璃主题均出现 8 次整列查询及 48 次矩形读取，匹配的原生模式均为 0。Edge 主线程累积任务时长约 153.8–164.8 ms 对 77.0–93.3 ms，脚本约 12.5–14.7 ms 对 6.5–7.2 ms。该样本未发生样式写入，去掉重复写入本身无法覆盖这个开销。优先在长会话流式更新或滚动触发节点插入时复测。
2. **纯色模式仍有模糊残留。** [skin.css](Gemini-Web-Companion/content/skin.css#L532) 的纯色覆盖去掉了对话卡片、主侧栏和输入框的玻璃，但用户消息的复制按钮仍是 12 px，固定额度横幅仍是 18 px（313、971–972 行）。Gecko 的补充规则（1062–1083 行）明确排除了 solid，因此连 Gecko 玻璃模式已关掉的这两处模糊，在 Gecko 分流的纯色模式中也会保留。这个差异已用 Edge 切换 UA 走真实 Gecko 分支后核对计算样式。该项验证的是样式覆盖范围，Firefox 渲染耗时仍待实测。
3. **Chromium 玻璃与固定壁纸渐隐仍有绘制成本候选。** 用户气泡、模型卡片各有 25 px 实时 backdrop-filter，固定输入框有 22 px，见 [skin.css](Gemini-Web-Companion/content/skin.css#L286) 的 286–291、379–384、520–527 行。另有独立的固定渐隐层克隆壁纸，见 [fade.js](Gemini-Web-Companion/content/fade.js#L46)。自定义壁纸模糊还能同时命中主壁纸与渐隐副本（skin.css 64–65 行），且它与 Gecko 的卡片毛玻璃降级是两条路径。静态对照中，单独禁用消息卡片模糊、跳过渐隐层、把壁纸模糊设为 18 px，都未稳定改变帧间隔 P95。这些路径仍需实际会话的光栅和合成轨迹来判断影响。

### 证据与复测边界

- 使用 Edge 158.0.4370.61 无头浏览器，1365×900、80 轮隔离会话、同一张内置 WebP、关闭轮播与壁纸切换动画，每次 rAF 推进 85 px，取 100 个帧间隔。两轮顺序互逆。静态滚动和追加节点对照的帧间隔 P95 都在 6.2–6.3 ms，没有 30 ms 以上的间隔。静态场景未观察到主题的整列查询、布局读取或样式写入。两轮无页面脚本错误。
- 本轮重现了额外主线程工作与样式残留。用户描述的严重滑屏卡顿未在隔离页面重现。未接触登录会话或现有扩展配置。原生 Firefox 隔离进程两次因 Marionette 报“Browsing context has been discarded”而无法取得数据，Edge 的 Gecko 分流只用于检查计算样式。
- 下次在用户实际浏览器和长会话中记下版本、主题模式、壁纸模糊、是否在生成回复。以同一页面依次比较原生／纯色／玻璃，分别录制稳定滑动和滚动同时新增节点。主线程跟踪核对 flushAnnotations、updateGeometry、布局和样式，合成跟踪核对卡片与固定横幅模糊及壁纸渐隐层。现有 skin-browser.cjs 的滚动断言只验证样式写入和渐隐层样式稳定，仍需加帧间隔或输入轨迹回归。
- 如需重放本轮夹具，在本机临时目录 catstella-web-scroll-0a484380404845e1b125eeb1c5d39d7f 运行 node fixture.cjs。追加 gecko-css 可重放样式分流对照。原始读数为该目录的 edge.json 和 gecko-css.json。

2026-11-26 音效追加：已复现并修复“单击无声、快连点后才出声”。撤销上轮的 5 秒闲置暂停和等待 resume 后按 150ms 丢弃点击的方案；输入事件内立即提交音源，普通页面交互提前准备设备，只有隐藏页面或关闭音效才停止/暂停。新原生 Firefox 测试不预热，首次单击及 6 秒可见闲置后单击均检测到真实 PCM，后者约 11ms；全新浏览器音频设备冷启动仍有约 517ms 一次性成本，不等于已消除所有首次出声延迟。旧预热调度的 0–1ms 结果不能作为实际出声速度。29 项单测、Edge 交互及隔离扩展回归通过，两端本地加载目录已热更新，Firefox 需重载扩展并刷新页面。详细现行规则见桌面 `src-tauri/HANDOFF.md` 末尾“单击丢声追加修复”。

2026-11-26 Firefox ↔ Tauri 联动修复追加：按实际 `browser` 命名空间调用 Promise API；随后在真实 Firefox 161 复现内容脚本 `globalThis`/`window` 导出差异造成的 `PetBehavior is undefined`，已修复 `pet-behavior.js` 与 `ambient.js`，用户反馈 Web 恢复。新增 `content/interaction-audio.js`：两个短音效预解码、同步热路径、迟到请求取消、闲置暂停及原播放器降级。29 项 Web 单测、Edge 交互/隔离扩展回归通过；`test/firefox-native.cjs` 使用独立临时 Firefox 配置验证真实设置点击、可见心跳及原生音频解码/连续点击，设备预热后音源内部调度为 0–1ms（非实际出声延迟）。该测试使用隔离 HTTP 桥接夹具，真实 Rust 消息通道由桌面 `src-tauri/scripts/verify-web-bridge.cjs` 验证。Firefox/Chromium 加载目录均已热更新，需重新加载扩展并刷新 Gemini 生效。Firefox 使用 `D:/Catstella/tools/sync-local-runtime.cjs --web --firefox`，Chromium 沿用 `--web`。详细记录和备份位置在桌面 `src-tauri/HANDOFF.md` 第 7 节末尾。未封包、未推送。

> Web 扩展版本：1.5.0 · 更新日期：2026-11-05
> 当前架构优先于旧版本交接和历史验证记录。

## 源码与工作区

- `D:\Catstella-web\Gemini-Web-Companion` 是活动 Web 扩展源码。
- `D:\Catstella` 是同一 Git 仓库的桌面分支工作区。其旧内嵌 `Gemini-Web-Companion` 已移除，不能重新放回或在其中开发扩展。
- 桌面安装器和角色同步共用 `D:\Catstella\tools\web-companion-path.cjs`，默认读取活动 Web 工作区。异地布局可用 `WEB_COMPANION_PATH` 指向扩展源码目录；无效显式路径会报错。
- 旧 `sync-web-companion.cjs`、adopt/push 工作流已退役。新门禁为 `node tools/audit-web-layout.cjs`，只读检查唯一源码、版本和桌面选择路径。
- 不整树互拷，不在本次视觉补丁中合并两个分支。Web 工作区附带的旧桌面代码仍参与其根测试，尚未移除。

浮动任务栏重影经实测仍复现，和双端记忆/人格同步一起列入 [长期规划](docs/ROADMAP.md)。

## Web 架构

1.5.0：扩展菜单和壁纸页可打开「更新与在线图库」；更新检测只提示新版本，主题只应用内置配色与透明度。常用设置可选择开启本地碎碎念。

1.4.4 补充：`wallpaper.js` 负责预解码与 1.3s 交叉淡入，固定渐隐副本共享动画时轴；尊重桌面的无过渡设置和系统减少动态偏好。桌面缩略图经扩展后台取图/缩小后返回 data URL，不让 Gemini 图片节点直连 localhost；设置刷新有版本守卫，防止异步追加重复卡片。

焦点心跳分开传 active/visible；短暂失焦延后 300ms，隐藏立即上报。背景图片下载不再阻塞焦点同步。桌面侧以真实 foregroundKind 区分宿主、浏览器和系统壳层，任务栏临时接管时保留互斥归属。原生辅助程序按源码哈希编译，当前桌面进程保持运行，重启后加载新程序；安装器仍使用现场编译的规范文件名，不打包开发缓存。

1. `interceptor.js`：MAIN world / document_start，仅读流式请求生命周期和字节数，不缓存请求正文、不广播回复片段、不捕获或重放聊天列表 RPC。
2. `shim.js`：统一存储和消息 API，Chromium 走回调、Gecko 走 Promise，每次仅调用一次，存储写入完成后才返回。
3. `inject-bridge.js`：先 ping 已安装的拦截器，缺失才尝试注入。CSP 失败安全降级，不影响桌宠与皮肤。
4. `tracker.js`：`/usage` SSR JSON 账本为官方额度来源，保留 DOM 提示/弹窗和隐藏用量页兜底。官方数值优先，估算仅用于无官方值时。只有一套周期刷新；网络完成和 DOM 完成使用账本节流。`MaZiqc` 是聊天列表，相关捕获/重放/解析旧代码已删除。
5. `fade.js`：独立的固定壁纸合成层，位于输入区内容之下、消息之上。渐隐位置只随窗口、输入框、提示条和侧栏几何变化更新；滚动不逐卡测量、不写消息遮罩。
6. `skin.js`：合并变化表面的语义标注、回复列宽、壁纸与设置联动。CSS 常驻，不禁用样式表、不切换无模糊临时表。取消了旧逐卡 mask 引擎及滚动/wheel/touchmove 监听。
7. `skin.css`：原生语义/已确认类名与 data-kg 标记共用表面定义，防止标注前后换形。展开按钮只换色，尺寸、圆角、间距、焦点和交互保留原生；左右光晕只在控件子树处理。桌宠样式在 `widget.js` 的 Shadow DOM 中，未使用的外部 `widget.css` 已删除。

## 关键约束

- 禁止全局 class 子串匹配、整页 computed-style 扫描和全消息伪元素清洗。
- 不在聊天滚动容器或玻璃卡片祖先上加全局 mask；固定渐隐的 mask 只属于独立壁纸层，不改变消息自身的 backdrop 采样。
- 颜色/尺寸继续使用字面量。宿主 `#kimino-companion-root` 保持 `display:contents`。
- body 透明；基底 `#kimino-base-layer` 在 -100000，壁纸在 -99999。渐隐副本必须使用相同壁纸、基底和透明度。
- Composer 定位始终排除 `.edit-rich-textarea`。Composer 保留原生列宽；回复卡宽度按原生提问列测量，写入去重，关闭皮肤恢复宿主原有宽度。
- Trusted Types 下桌宠使用 setHTML 安全壳，不重新引入裸 MAIN-world innerHTML。
- 不通过登录会话自动发模型消息。用户自行做 Firefox/Edge 实装验收。

## 检查与构建

```powershell
node tools/audit-web-layout.cjs
node --test Gemini-Web-Companion/test/turn-watcher.test.cjs Gemini-Web-Companion/test/runtime.test.cjs
node Gemini-Web-Companion/test/skin-browser.cjs
node Gemini-Web-Companion/test/fade-browser.cjs
node Gemini-Web-Companion/test/wallpaper-browser.cjs
node Gemini-Web-Companion/scripts/build.js
node Gemini-Web-Companion/test/skin-browser.cjs --built
node Gemini-Web-Companion/test/fade-browser.cjs --built
node Gemini-Web-Companion/test/wallpaper-browser.cjs --built
```

浏览器隔离测试默认使用本机 Edge；CI 设 `SKIN_BROWSER_CHANNEL=chromium`。`--built` 验证实际打包内容。

产物：`Gemini-Web-Companion/dist/chromium/`、`firefox/`、Edge/Chrome ZIP、Firefox XPI、Stylus UserCSS。清单/package/UserCSS 版本同步。

完整审计清单、保留风险和本轮检查结果见 [规则与冗余审计](docs/WEB_AUDIT_1.4.3.md)。旧 [1.4.1/1.4.2 记录](docs/WEB_REVIEW_2026-11-05.md) 和扩展 HANDOVER 仅作为历史材料。
