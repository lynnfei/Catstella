# 美术资产来源与许可边界

仓库的软件 MIT 许可不适用于图片、音效和第三方标识。

## Gemini 星语角色

- 角色原设概念设计者按提供者记录署名 [ZipZipPipe (B站空间)](https://space.bilibili.com/4168597)；角色与设定集图片由 AI 辅助生成，保留生成提示词，不宣称 Google 官方授权或原设的再许可权。公开版未包含原作者参考图、私人截图或未确认再分发许可的 DSH 鸭叫音频。
- 粉毛 Gemini 形象所有权归本仓库管理者所有，使用及二创须遵循 CC BY-NC-SA 4.0 协议。
- 当前角色为星语（`stella`）和霓音（`aica`）。两端从项目提供的五张透明帧适配，沿用原有角色包 ID。旧立绘在本地 `art_assets/archive/pre-0.6-art/` 备份。
- 内置壁纸使用 `art_assets/stock_wallpaper/` 的四张新图。每张的尺寸和 SHA-256 记录在壁纸包清单中。
- 角色图、壁纸及其图标不授予独立的 MIT、CC0、CC BY 或商用素材再许可。仓库提供这些文件用于本项目展示和运行；原设及第三方权利仍归各权利人。需要独立使用或重新分发时，请自行核实相应权利；
- 原作者设定参考图、截图和未使用的设计资料未随公开版发布。

欢迎权利人通过仓库 Issues 联系维护者；请提供具体文件和来源，维护者将核对并调整。

## 音效

公开版只含四套八段：bubble-pop、soft-spring、original、wood-tap。Kenney 衍生音效采用 CC0，原创合成音效采用上游 MIT；完整通知保留在音效 `upstream/` 目录。DSH 鸭叫授权未独立确认，因此其二进制音频不在公开版中。上游通知提到的其他资源不表示本仓库有包含。

### 已归档的内置形象

粉毛基米霓音（Antigravity-Cat-Widget/assets/character-packs/genai-pink）保留在源码仓库。Tauri 新装仅附带星语。Windows 升级会把旧磁盘角色或旧版 Tauri 中可校验的 PNG / WebP 素材保留为 %USERPROFILE%\.antigravity-cat-widget\character-packs\genai-pink 本地预设，包括此前使用星语的升级用户。已有 lin-cat 或 genai-pink 本地目录均不覆盖，当前选择不变。旧版内嵌素材缺失、损坏或压缩格式未知时不写入残缺角色。可从仓库把霓音素材目录复制到本地角色目录，再在设置中刷新并选择。新基米使用 genai-<颜色> 的英文小写 ID，星语继续用 gemini-star-v1。官方商店历史条目沿用旧 ID 与原校验值。

更新日志如有重点图片，在 Antigravity-Cat-Widget/assets/release-banners/ 存放本地 PNG、WebP、JPEG 或 AVIF，并在 release-notes.json 的 banner 填写小写文件名（可含数字和短横线）。bannerTheme 可选 violet、ocean 或 rose。缺图时使用设置页内置的 SVG 底纹。
