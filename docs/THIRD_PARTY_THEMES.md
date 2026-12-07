# 本地第三方主题

在设置中心的「外观」打开本地主题目录。把主题文件夹放入该目录后点「扫描主题」，也可用「导入文件夹」选择整包，或用「导入清单与资源」选择根层文件。导入保留已存在的同名目录。官方内容商店与本地主题各用独立入口，商店条目仍走原有白名单与 SHA-256 校验。

Windows 的默认目录是 %USERPROFILE%\.antigravity-cat-widget\third-party-themes。每包使用一个小写英文、数字和短横线组成的目录名，并放入同 ID 的 theme.json。示例：

    {
      "id": "sample-glow",
      "name": "Sample Glow",
      "css": "style.css",
      "script": "visual.js",
      "assets": ["assets/sparks.svg"],
      "sourceRepo": "https://github.com/example/sample-glow",
      "version": "1.2.0",
      "releaseAsset": "sample-glow.zip"
    }

css 必填，script 和上游字段可省略。css、script 放根目录，PNG、JPEG、WebP、SVG 放根目录或 assets/。用 URL 引用图片时，需在 assets 清单里列出相对路径。单包读入上限为 2 MiB。清单可加 sha256 字段，填该附件的 64 位十六进制 SHA-256，用来跟 GitHub Release 同名附件报告的摘要比较。缺少字段时界面会标明无法比较。检查只读取发布元数据，既不下载附件也不做版本排序。

视觉脚本使用 Canvas Worker 接口。worker 收到首条 type 为 init 的消息，附带 canvas、width、height 和按资产名索引的 images 数据地址。窗口调整时收到 resize 消息。脚本需自行设置 canvas 的实际宽高。该脚本拥有隔离画布，不能访问 Antigravity DOM 或走网络。停用会移除样式及画布并恢复既有 Dream Skin 设置。连接中断时，宿主上未续期的主题会在约 25 秒后卸载。包内本机脚本及外置扩展仅作提示，导入器跳过这些文件。

首次应用前需确认免责声明。每次激活含脚本的包都需确认。重新打开应用时只恢复内容指纹完全匹配的已确认主题；编辑了文件就需要重新确认。
