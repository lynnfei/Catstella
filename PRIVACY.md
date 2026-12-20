# Privacy Policy / 隐私政策 — Catstella

**Last Updated / 更新日期:** 2026-12-20
**Non-Affiliation / 非官方声明:** Catstella is an independent, non-commercial, open-source community project (MIT License). It is **not affiliated with, endorsed by, or sponsored by Google LLC**. References to "Gemini" and "Antigravity" are strictly descriptive for compatibility.

---

## English Summary

1. **Zero Data Collection & Zero Tracking**
   - Catstella (both the desktop suite and browser extension) **does not collect, store, sell, or transmit** any personal information, chat contents, prompts, browsing history, credentials, or telemetry to any remote server.
2. **Local-Only Storage**
   - Appearance preferences, wallpaper selections, custom character packs, and local usage statistics are stored exclusively on your own device (`browser.storage.local` in the browser extension; your local user profile directory in the desktop app).
   - Imported video wallpaper files are copied into the extension’s local IndexedDB. The gallery stores the name and a still cover in local extension settings. The cover is shown on Gemini. Catstella does not upload the video or sync it to the desktop app. Delete the gallery item to remove the copy.
3. **Host Permissions Explained**
   - `*://gemini.google.com/*`: Applies your chosen Dream Skin visual styling and displays the companion widget on Gemini Web pages.
   - `http://127.0.0.1:3921/*` – `3923/*`: Optional loopback-only bridge to sync appearance and status with your own locally running Catstella desktop app. Traffic never leaves `127.0.0.1`.
   - `https://api.github.com/repos/lynnfei/Catstella/*` & `https://raw.githubusercontent.com/lynnfei/Catstella/*`: Read-only access to check for new Catstella release versions and fetch SHA-256-verified static assets (wallpapers, themes, character images) from the official Catstella repository. **No remote executable code is ever downloaded or executed.**
4. **Contact**
   - Questions or privacy inquiries may be filed on the open-source repository: https://github.com/lynnfei/Catstella/issues

---

## 中文说明

1. **零数据收集、零云端上传**
   - Catstella（含桌面端套件与浏览器伴侣扩展）**不收集、不追踪、不上传、不出售**任何用户个人信息、对话内容、提示词、浏览记录、账号凭据或使用遥测数据。
2. **纯本地存储**
   - 外观主题、壁纸配置、自定义形象与本地统计信息仅保存在您本机设备中（浏览器扩展使用 `browser.storage.local`，桌面端保存于本机用户目录）。
   - 导入的视频副本保存在扩展本地 IndexedDB 中。画廊在扩展本地设置中保存名称和静态封面，封面会显示在 Gemini 页面。猫星不会上传视频，也不会把视频同步给桌面端。删除画廊条目会移除该副本。
3. **最小权限用途说明**
   - `*://gemini.google.com/*`：仅用于在 Gemini 网页端渲染您选定的 Dream Skin 主题样式与桌宠挂件。
   - `http://127.0.0.1:3921/*` ～ `3923/*`：仅用于可选的本机回环联动（与您电脑上自行运行的 Catstella 桌面端同步壁纸、角色与状态），数据不会离开本机。
   - `https://api.github.com/repos/lynnfei/Catstella/*` 与 `https://raw.githubusercontent.com/lynnfei/Catstella/*`：仅用于只读查询 Catstella 新版本发布信息，以及在您主动操作内容商店时拉取经 SHA-256 校验的静态媒体素材（壁纸、配色 JSON、立绘图片），**绝不下载或执行任何远程脚本代码**。
4. **联系方式**
   - 如有任何隐私或安全疑问，请通过开源仓库提交 Issue：https://github.com/lynnfei/Catstella/issues
