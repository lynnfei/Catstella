# 美术资产来源与许可边界

仓库的软件 MIT 许可不适用于图片、音效和第三方标识。

## Gemini 星语角色

- 角色原设概念设计者按提供者记录署名 [ZipZipPipe (B站空间)](https://space.bilibili.com/4168597)；角色与设定集图片由 AI 辅助生成，保留生成提示词，不宣称 Google 官方授权或原设的再许可权。公开版未包含原作者参考图、私人截图或未确认再分发许可的 DSH 鸭叫音频。
- 粉毛 Gemini 形象所有权归本仓库管理者所有，使用及二创须遵循 CC BY-NC-SA 4.0 协议。
- 当前公开版内置角色为星语（`gemini-star-v1`）。粉毛基米（原 `lin-cat` / `genai-pink`）及相关壁纸已从公开源码库与在线内容商店全面下架雪藏，仅保留在本地 `.gitignore` 忽略归档目录中等待重制回归。旧紫毛立绘在本地 `art_assets/archive/pre-0.6-art/` 备份。
- 内置壁纸使用 `art_assets/stock_wallpaper/` 的星语主题图。每张的尺寸和 SHA-256 记录在壁纸包清单中。
- 角色图、壁纸及其图标不授予独立的 MIT、CC0、CC BY 或商用素材再许可。仓库提供这些文件用于本项目展示和运行；原设及第三方权利仍归各权利人。需要独立使用或重新分发时，请自行核实相应权利；
- 原作者设定参考图、截图和未使用的设计资料未随公开版发布。

欢迎权利人通过仓库 Issues 联系维护者；请提供具体文件和来源，维护者将核对并调整。

## 音效

公开版只含四套八段：bubble-pop、soft-spring、original、wood-tap。Kenney 衍生音效采用 CC0，原创合成音效采用上游 MIT；完整通知保留在音效 `upstream/` 目录。DSH 鸭叫授权未独立确认，因此其二进制音频不在公开版中。上游通知提到的其他资源不表示本仓库有包含。

### 已雪藏归档的历史角色

粉毛基米（原 `lin-cat` / `genai-pink`）立绘与配套在线/本地壁纸已从公开仓库、在线商店与正式安装包全面移除，统一封存于本地非追踪目录 `archive/pink-kimino-vault/`（受 `.gitignore` 保护，绝不推送至 GitHub）。Tauri 新装与 Web 扩展仅附带星语（`gemini-star-v1`）。Windows 升级程序仅在检测到用户本机既有旧版安装包且校验匹配时保留用户已有的本地角色目录（不覆盖既有 `lin-cat` / `genai-pink`），新包本身不含任何粉毛图像资产。后续新角色沿用 `genai-<颜色>` 小写 ID 规范，星语继续使用 `gemini-star-v1`。

更新日志如有重点图片，在 Antigravity-Cat-Widget/assets/release-banners/ 存放本地 PNG、WebP、JPEG 或 AVIF，并在 release-notes.json 的 banner 填写小写文件名（可含数字和短横线）。bannerTheme 可选 violet、ocean 或 rose。缺图时使用设置页内置的 SVG 底纹。
