# E · Web 浮窗内的内容商店

2026-12-13，Web 工作区 feat/browser-extension @ df3e7c9，桌面文档 feat/v0.8.0-major @ be055d1。保留两个工作区已有改动。E 收尾时五小时余 86%，周余 52%。

- Gemini-Web-Companion/content/widget.js 在原设置浮层内切换商店，首次进入才加载。返回恢复原页、尺寸、滚动位置和入口焦点。已读更新条消失时回到当前页可用入口。
- online/content-hub.js 和 online/content-hub.css 复用原目录、筛选、收藏、来源、安装与管理。在嵌入模式内显示详情、适配请求和壁纸沉浸预览，逐层返回。保留独立入口行为。未改授权、后台、主题注入或额度逻辑，无新增轮询。
- test/extension-world-browser.cjs 用临时 Edge Beta 配置加载扩展，在隔离世界运行真实桌宠。Gemini 页面、目录和带 SHA-256 的主题均为测试数据，禁用真实桌面桥及上游访问。

在临时副本运行 `node test/extension-world-browser.cjs` 通过。更新入口 → 搜索 → Enter 预览 → 应用配色 → Esc 返回 → 收藏 → 回到设置，验证没有新增标签或页面模态，保留列表位置、焦点、原尺寸、草稿和额度切换。340 × 422 下从角色页进入、切换分类、浏览详情、滚动、返回和关闭通过。写回前核对四个文件的原始指纹，写回后与测试副本逐个比对一致，Web 定向 git diff --check 通过。

待实机检查真实 Gemini、Firefox、外部来源跳转、壁纸沉浸预览、适配请求与实际在线更新。未做全量回归、热更新或封包。
