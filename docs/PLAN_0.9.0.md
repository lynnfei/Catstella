# Catstella 0.9.0 蓝图与架构说明

> 起草日期：2026-12-20 · [返回路线图](ROADMAP.md)  
> 版本基线：Desktop `v0.8.0` 与 Web `v1.6.0`（`web-source-v1.6.0`）已发布至 GitHub。猫星长期维持 `0.x` 演进节奏，本轮目标为 **v0.9.0**。

## 一、产品定位铁律

> **首先，Catstella 是一个桌面宠物；其次，它是一个跨端个性化内容管理器。**

1. **桌宠陪伴为第一核心**：互动桌宠、摸头反馈、双瞬态音效、情境碎碎念、独立桌面与宿主贴合始终是猫星的灵魂。
2. **对第三方桌宠生态友好（轻量浮窗模式）**：如果用户已在桌面使用自己喜欢的其他桌宠（如哈gemi、agy-souls、orange-orca 侧栏桌宠等），猫星可切换为**轻量浮窗模式（Mini Dock）**——隐藏立绘与台词气泡，只保留紧凑额度浮窗（复用 5h/7d 耐力条与悬停明细）和一键直达 Bento HUD 的快捷入口，和平共存不抢位。
3. **跨端个性化内容管理器**：统一管理静态壁纸、动图 WebP、本地 MP4/WebM 视频壁纸、深浅配色、商店精选与第三方主题，并按宿主公开能力投递：
   - **Antigravity 原生 `/theme` 适配器（零 CDP，0.9.0 新增）**：写入受管插件目录 `~/.gemini/config/plugins/catstella-themes/`，支持 `home` / `chat` / `chatColumn` 三槽位、`seeds`/`syntax` + WCAG AA 对比度校验、只读扫描本机已有插件、一键导出分享 `.zip`，并复用 `video.rs` 的本机 FFmpeg/Shutter Encoder 管线将短视频压制成 ≤ 4 MiB 循环动图 WebP。
   - **Antigravity CDP 进阶增强层（可选）**：保留 `Dream Skin`（长视频壁纸、轮播、毛玻璃气泡）、中文汉化、本地第三方主题与快捷轮盘；与官方 `/theme` 明确三档互斥，防止双层壁纸重叠。
   - **Gemini Web 伴侣**：通过现有本地桥接同步，保留 Web 端单层毛玻璃、共享静态阅读模糊层、IndexedDB 本地视频壁纸、摸头双瞬态音效与内嵌商店。

## 二、0.9.0 核心模块清单

### 1. 0.9.0-A：既有未提交基线整理与验收
- Desktop：WebP 分级加载与按需释放、Rust 日志增量扫描、CDP 额度连接复用、Inno 自动更新与 `release-preflight.cjs`、本地图片流式传输、本地视频壁纸（`src-tauri/src/video.rs`、`theme.cjs`、`tools/verify-video-wallpaper.cjs`）。
- Web：单层毛玻璃重构、图片查看器菜单对比度修复、摸头触控与双瞬态音效、第三方深色冲突拦截、本地视频壁纸（`video-db.js`、`video-player.*`、`video-import.*`）与共享静态阅读模糊层。

### 2. 0.9.0-B：轻量浮窗模式（Mini Dock）与极简 OOBE
- **配置**：`state.rs` 新增 `desktopPresentation`（`"pet"` | `"mini-dock"`，默认 `"pet"`）与 `oobeCompleted`（boolean；老用户升级自动视为已完成，不强弹）。
- **轻量浮窗（Mini Dock）**：隐藏 `#cat-box` 立绘与碎碎念气泡，保留可拖动/贴边紧凑胶囊（实时 5h 额度 + 悬停 5h/7d 详细卡 + 快捷打开设置按钮 + 右键菜单切回完整桌宠）。
- **极简 OOBE（3 步）**：仅全新安装首次启动在 Bento HUD 内自动展示（右上角可随时跳过，设置页「连接 → 关于」支持重开）：
  1. 选择陪伴形态（完整桌宠 vs 轻量额度浮窗）；
  2. 选择 Antigravity 外观策略（官方原生 `/theme` 零 CDP vs 进阶 CDP 梦境皮肤 vs 暂不修改）；
  3. 确认常用开关（Gemini Web 联动、快捷轮盘 Alt+Q、开机自启）。

### 3. 0.9.0-C：Antigravity 原生 `/theme` 适配器（`src-tauri/src/agy_theme_plugin.rs`）
- 仅操作 `~/.gemini/config/plugins/catstella-themes/`（`plugin.json`、`themes/<id>.json`、`assets/`），强制相对路径、禁止符号链接/重解析点、遵守 `.svg` ≤ 512 KiB（无 DTD）与位图/动图 `.webp` ≤ 4 MiB 限制。
- 支持 `home` / `chat` / `chatColumn` 三槽位独立选图、深浅双模 `seeds`/`syntax` 自动生成与 WCAG AA 对比度校验、只读列出本机已安装官方主题插件、一键导出分享 `.zip`。
- 复用 `video.rs` 安全转码基础设施，支持将本地短视频裁剪导出为 ≤ 4 MiB 循环动图 WebP 喂给官方 `/theme`。
- 设置中心「外观」页呈现清晰三档互斥切换（官方原生 `/theme` / CDP 进阶梦境皮肤 / 本地第三方主题），汉化与快捷轮盘解耦。

### 4. 0.9.0-D：储备能力与性能收债（来自 `Development/DSH-080`）
- 情境碎碎念时间/意图筛选（已覆盖中英双语）+ 160 条活跃中文台词库；
- `online-assets/catalog.json` 审计修复（格式/尺寸/署名/容量）；
- `transcript.rs` 预解析 `ts_ms` 与按 `revision`/边界失效的 O(1) 缓存；
- 快捷轮盘 12 条精选预设一键导入、搜索、上下排序与 JSON 导入导出。

### 5. 0.9.0-E：统一内容包 v1 与汉化按需惰性加载（已完成）
- `src-tauri/src/content_pack.rs`：纯 Rust Store-ZIP `catstella-pack.json` v1 导出/导入器（静态媒体白名单、CRC32 + SHA-256 fail-closed 校验、支持自定义角色帧与壁纸打包）；
- `src-tauri/src/host_orchestrator.rs`：汉化词典仅在 `zh-CN` 开启时惰性解析，关闭时释放内存。
