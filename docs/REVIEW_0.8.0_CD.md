# 0.8.0 台词与用量账本复测

2026-12-13。桌面 `feat/v0.8.0-major` 的 `be055d1`，Web `feat/browser-extension` 的 `df3e7c9`，均含此前本地改动。未更新安装目录或分发包。

## C · 英文台词

桌面从「桌宠 → 气泡与音效 → 台词语言」切换，Web 从浮窗「常用设置 → 台词语言」切换。两端独立保存 `dialogueLocale`。默认中文，界面语言不变。英文只在选中后读取。Web 只读取扩展内的固定资源，无法加载时回退内置中文。

- 桌面 `Antigravity-Cat-Widget/assets/dialogue/en-US.json` 保留现有 195 条的位置、表情、角色限制和占位符。以 Gemini 的生产译稿为基础，精修 39 条。每组尾部追加已审校候选中现有场景可用的 160 条。未启用 95 条 future 储备，未改中文池。
- Web `Gemini-Web-Companion/assets/dialogue/en-US.json` 共 331 条。仅接 Web 支持的池，包括网页生成、限额及重置等专属状态。排除依赖桌面形象筛选或工具名的条目。两份文件独立维护，新增台词时需核对适用场景。
- 桌面用 `node src-tauri/scripts/prepare-frontend.cjs` 准备前端，再运行 `node src-tauri/scripts/verify-ambient-browser.cjs` 和 `node tools/verify-hud-store.cjs --staged`。Edge 中切换真实按钮，模拟 Tauri 快照和时钟，检查时段选词。正文 258px 和 170px 下批量测 355 条，含 16 字符极宽昵称，无溢出。窄窗仅英文正文使用 21px。
- Web 在扩展目录运行 `node test/interaction-browser.cjs`。Edge 隔离页面用真实 Shadow DOM、模拟存储和用量消息，验证首次加载、语言切换、保留状态与称呼、资源缺失、390×700 和 1000×800 排版。批量测试直接填入正文，未逐条触发真实业务事件。
- 待实机复核 Windows WebView2 不同缩放、Firefox 扩展资源读取、登录页面及重启后的个人偏好。

## D · 账本

只改 `src-tauri/src/transcript.rs` 的读写和对应测试。磁盘仍用 v2。读取时每次解析一行记录，跳过无效记录。保存时只收集引用，缓冲写入同目录临时文件。替换失败保留原文件和待保存状态。替换成功后才裁剪内存并更新修订号。没有更改 90 天保留期或统计公式。

将肥鱼干 01-ledger-fixtures 的 generator、rust-harness 分别复制至两个隔离临时目录，各自放入修改前、后的 transcript.rs，独立离线编译，交替运行 `node generator/run-tests.mjs` 各三次。每轮 24 个正确性样本与四个规模档全部通过。下表为 100,000 条合成输入、98,000 条有效记录的三次中位数，峰值为运行器进程工作集。

| 指标 | 原版 | 新版 |
|---|---:|---:|
| 载入 ms | 597.742 | 401.007 |
| 保存 ms | 514.050 | 116.978 |
| 峰值 MiB | 274.9 | 106.2 |
| 快照 ms | 15.208 | 20.034 |
| 最近会话 ms | 45.441 | 43.443 |

保存三轮原版 514.050、522.059、437.440 ms，新版 457.315、116.978、97.250 ms。磁盘与调度波动明显，不能承诺每次加速。快照中位数上涨，本轮未改快照算法，需单独剖析。仍为同步全文件保存，未引入后台写入线程。Rust 测试另覆盖目标不可替换、Windows 文件锁、重试与裁剪。未读取用户账本。
