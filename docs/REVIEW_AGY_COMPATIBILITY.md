# 猫星与 Antigravity 插件共存评审

2026-12-23 · Desktop 0.9.0 工作树，基线 d94e2fb · [基米的原始调研](RESEARCH_AGY_POWERTOOLS.md)

**结论**　保留独立的民间汉化开关。桌宠、语言、宿主外观、用量显示各自可选。允许用户让不同工具分工。第三方作者应能预知自己的作品在各端会保留什么、缺什么、是否会覆盖现有内容。

本次查阅 [GitHub 插件主题页](https://github.com/topics/antigravity-plugin)、[社区目录](https://github.com/biTQ-m/awesome-antigravity-plugins) 和项目一手材料。优先看有关注度且会与猫星接触同一界面的项目，另选角色包和三个壁纸槽位的设计样本。Star 数随时间变化，无法据此推断安装量。下表是兼容测试候选，未在真实用户环境安装这些插件。

## 一、先处理谁负责哪块界面

| 场景与样本 | 借鉴点 | 建议的猫星行为 |
| --- | --- | --- |
| [Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools/tree/v2.20.19) 与 [antigravity-zh-cn](https://github.com/Souma-Sumire/antigravity-zh-cn) | 同一插件可能只启用统计，或只启用汉化 | 让用户选「沿用宿主」或「启用汉化」。不据安装目录自动切换，不读词典或账号。管理页保留插件自己的文本。 |
| [Context Viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer) 与 [Usage Monitor](https://github.com/yuhuan-dev/antigravity-usage-monitor) | 额度、上下文、实际消耗和延时是不同指标 | 详细统计留在弹窗。浮窗只给剩余量、周期和节奏提示。明确区分服务端值、本机统计、推算和过期数据。 |
| [agy-capsule](https://github.com/Lumidarin/agy-capsule) | 输入框内紧凑信息条 | 不再往输入框追加浮层。测试输入法候选、长文本换行、模型菜单和窄窗缩放。 |
| [agy-beautify](https://github.com/hongyanmo/agy-beautify) 与 [agy-monitor](https://github.com/aishadiaodeqishui/agy-monitor) | 玻璃特效、输入框、背景和外部桌宠会有重叠 | 允许只保留猫星桌宠。宿主美化由用户选一个主要来源。切换时只清理猫星自己的样式，保留对方设置入口。 |
| [OrangeOrca](https://github.com/OrangeOrcaDraws/gemini-chan-antigravity-pet) | 侧栏与桌宠共享动作，角色可跟随模型，也可固定 | 用户选用外部桌宠时，可手动切 Mini Dock。不要根据插件存在就隐藏猫星，也不要把角色与模型永久绑定。 |
| [Antigravity Pet](https://github.com/Wlaeg/antigravity-pet) 与 [AGY Pet](https://github.com/RZRZ-Q/agy-pet) | 从一张 PNG 起步，另有精灵表和视线方向等复杂规格 | 先确保一张待机图能往返导出。精灵表转换另做预览，明确帧序、锚点和帧时长。不能映射的动作回退到待机。 |
| [Mist Lake](https://github.com/bevis7781/antigravity-pet-theme) | 明暗配色、桌宠包、首页和聊天背景可分开组织 | 同一作品可作为套装浏览，允许只取配色、只用角色。首页展示完整插画，聊天两侧保留动效，中央阅读列默认安静。 |
| [AGYTaskChime](https://github.com/UnC1ear/AGYTaskChime) 与 [cskeleton 插件集](https://github.com/cskeleton/antigravity-plugins) | 任务反馈和统计可拆成独立模块 | 避免同一次完成事件重复发声。允许仅表情反馈，给没有音效素材的第三方作品保留静音降级。 |

## 二、对 Powertools 原报告的复核

- **语言**　按 Ektra 的补充，官方中文为预期，未假定上线日期。关闭民间汉化只销毁猫星的译文和观察器。保留原来的 `en` 与 `zh-CN` 设置值以兼容旧配置。主题切换、OOBE、插件安装与卸载均不应替用户改语言。
- **识别**　[生命周期代码](https://github.com/WhiteBr1ck/agy-powertools/blob/v2.20.19/lib/lifecycle.mjs)可见插件配置项，但已发现、已启用、具体功能运行中是三件事。未取得某项功能的确切状态时按未知处理。不要把某个版本的配置文件布局当作宿主稳定接口。
- **共存**　共享调试入口不能保证页面改写互不影响。猫星的快捷方式配置有设置按钮、命令行及安装任务入口，未见仅因插件启动就持续改写快捷方式的证据。优先提示冲突，不接管别人的快捷方式。按 [CSS 指南](https://github.com/WhiteBr1ck/agy-powertools/blob/v2.20.19/docs/CUSTOM_CSS_AGENT.md)保留管理页。DOM 标记属于版本相关的兼容线索，需随版本维护。
- **额度**　[周节奏与曲线](https://github.com/WhiteBr1ck/agy-powertools/blob/v2.20.19/lib/account-helpers.mjs)可参考。有可信周重置时间才画匀速刻度，使用实际周期，缺少起点才按七天估算。刚开启六小时不报超速。举例，周期过半剩 35%，比均速参考的 50% 少 15 个百分点。曲线回升 15 个百分点时裁图与服务端确认重置分开处理。[采样逻辑](https://github.com/WhiteBr1ck/agy-powertools/blob/v2.20.19/lib/quota.mjs)中的漂移阈值不宜直接复制。本地 `quota_forecast.rs` 只保留一小时样本，剩余额度回升或重置时间变化超过两分钟就清空。先做瞬时参考线，周趋势需要独立的数据来源。
- **分发**　[主许可](https://github.com/WhiteBr1ck/agy-powertools/blob/v2.20.19/LICENSE)为 MIT。[NOTICE](https://github.com/WhiteBr1ck/agy-powertools/blob/v2.20.19/lib/vendor/NOTICE.txt)还列出 Apache-2.0 与 zlib 等归属。不要将主许可套用于所有依赖、社区词典和美术。此次未复制对方代码或素材。
- **侧栏**　[官方 Sidecar](https://antigravity.google/docs/sidecars/)可做后续独立试验。先验证用户是否需要常驻侧栏，保留 Mini Dock 与设置页入口。不要为了分发主题而启动服务、注册 Hook 或要求安装 Powertools。

## 三、第三方作者最容易踩到的四处差异

以下来自本地源码静态审查，尚未修改导入导出实现。

| 优先级 | 发现 | 最小验收案例 |
| --- | --- | --- |
| P0 | `assets.rs` 支持角色根目录、frames 子目录、proud-v3 别名和 PNG 优先。`content_pack.rs` 导出只找 frames、固定名称且 WebP 优先。 | 根目录 idle.png 加 proud-v3.png，导出后重装应保留两帧。PNG 和 WebP 同时存在时，导出的帧应该与预览相同。共用运行时解析器。 |
| P0 | `content_pack.rs` 同 ID 角色保留旧目录，同 ID 同扩展名的壁纸直接写入固定路径。导出作者与许可目前也是固定字符串。 | 连续导入同 ID 不同作品，先列出差异，默认保留旧内容，可另存副本。未知作者或许可明确标为待补，不替作者声明授权。 |
| P0 | [官方插件文档](https://antigravity.google/docs/build-plugins/)允许在 themes 目录的 .json 文件中使用 JSONC。`agy_theme_plugin.rs` 的 parse_theme_summary 按严格 JSON 解析，失败时扫描会跳过。 | 带注释、字符串内含网址、带尾逗号及真正损坏的样本分开验收。只读扫描区分「可识别」「暂不支持」「解析失败」，不要推断启用状态。 |
| P1 | [官方 App 主题](https://antigravity.google/docs/themes/)和猫星本地 CSS 主题、统一内容包 v1 的能力不同。v1 读取未压缩 ZIP 的声明式资源，导出一张壁纸复用于 home/chat，不能据此承诺三槽、视频或脚本无损往返。 | 导入前显示将应用、仅保留、将回退和不支持的项目。原生主题由宿主管理，猫星内容包走静态导入，脚本主题保留独立确认。拒绝把完整插件目录或可执行脚本作为普通美术包加载。 |

### 可交给创作者的第一条验收路径

拿一个只有待机图的角色，加一张壁纸和一组配色。选「只导入角色」，确认原主题、语言与壁纸保持原样。再导出并在空白配置重装，对照角色外观、署名和许可。最后用同 ID 的第二个作者包复测，确认不会静默覆盖。先打通这条路径，再考虑跨格式转换。

## 四、本轮验证范围

在 Edge Beta 隔离页面用猫星实际词典复现管理页误翻译，并验证 Tauri 显式开启避让后的结果。覆盖普通宿主文字、管理页初始及动态文字、title 与 aria-label、关闭时保留其他来源新译文，以及设置开关仅写 uiLanguage。没有安装或运行第三方插件，未验证真实宿主中的嵌套 WebView、外部 CSS、宿主升级或尚未发布的语言版本。