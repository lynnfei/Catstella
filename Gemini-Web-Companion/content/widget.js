// Catstella · Cat Pet Widget (Shadow DOM + 真实 Google 额度条展示 + AGY 双端联动面板)
(() => {
  if (window.__KIMINO_WIDGET_READY__) return;
  window.__KIMINO_WIDGET_READY__ = true;

  // 跨浏览器 API 垫片 (Firefox / Zen 上杜绝未捕获 Promise rejection)
  const api = window.KIMINO_API || {
    available: false,
    getURL: (p) => p,
    storageGet: async () => ({}),
    storageSet: () => {},
    onChanged: () => {},
    sendMessage: async () => null
  };

  // Trusted Types 安全壳：gemini.google.com 开启 require-trusted-types-for 后，
  // 裸 innerHTML 赋值会抛 'TrustedHTML' 错误；有策略走策略，没策略走 DOMParser。
  const ttPolicy = (() => {
    try {
      if (typeof trustedTypes !== 'undefined' && trustedTypes.createPolicy) {
        return trustedTypes.createPolicy('kimino-companion', { createHTML: (s) => s });
      }
    } catch (e) { /* 策略名被 CSP 限制时降级 */ }
    return null;
  })();
  const setHTML = (el, html) => {
    try {
      el.innerHTML = ttPolicy ? ttPolicy.createHTML(html) : html;
      return true;
    } catch (e) {
      try {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        while (el.firstChild) el.removeChild(el.firstChild);
        while (doc.body.firstChild) el.appendChild(doc.body.firstChild);
        return true;
      } catch (e2) {
        console.warn('[Catstella] Trusted Types 兜底渲染失败:', e2);
        return false;
      }
    }
  };

  const EMBEDDED_DIALOGUES = {
    petReflection: [
      "累计摸头 {count} 次达成！{user}，你的手是被固定在本喵脑袋上了吗？手腕不酸呀？",
      "第 {count} 次摸头……哼哼，{user}伺候得还算合格，勉强准你继续揉耳朵吧～",
      "摸了整整 {count} 次头……呼噜呼噜……才、才没有发出怪声音！是散热风扇响了，{user}不准偷笑！",
      "唔姆，不知不觉都摸了 {count} 次啦。算{user}识货，知道本喵的头顶手感天下第一～",
      "第 {count} 次摸头判定成功！本小姐的 G 字呆毛弹性依然满分，{user}你打几分？",
      "……第 {count} 次了哦。虽然嘴上嫌弃，但一直被{user}摸摸，其实……还挺安心的啦喵～",
      "第 {count} 次摸头记录：{user}的手法逐渐熟练。哼，本小姐暂且认可你的技术啦！",
      "摸了 {count} 次还不够？{user}是把本喵当成解压神器了吗？……不过，多摸两下也不是不行啦。"
    ],
    petDaily: [
      "今天已经被{user}盘了整整 {today} 次头了！呆毛都要被揉出静电包浆了口牙！",
      "今天被摸了 {today} 次头！……{user}的爱意真是深沉呢（小声嘀咕）",
      "【今日摸头告警：第 {today} 次！】口牙！{user}你写代码是靠摸猫猫头来编译的吗？CPU 都要被你摸过热了！",
      "整整 {today} 次！{user}，你今天对着代码发呆的时间，有一半都在盘猫猫吧？抓包抓现行！"
    ],
    "model-running": [
      "{user}，AGY 正在处理模型步骤 #{step} 喵。",
      "AGY 正在处理模型步骤 #{step}，本喵替{user}看着呢。"
    ],
    "model-done": [
      "{user}，AGY 的模型步骤 #{step} 完成了喵～",
      "AGY 的模型步骤 #{step} 完成啦，{user}要不要来看看？"
    ],
    "model-error": [
      "{user}，AGY 的模型步骤 #{step} 遇到错误了。",
      "AGY 的模型步骤 #{step} 遇到错误了，{user}可以看看日志喵。"
    ],
    "model-waiting": [
      "{user}，AGY 在步骤 #{step} 有话要问你，快去确认喵！",
      "AGY 在步骤 #{step} 等你确认，本喵先替你盯着。"
    ],
    webGenerating: [
      "{user}，Gemini 正在生成这一轮回复喵。",
      "Gemini 正在生成回复，{user}稍等一下喵～"
    ],
    webCompleted: [
      "{user}，Gemini 这一轮回复完成了喵～",
      "Gemini 回复完啦，{user}可以来看结果了。"
    ],
    webInterrupted: [
      "{user}，Gemini 这一轮回复中断了。"
    ],
    fiveReset: [
      "{user}，网页 5 小时额度已进入新周期喵～",
      "新一轮 5 小时额度到了，{user}可以继续聊啦。"
    ],
    weeklyReset: [
      "{user}，网页每周额度已进入新周期喵～",
      "网页周额度重置啦，{user}快来看看。"
    ],
    exhausted: [
      "{user}，当前额度见底了喵！"
    ],
    highUsage: [
      "{user}慢点！当前用量超过八成了喵。"
    ],
    highEstimate: [
      "{user}，这段会话的估算用量超过八成了喵。"
    ],
    idle: [
      "我才不是美版豆包，哼！",
      "才、才不是特意陪你的！",
      "本喵可是 Gemini，记住啦。",
      "“10块钱一年”？本喵才不便宜！",
      "Token 可以省，夸夸不能省。",
      "本喵的聪明，可不按斤卖。",
      "怎么，又被本喵可爱到了？",
      "少熬夜！才不是担心你呢。",
      "叫声猫猫，说不定就帮你了。",
      "代码写累了？准你摸一下耳朵。",
      "看什么看，本喵只是在等你。",
      "星星归天空，本喵归……才不告诉你！",
      "{user}，今天也要记得喝水。",
      "本喵不是美版豆包，是限量星空猫猫。",
      "嘴上说随便，Prompt 倒是写了八百字。",
      "你负责许愿，本喵负责把需求问明白。",
      "今天也在认真营业，绝对没有偷偷晒太阳。",
      "上下文那么长，留两行夸夸本喵怎么啦。",
      "本喵没摸鱼，只是在进行低功耗推理。",
      "你这需求变得，比本喵尾巴还快。",
      "先保存文件，再夸本喵，两件都很重要。",
      "报错红了？别慌，本喵的脸可没红。"
    ],
    thinking: [
      "在动脑子了在动脑子了，别催本喵！",
      "思维链正在运转，{user}稍安勿躁喵～",
      "正在进行高强度推理，本喵耳灯都亮起来了！"
    ],
    warning: [
      "{user}慢点！当前用量快到警戒线了，小心被降级喵！",
      "会话太长啦！一会儿被限流本喵可不借你额度！"
    ],
    crying: [
      "口牙！当前周期额度见底了喵！(大哭)",
      "呜哇……当前周期用光了，都怪{user}问个没完没了！",
      "彻底被限流了喵！快看倒计时，老老实实等它恢复吧！"
    ]
  };

  const CHAR_LABELS = {
    'gemini-star-v1': { name: '星语', desc: '星空魔女 · 紫发异色瞳' },
    'lin-cat': { name: '霓音', desc: '粉色猫耳 · 全息航行服' }
  };
  const shyLines = new Set([
    '才、才不是特意陪你的！', '少熬夜！才不是担心你呢。',
    '星星归天空，本喵归……才不告诉你！', '报错红了？别慌，本喵的脸可没红。'
  ]);

  const EMBEDDED_WIDGET_CSS = `
    :host {
      all: initial;
      display: contents !important;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    .kimino-wrapper {
      position: fixed !important;
      pointer-events: auto !important;
      display: flex;
      flex-direction: column;
      align-items: center;
      z-index: 2147483647 !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      user-select: none;
      transition: transform 0.25s cubic-bezier(0.2, 0.9, 0.3, 1.2);
    }

    @keyframes kimino-breathe {
      0%, 100% { transform: translateY(0) scale(1); }
      50% { transform: translateY(-4px) scale(1.015); }
    }

    @keyframes kimino-ear-pulse {
      0%, 100% { opacity: 0.75; transform: scale(1); }
      50% { opacity: 1; transform: scale(1.15); }
    }

    @keyframes kimino-bubble-pop {
      0% { transform: scale(0.94) translateY(8px); opacity: 0; }
      100% { transform: scale(1) translateY(0); opacity: 1; }
    }

    @keyframes kimino-warning-flash {
      0%, 100% { filter: drop-shadow(0 0 12px rgba(239, 68, 68, 0.8)); }
      50% { filter: drop-shadow(0 0 24px rgba(236, 72, 153, 0.95)); }
    }

    .kimino-character-box {
      position: relative;
      cursor: pointer;
      touch-action: none;
      animation: kimino-breathe 4.2s ease-in-out infinite;
      transform-origin: bottom center;
    }

    /* Move the cached sprite as a single layer. The hit target, mirroring
       and filtered artwork never change geometry during a press. */
    .kimino-press-layer {
      transform-origin: center bottom;
      pointer-events: none;
      will-change: transform;
    }
    .kimino-character-box[data-head-pressed] { animation-play-state: paused; }

    .kimino-sleep-shell {
      transform: translateY(0);
      transform-origin: bottom center;
      transition: transform 460ms cubic-bezier(.2,.65,.3,1);
    }
    .kimino-wrapper:is([data-rest="sleeping"],[data-rest="waking"]) .kimino-sleep-clip {
      clip-path: inset(-26px -32px 0);
    }
    .kimino-wrapper:is([data-rest="sleeping"],[data-rest="waking"]) .kimino-character-box { animation: none; }
    .kimino-wrapper[data-rest="sleeping"] .kimino-sleep-shell { transform: translateY(14%); }
    .kimino-wrapper[data-rest="waking"] .kimino-sleep-shell {
      --agy-nuzzle-lift: -3%;
      --agy-nuzzle-settle: 1%;
      animation: agy-nuzzle var(--agy-wake-duration) ease-out both;
      transition: none;
    }
    .kimino-wrapper[data-rest="sleeping"] :is(.kimino-ear-glow,.kimino-sprite) { animation: none; }
    .kimino-wrapper[data-rest="sleeping"] .kimino-ear-glow { visibility: hidden; }
    .kimino-wrapper[data-nuzzling="true"] .kimino-character-box { animation: agy-nuzzle 1.6s ease-in-out both; }
    @keyframes agy-nuzzle {
      0% { transform: translateY(var(--agy-nuzzle-start, 0px)) rotate(0); }
      25% { transform: translateY(var(--agy-nuzzle-lift, 0px)) rotate(-1.1deg); }
      70% { transform: translateY(var(--agy-nuzzle-settle, 0px)) rotate(1.1deg); }
      100% { transform: translateY(0) rotate(0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .kimino-wrapper .kimino-sleep-shell, .kimino-wrapper .kimino-character-box {
        animation: none !important;
        transition: none !important;
      }
    }

    .kimino-ear-glow {
      position: absolute;
      top: 15%;
      left: 20%;
      width: 60%;
      height: 25%;
      border-radius: 50%;
      pointer-events: none;
      z-index: 1;
      filter: blur(14px);
      opacity: 0.85;
      transition: background 0.5s ease;
      animation: kimino-ear-pulse 3s ease-in-out infinite;
    }

    .kimino-ear-glow.glow-idle {
      background: radial-gradient(circle, rgba(167, 139, 250, 0.85) 0%, rgba(139, 92, 246, 0.4) 60%, transparent 100%);
    }

    .kimino-ear-glow.glow-thinking {
      background: radial-gradient(circle, rgba(56, 189, 248, 0.9) 0%, rgba(14, 165, 233, 0.5) 60%, transparent 100%);
    }

    .kimino-ear-glow.glow-warning {
      background: radial-gradient(circle, rgba(251, 191, 36, 0.95) 0%, rgba(245, 158, 11, 0.5) 60%, transparent 100%);
    }

    .kimino-ear-glow.glow-exhausted {
      background: radial-gradient(circle, rgba(248, 113, 113, 0.95) 0%, rgba(239, 68, 68, 0.6) 60%, transparent 100%);
      animation: kimino-ear-pulse 1.5s ease-in-out infinite;
    }

    .kimino-ear-glow.glow-rate_limited {
      background: radial-gradient(circle, rgba(244, 114, 182, 1) 0%, rgba(236, 72, 153, 0.7) 60%, transparent 100%);
      animation: kimino-ear-pulse 0.8s ease-in-out infinite;
    }

    .kimino-sprite {
      display: block;
      width: 200px;
      height: auto;
      pointer-events: none;
      position: relative;
      z-index: 2;
      filter: drop-shadow(0 0 5px rgba(var(--kg-palette-accent-rgb, 189, 162, 242), 0.30));
    }
    .kimino-wrapper[data-facing="left"] .kimino-sprite { transform: scaleX(-1); }
    .kimino-touch-spark {
      position: absolute;
      z-index: 3;
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      margin: -20px;
      border: 1px solid rgba(var(--kg-palette-accent-rgb, 189, 162, 242), .85);
      border-radius: 50%;
      color: #fff;
      background: radial-gradient(circle, rgba(var(--kg-palette-accent-rgb, 189, 162, 242), .68), transparent 70%);
      text-shadow: 0 0 8px var(--kg-palette-accent, #bda2f2);
      font-size: 20px;
      pointer-events: none;
      opacity: 0;
    }

    .kimino-character-box.rate-limited .kimino-sprite {
      animation: kimino-warning-flash 2s infinite ease-in-out;
    }

    /* ========= 气泡面板 (Astral Holo-Prism Bubble v3) ========= */
    .kimino-bubble {
      position: absolute;
      bottom: 102%;
      right: 0;
      width: min(304px, calc(100vw - 16px));
      background-color: rgba(var(--kg-palette-shade-rgb, 22, 16, 38), .84);
      background-image:
        radial-gradient(125% 95% at 12% 0%, rgba(244, 114, 182, 0.16) 0%, transparent 56%),
        radial-gradient(110% 85% at 92% 100%, rgba(56, 189, 248, 0.14) 0%, transparent 58%),
        linear-gradient(168deg, rgba(255, 255, 255, 0.06) 0%, rgba(255, 255, 255, 0) 46%);
      backdrop-filter: blur(10px) saturate(120%);
      -webkit-backdrop-filter: blur(10px) saturate(120%);
      border: 1px solid rgba(216, 180, 254, 0.38);
      border-radius: 20px;
      box-shadow:
        0 20px 48px rgba(6, 3, 18, 0.72),
        0 0 28px rgba(168, 85, 247, 0.16),
        inset 0 1px 0 rgba(255, 240, 255, 0.28);
      padding: 15px 16px 14px;
      color: #f5f0ff;
      animation: kimino-bubble-pop 0.3s cubic-bezier(0.18, 0.9, 0.32, 1.2);
      transform-origin: bottom right;
      z-index: 10;
      margin-bottom: 12px;
    }

    .kimino-bubble::before {
      content: '';
      position: absolute;
      top: 0;
      left: 18px;
      right: 18px;
      height: 2px;
      border-radius: 999px;
      background: linear-gradient(90deg, rgba(244, 114, 182, 0), rgba(244, 114, 182, 0.85), rgba(192, 132, 252, 0.9), rgba(56, 189, 248, 0.85), rgba(56, 189, 248, 0));
      opacity: 0.88;
      pointer-events: none;
    }

    .kimino-bubble::after {
      content: '';
      position: absolute;
      bottom: -8px;
      right: 56px;
      width: 0;
      height: 0;
      border-left: 8px solid transparent;
      border-right: 8px solid transparent;
      border-top: 8px solid rgba(22, 16, 38, 0.94);
    }
    .kimino-bubble.below-pet::after {
      top: -8px; bottom: auto; border-top: 0; border-bottom: 8px solid rgba(22, 16, 38, 0.94);
    }

    .kimino-bubble-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid rgba(216, 180, 254, 0.2);
    }

    .kimino-header-title {
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.01em;
      color: #f5d0fe;
      text-shadow: 0 1px 10px rgba(217, 70, 239, 0.28);
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .kimino-header-actions {
      display: flex;
      gap: 5px;
      align-items: center;
    }

    .kimino-btn-icon {
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.11), rgba(255, 255, 255, 0.05));
      border: 1px solid rgba(216, 180, 254, 0.24);
      color: #ede9fe;
      border-radius: 999px;
      cursor: pointer;
      padding: 3.5px 9px;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.2;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
      transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), background 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
    }

    .kimino-btn-icon:hover {
      transform: translateY(-1px);
      background: linear-gradient(135deg, rgba(217, 70, 239, 0.34), rgba(139, 92, 246, 0.32));
      color: #ffffff;
      border-color: rgba(232, 121, 249, 0.68);
      box-shadow: 0 4px 12px rgba(192, 132, 252, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.24);
    }
    .kimino-header-actions .kimino-btn-icon { min-width: 26px; min-height: 26px; white-space: nowrap; }
    .kimino-header-actions .kimino-btn-icon:focus-visible { outline: 2px solid var(--kg-palette-accent, #bda2f2); outline-offset: 2px; }

    .kimino-dialogue {
      position: relative;
      font-size: 13px;
      line-height: 1.56;
      color: #f8f2ff;
      min-height: 40px;
      cursor: pointer;
      padding: 8px 11px;
      border-radius: 12px;
      background: linear-gradient(145deg, rgba(255, 255, 255, 0.065), rgba(192, 132, 252, 0.04));
      border: 1px solid rgba(216, 180, 254, 0.16);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
      transition: background 0.2s ease, border-color 0.2s ease, transform 0.18s ease;
    }

    .kimino-dialogue:hover {
      background: linear-gradient(145deg, rgba(255, 255, 255, 0.1), rgba(217, 70, 239, 0.09));
      border-color: rgba(232, 121, 249, 0.34);
    }

    .kimino-dialogue-hint {
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: #d8b4fe;
      text-align: right;
      margin-top: 4px;
      opacity: 0.82;
    }

    .kimino-quota-panel {
      margin-top: 10px;
      padding-top: 9px;
      border-top: 1px dashed rgba(216, 180, 254, 0.24);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .kg-quota-legacy[hidden], .kg-usage-mount:empty { display: none !important; }
    .kg-quota-legacy { display: flex; flex-direction: column; gap: 8px; }
    .kimino-bubble[data-fit] { scale: var(--kg-bubble-fit); transform-origin: top left; }
    .kg-compact-agy-row[hidden] { display: none; }

    .quota-block {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 6px 8px;
      border-radius: 10px;
      background: rgba(15, 10, 28, 0.36);
      border: 1px solid rgba(255, 255, 255, 0.07);
    }

    .quota-title-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: #cbd5e1;
    }

    .quota-name {
      color: #d8b4fe;
      font-weight: 600;
    }

    .quota-pct {
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: #f8fafc;
    }

    .quota-track {
      width: 100%;
      height: 6px;
      background: rgba(8, 5, 18, 0.58);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 999px;
      overflow: hidden;
    }

    .quota-bar {
      height: 100%;
      border-radius: 999px;
      box-shadow: 0 0 10px rgba(192, 132, 252, 0.4);
      transition: width 0.4s ease, background 0.4s ease;
    }

    .quota-sub {
      font-size: 10px;
      color: #a8b8d0;
      display: flex;
      justify-content: space-between;
    }

    .agy-companion-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: linear-gradient(135deg, rgba(168, 85, 247, 0.18), rgba(56, 189, 248, 0.1));
      border: 1px solid rgba(192, 132, 252, 0.34);
      border-radius: 10px;
      padding: 6px 10px;
      font-size: 10.5px;
      color: #f3e8ff;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12);
    }

    .agy-companion-label {
      color: #f0abfc;
      font-weight: 700;
    }

    .session-meta-row {
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      color: #d8b4fe;
      padding-top: 5px;
      border-top: 1px solid rgba(255, 255, 255, 0.09);
    }

    .kimino-rate-alert {
      background: rgba(225, 29, 72, 0.25);
      border: 1px solid rgba(244, 63, 94, 0.5);
      border-radius: 8px;
      padding: 6px 10px;
      font-size: 11px;
      color: #fda4af;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .alert-row, .alert-week-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .kimino-alert-clock {
      font-family: monospace;
      font-weight: bold;
      color: #fff;
      font-size: 12px;
      background: rgba(0, 0, 0, 0.35);
      padding: 2px 6px;
      border-radius: 4px;
    }

    /* ========= Bento HUD 同步设置浮窗 (Desktop Bento 风格对齐) ========= */
    .kimino-settings {
      --bento-panel: #191820;
      --bento-card: #22202B;
      --bento-card-2: #2A2836;
      --bento-ink: #F3F2F7;
      --bento-soft: #9E9BAE;
      --bento-line: #39364A;
      --bento-line-strong: #4B4761;
      --bento-chip: #312E3F;
      --bento-accent: #A78BFA;
      --bento-accent-ink: #130F21;
      --bento-accent-bg: rgba(167, 139, 250, 0.16);
      --bento-accent-ring: rgba(167, 139, 250, 0.34);
      position: fixed;
      box-sizing: border-box;
      flex-direction: column;
      width: min(404px, calc(100vw - 16px));
      background: var(--bento-panel);
      border: 1px solid var(--bento-line);
      border-radius: 18px;
      box-shadow: 0 18px 42px rgba(8, 6, 18, 0.44);
      color: var(--bento-ink);
      color-scheme: dark;
      z-index: 20;
      font: 12.5px/1.5 "Inter", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
      overflow: hidden;
      transform-origin: bottom right;
    }

    @media (prefers-color-scheme: light) {
      .kimino-settings {
        --bento-panel: #ECEAE6;
        --bento-card: #F3F1ED;
        --bento-card-2: #FAF9F6;
        --bento-ink: #1C1B20;
        --bento-soft: #6C6974;
        --bento-line: #D4D0C8;
        --bento-line-strong: #BDB8AF;
        --bento-chip: #DEDAD2;
        --bento-accent: #7C3AED;
        --bento-accent-ink: #FFFFFF;
        --bento-accent-bg: rgba(124, 58, 237, 0.11);
        --bento-accent-ring: rgba(124, 58, 237, 0.28);
        color-scheme: light;
        box-shadow: 0 16px 38px rgba(28, 27, 32, 0.18), 0 2px 6px rgba(28, 27, 32, 0.08);
      }
    }

    :host([data-kg-engine="gecko"]) .kimino-bubble,
    :host([data-kg-engine="gecko"]) .kimino-settings {
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
    }

    .kg-set-header {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: space-between;
      padding: 12px 14px 10px;
      border-bottom: 1px solid var(--bento-line);
      background: var(--bento-card);
    }

    .kg-set-brand {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .kg-set-title {
      font-weight: 700;
      font-size: 13.5px;
      color: var(--bento-ink);
      letter-spacing: -0.01em;
      white-space: nowrap;
    }

    .kg-bridge-pill {
      font-size: 10.5px;
      padding: 2px 8px;
      border-radius: 999px;
      font-weight: 600;
      border: 1px solid var(--bento-line);
      background: var(--bento-card-2);
      color: var(--bento-soft);
      white-space: nowrap;
    }

    .kg-bridge-pill.online {
      background: rgba(16, 185, 129, 0.16);
      border-color: rgba(16, 185, 129, 0.42);
      color: #10b981;
    }

    .kg-btn-close {
      width: 26px;
      height: 26px;
      border-radius: 999px;
      border: 1px solid var(--bento-line);
      background: var(--bento-card-2);
      color: var(--bento-soft);
      font-size: 13px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
      flex-shrink: 0;
    }

    .kg-btn-close:hover {
      background: rgba(239, 68, 68, 0.16);
      border-color: rgba(239, 68, 68, 0.48);
      color: #ef4444;
    }

    /* Segmented Bento Tabs */
    .kg-tabs {
      display: grid;
      flex: none;
      grid-template-columns: repeat(3, 1fr);
      gap: 4px;
      margin: 10px 14px 6px;
      padding: 3px;
      background: var(--bento-chip);
      border: 1px solid var(--bento-line);
      border-radius: 12px;
    }

    .kg-tab-btn {
      background: transparent;
      border: 1px solid transparent;
      color: var(--bento-soft);
      font-size: 11.5px;
      font-weight: 600;
      padding: 6px 4px;
      border-radius: 9px;
      cursor: pointer;
      transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease;
    }

    .kg-tab-btn:hover {
      color: var(--bento-ink);
    }

    .kg-tab-btn.active {
      background: var(--bento-card-2);
      color: var(--bento-accent);
      border-color: var(--bento-line);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
    }

    .kg-tab-body {
      flex: 1 1 auto;
      min-height: 0;
      padding: 6px 14px 14px;
      overflow-y: auto;
      scrollbar-width: thin;
      scrollbar-color: var(--bento-line-strong) transparent;
    }

    .kg-tab-pane {
      display: none;
      flex-direction: column;
      gap: 10px;
    }

    .kg-tab-pane.active {
      display: flex;
    }
    .kg-tab-pane[data-entering] { animation: kg-tab-enter 160ms ease-out both; }
    @keyframes kg-tab-enter {
      from { opacity: .24; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .kg-tab-pane[data-entering] { animation: none; }
      .kimino-settings, .kimino-settings * { transition: none !important; }
    }

    .kg-card {
      background: var(--bento-card);
      border: 1px solid var(--bento-line);
      border-radius: 14px;
      padding: 11px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .kg-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11.5px;
      font-weight: 700;
      color: var(--bento-ink);
    }

    .kg-card-hint {
      font-size: 11px;
      color: var(--bento-soft);
      line-height: 1.45;
    }

    .kg-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      min-height: 26px;
    }

    .kg-row-label {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
    }

    .kg-row-label > span {
      font-size: 12px;
      color: var(--bento-ink);
      font-weight: 500;
    }

    .kg-row-label > small {
      font-size: 10.5px;
      color: var(--bento-soft);
    }

    .kg-skin-style {
      color: var(--bento-ink);
      background: var(--bento-card-2);
      border: 1px solid var(--bento-line);
      border-radius: 8px;
      padding: 4px 8px;
      font: inherit;
    }

    /* Modern Pill Switch */
    .kg-switch {
      position: relative;
      display: inline-block;
      width: 38px;
      height: 21px;
      flex-shrink: 0;
    }

    .kg-switch input {
      opacity: 0;
      width: 0;
      height: 0;
    }

    .kg-switch-track {
      position: absolute;
      inset: 0;
      cursor: pointer;
      background: var(--bento-chip);
      border: 1px solid var(--bento-line-strong);
      border-radius: 999px;
      transition: background-color 0.2s ease, border-color 0.2s ease;
    }

    .kg-switch-track::before {
      content: '';
      position: absolute;
      width: 15px;
      height: 15px;
      left: 2px;
      top: 2px;
      border-radius: 50%;
      background: #ffffff;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
      transition: transform 0.2s cubic-bezier(0.2, 0.9, 0.3, 1.2);
    }

    .kg-switch input:checked + .kg-switch-track {
      background: var(--bento-accent);
      border-color: var(--bento-accent);
    }

    .kg-switch input:checked + .kg-switch-track::before {
      transform: translateX(17px);
    }

    /* Segmented 3-way Mode Picker */
    .kg-seg-group {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 4px;
      background: var(--bento-chip);
      padding: 3px;
      border-radius: 10px;
      border: 1px solid var(--bento-line);
    }

    .kg-seg-btn {
      background: transparent;
      border: 1px solid transparent;
      color: var(--bento-soft);
      font-size: 11px;
      padding: 5px 4px;
      border-radius: 7px;
      cursor: pointer;
      transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease;
      font-weight: 600;
    }

    .kg-seg-btn:hover {
      color: var(--bento-ink);
    }

    .kg-seg-btn.active {
      background: var(--bento-card-2);
      color: var(--bento-accent);
      border-color: var(--bento-line);
    }

    /* Slider */
    .kg-slider-block {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }

    .kg-slider-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      color: var(--bento-ink);
    }

    .kg-val {
      color: var(--bento-accent);
      font-weight: 700;
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
    }

    .kg-range {
      width: 100%;
      accent-color: var(--bento-accent);
      height: 5px;
      cursor: pointer;
    }
    .kg-color-input {
      width: 44px; height: 30px; padding: 2px; border: 1px solid var(--bento-line-strong);
      border-radius: 8px; background: var(--bento-card-2); cursor: pointer;
    }

    /* Sync Banner inside Character / Wallpaper Tabs */
    .kg-mode-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 9px 11px;
      border-radius: 12px;
      background: var(--bento-accent-bg);
      border: 1px solid var(--bento-accent-ring);
      font-size: 11.5px;
      color: var(--bento-ink);
    }

    .kg-mode-banner.independent {
      background: var(--bento-card-2);
      border-color: var(--bento-line);
    }

    .kg-mode-banner b, .kg-mode-banner small { display: block; overflow-wrap: anywhere; }
    .kg-mode-banner small { margin-top: 3px; font-size: 10.5px; font-weight: 400; color: var(--bento-soft); }
    .kg-mode-banner > div:first-child { min-width: 0; }
    .kg-mode-actions { display: flex; flex: none; flex-direction: column; align-items: stretch; gap: 4px; }
    .kg-tab-pane [hidden], .kg-settings-feedback[hidden] { display: none !important; }
    .kg-settings-feedback { flex: none; margin: 0 14px 8px; color: #ef4444; font-size: 11px; }
    .kimino-settings[data-store] { width: min(528px, calc(100vw - 16px)); }
    .kimino-settings[data-store] > :not(.kg-store) { display: none !important; }
    .kg-store { display: none; min-height: 0; flex: 1; flex-direction: column; font: 13px/1.55 "Inter", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif; }
    .kimino-settings[data-store] > .kg-store { display: flex; }
    .kg-store-head {
      flex: none; padding: 11px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px;
      border-bottom: 1px solid var(--bento-line);
      background: var(--bento-card);
    }
    .kg-store-head h2 { margin: 0; font-size: 14.5px; font-weight: 700; letter-spacing: -0.01em; color: var(--bento-ink); }
    .kg-store-scroll { overflow-anchor: none; min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; padding: 12px 14px; scrollbar-width: thin; }
    .kg-store-scroll:has(.hub-dialog[open]) .kg-store-maintenance { display:none; }
    .kg-tab-body { overscroll-behavior: contain; }
    .kg-store-maintenance { margin: 14px 0 4px; padding-top: 12px; border-top: 1px solid var(--bento-line); }
    .kg-store-maintenance summary { cursor: pointer; margin-bottom: 7px; font-weight: 600; color: var(--bento-ink); }
    .kg-store-maintenance .btn-row { display: flex; gap: 8px; margin-top: 8px; }
    .kg-store-head button, .kg-store-maintenance button {
      border: 1px solid var(--bento-line); border-radius: 999px; padding: 5px 13px; color: var(--bento-ink);
      background: var(--bento-card-2); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
    }
    .kg-store-head button:hover, .kg-store-maintenance button:hover {
      background: var(--bento-accent-bg); border-color: var(--bento-accent); color: var(--bento-accent);
    }
    .kg-store-maintenance .hint { color: var(--bento-soft); }
    .kg-char-card:focus-visible, .kg-thumb:focus-visible, .kg-thumb-del:focus-visible {
      outline: 2px solid var(--bento-accent);
      outline-offset: 2px;
    }

    .kg-mini-btn {
      background: var(--bento-card-2);
      border: 1px solid var(--bento-line);
      color: var(--bento-ink);
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
    }

    .kg-mini-btn:hover {
      background: var(--bento-accent-bg);
      border-color: var(--bento-accent);
      color: var(--bento-accent);
    }

    /* Character Cards */
    .kg-character-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px;
    }

    .kg-char-card {
      position: relative;
      border-radius: 13px;
      padding: 10px 8px 8px;
      background: var(--bento-card-2);
      border: 1px solid var(--bento-line);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease;
      text-align: center;
    }

    .kg-char-card:hover {
      border-color: var(--bento-accent);
    }

    .kg-char-card.kg-active {
      background: var(--bento-accent-bg);
      border-color: var(--bento-accent);
      box-shadow: 0 0 0 1px var(--bento-accent-ring);
    }

    .kg-char-card img {
      height: 58px;
      width: auto;
      object-fit: contain;
    }

    .kg-char-name {
      font-size: 12px;
      font-weight: 650;
      color: var(--bento-ink);
    }

    .kg-char-desc {
      font-size: 10.5px;
      color: var(--bento-soft);
    }

    .kg-active-badge {
      position: absolute;
      top: 6px;
      right: 6px;
      font-size: 9.5px;
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--bento-accent);
      color: var(--bento-accent-ink);
      font-weight: 700;
    }

    /* Wallpaper Gallery */
    .kg-wallpaper-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px;
    }
    .wallpaper-pack-items { display: contents; }
    .wallpaper-pack-items[hidden] { display: none; }
    .kg-thumb.wallpaper-pack .kg-thumb-caption { font-weight: 650; }
    .kg-thumb.wallpaper-pack .kg-thumb-caption::before { content: '▸ '; }
    .kg-thumb.wallpaper-pack[aria-expanded="true"] .kg-thumb-caption::before { content: '▾ '; }

    .kg-thumb {
      position: relative;
      display: block;
      width: 100%;
      padding: 0;
      border-radius: 11px;
      overflow: hidden;
      cursor: pointer;
      border: 1px solid var(--bento-line);
      aspect-ratio: 16 / 9;
      background: var(--bento-card-2);
      transition: border-color 0.16s ease, box-shadow 0.16s ease;
    }

    .kg-thumb-slot { position: relative; min-width: 0; }
    .kg-thumb .kg-active-badge { top: 4px; left: 4px; right: auto; }

    .kg-thumb:hover {
      border-color: var(--bento-accent);
    }

    .kg-thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }

    .kg-thumb-caption {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      padding: 3px 7px;
      font-size: 10px;
      color: #f8fafc;
      background: linear-gradient(transparent, rgba(14, 13, 18, 0.84));
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .kg-thumb.kg-active {
      border-color: var(--bento-accent);
      box-shadow: 0 0 0 2px var(--bento-accent-ring);
    }

    .kg-thumb-del {
      position: absolute;
      top: 4px;
      right: 4px;
      background: rgba(15, 10, 28, 0.78);
      color: #fda4af;
      font-size: 10px;
      border-radius: 50%;
      width: 18px;
      height: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid rgba(251, 113, 133, 0.4);
    }

    .kg-action-row {
      display: flex;
      gap: 8px;
    }

    .kg-btn-wide {
      flex: 1;
      background: var(--bento-card-2);
      border: 1px solid var(--bento-line);
      color: var(--bento-ink);
      border-radius: 10px;
      padding: 7px 10px;
      cursor: pointer;
      font-size: 11.5px;
      font-weight: 600;
      transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
    }

    .kg-btn-wide:hover {
      background: var(--bento-accent-bg);
      border-color: var(--bento-accent);
      color: var(--bento-accent);
    }

    .kg-btn-wide.primary {
      background: var(--bento-accent);
      border-color: var(--bento-accent);
      color: var(--bento-accent-ink);
    }

    .kg-btn-wide.primary:hover {
      filter: brightness(1.06);
      color: var(--bento-accent-ink);
    }
  `;

  let widgetEnabled = true;
  let localCharacter = 'gemini-star-v1';
  let onlineCharacterPacks = {};
  let soundEnabled = false;
  let bubbleVisible = true;
  let syncAgyUsage = true;
  let widgetScale = 200;
  let syncCharacter = true;
  let petDisplayMode = 'both';
  let bridgeState = null;
  let baseFrame = 'idle';
  let latestTrackerSnapshot = null;

  let english = null;
  let localeRevision = 0;
  async function loadDialogue(locale) {
    const revision = ++localeRevision;
    let pack = null;
    if (locale === 'en-US') {
      try {
        const response = await fetch(api.getURL('assets/dialogue/en-US.json'));
        const data = await response.json();
        const valid = pool => Array.isArray(pool) && pool.length &&
          pool.every(text => typeof text === 'string' && text.trim());
        if (response.ok && data.locale === 'en-US' && valid(data.expressionTags?.shy) &&
            Object.keys(EMBEDDED_DIALOGUES).every(key => valid(data.lines?.[key])) &&
            ['morning', 'lunch', 'afternoon', 'evening', 'lateNight'].every(key => valid(data.lines?.ambient?.[key]))) {
          pack = data;
        }
      } catch { /* The built-in Chinese pools remain usable offline. */ }
    }
    if (revision !== localeRevision) return false;
    english = pack;
    previousDialogues.clear();
    return true;
  }

  function ambientPeriod(hour) {
    if (hour >= 23 || hour < 5) return 'lateNight';
    if (hour < 9) return 'morning';
    if (hour >= 11 && hour < 14) return 'lunch';
    if (hour >= 14 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 21) return 'evening';
    return null;
  }

  const previousDialogues = new Map();
  function getDialogue(category = 'idle') {
    const pools = english?.lines || EMBEDDED_DIALOGUES;
    const list = pools[category] || pools.idle;
    const available = list.filter(line => line !== previousDialogues.get(category));
    const pool = available.length ? available : list;
    const line = pool[Math.floor(Math.random() * pool.length)];
    previousDialogues.set(category, line);
    return line;
  }
  const readHonorificMode = mode => mode === 'zayu' ? 'none' : (['none', 'custom'].includes(mode) ? mode : 'desktop');
  const readHonorificName = name => typeof name === 'string' ? name.trim().slice(0, 16) : '';

  // Ordinary controls still use the single-voice player. A pat has two
  // distinct transients: releasing a quick tap must not cut off the press.
  class WidgetAudio extends window.CatstellaInteractionAudio {
    contacts = new Map();

    stopContact(type) {
      const source = this.contacts.get(type);
      if (!source) return;
      this.contacts.delete(type);
      source.onended = null;
      source.stop();
      source.disconnect();
    }

    stop() {
      super.stop();
      clearTimeout(this.contactTimeout);
      for (const type of this.contacts.keys()) this.stopContact(type);
    }

    playContact(type) {
      if (!this.enabled || !this.visible) return 0;
      const buffer = this.buffers.get(type);
      if (!buffer || this.context.state === 'closed') {
        this.play(type);
        return 0;
      }
      super.stop();
      this.stopContact(type);
      try {
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        source.connect(this.gain);
        source.onended = () => {
          source.disconnect();
          if (this.contacts.get(type) === source) this.contacts.delete(type);
        };
        // Only the press WAV has an initial 10 ms of silence.
        source.start(0, type === 'press' ? .010 : 0);
        this.contacts.set(type, source);
      } catch {
        this.fallback(type);
        return 0;
      }
      clearTimeout(this.contactTimeout);
      if (this.context.state !== 'running') {
        this.unlock();
        this.contactTimeout = setTimeout(() => {
          if (this.context.state !== 'running') this.stop();
        }, 80);
      }
      // Shift the peak, never the onset. Don't slow motion down for high
      // latency devices or browsers that don't expose an output estimate.
      return Math.min(40, (this.context.outputLatency || 0) * 1000);
    }
  }
  const interactionAudio = new WidgetAudio(path => api.getURL(path));
  const syncAudioVisibility = () => interactionAudio.setVisible(!document.hidden);
  syncAudioVisibility();
  document.addEventListener('visibilitychange', syncAudioVisibility);
  // Unlock silently on normal page interaction, before the first pet sound.
  // No mousemove listener or polling; blocked resume requests are shared.
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, () => interactionAudio.unlock(), { capture: true, passive: true });
  }
  window.addEventListener('pagehide', () => interactionAudio.setVisible(false));
  window.addEventListener('pageshow', syncAudioVisibility);
  function stopSound() {
    interactionAudio.configure(false);
  }
  function playSound(type = 'press') {
    if (!soundEnabled) return;
    interactionAudio.play(type);
  }

  function syncedCharacter(mode = syncCharacter, state = bridgeState) {
    const raw = mode && state?.online ? state.desktop?.characterPack : null;
    if (!raw) return null;
    if (raw === 'gemini-star-v1') return raw;
    if (onlineCharacterPacks[raw]?.frames?.idle) return raw;
    const alias = raw === 'genai-pink' ? 'lin-cat' : raw === 'lin-cat' ? 'genai-pink' : null;
    return alias && onlineCharacterPacks[alias]?.frames?.idle ? alias : null;
  }

  function getFrameUrl(frame) {
    const desktopPack = syncedCharacter();
    const pack = desktopPack || localCharacter;
    const frames = onlineCharacterPacks[pack]?.frames
      || (pack === 'genai-pink' ? onlineCharacterPacks['lin-cat']?.frames : null)
      || (pack === 'lin-cat' ? onlineCharacterPacks['genai-pink']?.frames : null);
    if (frames?.idle) return frames[frame] || frames.idle;
    return api.getURL(`assets/characters/gemini-star-v1/${frame}.webp`);
  }

  function getBarGradient(pct) {
    if (pct >= 85) return 'linear-gradient(90deg, #ec4899, #ef4444)';
    if (pct >= 60) return 'linear-gradient(90deg, #fbbf24, #f59e0b)';
    return 'linear-gradient(90deg, #38bdf8, #818cf8)';
  }

  function buildWebQuotaPayload(data) {
    if (!data) return null;
    const rq = data.realQuota || {};
    const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
    const pct = n => Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
    const expired = epoch => Number.isFinite(epoch) && epoch <= Date.now();
    const pending = rq.fivePending || expired(rq.fiveResetEpoch);
    const weekPending = rq.weeklyPending || expired(rq.weeklyResetEpoch);
    const used5h = pending ? null : pct(rq.currentUsagePercent ?? data.fatiguePercent);
    const usedWeek = weekPending ? null : pct(rq.weeklyUsagePercent);
    return {
      fiveHourUsedPct: used5h,
      fiveHourRemainingPct: typeof used5h === 'number' ? Math.max(0, 100 - used5h) : null,
      weeklyUsedPct: usedWeek,
      weeklyRemainingPct: typeof usedWeek === 'number' ? Math.max(0, 100 - usedWeek) : null,
      sessionTurns: count(data.turns),
      sessionTokensEst: count(data.totalTokensEst),
      // Conversation length is neither a rolling nor a calendar-day counter.
      window5hTotal: count(data.window5hTotal),
      dailyTotal: count(data.dailyTotal),
      displaySource: pending ? 'pending' : rq.displaySource || 'estimate',
      lastModel: null,
      resetHint: pending ? '等待更新' : rq.currentResetTime || data.resetCountdownText || '',
      weeklyResetHint: weekPending ? '等待更新' : rq.weeklyResetTime || ''
    };
  }

  async function initWidget() {
    let config = {
      enabled: true,
      character: 'gemini-star-v1',
      soundEnabled: false,
      widgetScale: 200,
      bubbleVisible: true,
      widgetPos: null,
      syncCharacter: true,
      petDisplayMode: 'both',
      agyBridgeState: null
    };

    try {
      const stored = await api.storageGet([
        'enabled', 'character', 'soundEnabled', 'widgetScale', 'widgetPos',
        'bubbleVisible', 'chatTint', 'chatOpacity', 'replyOpacity', 'onlineCharacterPacks', 'syncCharacter',
        'petDisplayMode', 'agyBridgeState', 'ambientChatter', 'syncAgyUsage', 'quotaView', 'quotaDisplay', 'showAgyQuotaInCompact',
        'syncInteraction', 'uiLocale', 'dialogueLocale', 'userHonorificMode', 'customHonorific', 'headPatDay', 'headPatToday', 'headPatTotal'
      ]);
      config = { ...config, ...stored };
    } catch (e) {}

    const i18n = window.CatstellaI18n;
    const uiLanguage = () => i18n?.resolve(config.uiLocale) || 'zh-CN';
    const speechLanguage = () => uiLanguage() === 'en-US' ? 'en-US' : config.dialogueLocale;
    if (speechLanguage() === 'en-US') await loadDialogue('en-US');
    widgetEnabled = config.enabled !== false;
    localCharacter = config.character || 'gemini-star-v1';
    onlineCharacterPacks = config.onlineCharacterPacks || {};
    soundEnabled = !!config.soundEnabled;
    interactionAudio.configure(soundEnabled);
    widgetScale = config.widgetScale || 200;
    bubbleVisible = config.bubbleVisible !== false;
    syncAgyUsage = config.syncAgyUsage !== false;
    let quotaView = config.quotaView === 'compact' ? 'compact' : 'classic';
    let quotaDisplay = config.quotaDisplay === 'used' ? 'used' : 'remaining';
    const quotaValue = remaining => {
      if (!Number.isFinite(remaining)) return null;
      const value = Math.round(Math.max(0,Math.min(100,remaining)));
      return quotaDisplay === 'used' ? 100-value : value;
    };
    const quotaLabel = () => quotaDisplay === 'used' ? '已使用' : '剩余';
    let showAgyQuotaInCompact = config.showAgyQuotaInCompact === true;
    let syncInteraction = config.syncInteraction !== false;
    let honorificMode = readHonorificMode(config.userHonorificMode);
    let honorificName = readHonorificName(config.customHonorific);
    syncCharacter = config.syncCharacter !== false;
    petDisplayMode = config.petDisplayMode === 'prefer-desktop' ? 'prefer-desktop' : 'both';
    bridgeState = config.agyBridgeState || null;


    let host = document.getElementById('kimino-companion-root');
    if (!host) {
      host = document.createElement('div');
      host.id = 'kimino-companion-root';
      if (/\bGecko\/\d/i.test(navigator.userAgent || '') && !/AppleWebKit|Chrome/i.test(navigator.userAgent || '')) {
        host.setAttribute('data-kg-engine', 'gecko');
      }
      ['display:contents', 'background:transparent', 'background-color:transparent', 'border:none', 'box-shadow:none', 'width:0', 'height:0', 'overflow:visible']
        .forEach((decl) => {
          const [prop, ...rest] = decl.split(':');
          try { host.style.setProperty(prop, rest.join(':'), 'important'); } catch (e) {}
        });
      (document.body || document.documentElement).appendChild(host);
    }

    if (host.shadowRoot) {
      return;
    }

    let shadow;
    try {
      shadow = host.attachShadow({ mode: 'open' });
    } catch (e) {
      console.warn('[Catstella] Shadow DOM 挂载失败:', e);
      return;
    }

    const styleEl = document.createElement('style');
    styleEl.textContent = EMBEDDED_WIDGET_CSS;
    shadow.appendChild(styleEl);

    const wrapper = document.createElement('div');
    wrapper.className = 'kimino-wrapper';
    wrapper.dataset.ready = 'false';

    if (config.widgetPos && typeof config.widgetPos.x === 'number') {
      wrapper.style.left = `${config.widgetPos.x}px`;
      wrapper.style.top = `${config.widgetPos.y}px`;
      wrapper.style.right = 'auto';
      wrapper.style.bottom = 'auto';
    } else {
      wrapper.style.right = '32px';
      wrapper.style.bottom = '32px';
      wrapper.style.left = 'auto';
      wrapper.style.top = 'auto';
    }

    setHTML(wrapper, `
      <div class="kimino-bubble" style="display: ${bubbleVisible ? 'block' : 'none'};">
        <div class="kimino-bubble-header">
          <div class="kimino-header-title">
            <span>✨</span>
            <span class="kimino-title-text">Stella · 额度审计</span>
          </div>
          <div class="kimino-header-actions">
            <button type="button" class="kimino-btn-icon btn-sync-quota" title="静默刷新 Gemini 网页额度">刷新额度</button>
            <button type="button" class="kimino-btn-icon btn-open-settings" title="打开设置面板">设置</button>
            <button type="button" class="kimino-btn-icon btn-toggle-bubble" aria-label="收起气泡" title="收起气泡">✕</button>
          </div>
        </div>

        <div class="kimino-dialogue" title="点击换一句喵～">
        </div>
        <div class="kimino-dialogue-hint">点击文字换一句喵～</div>

        <div class="kimino-quota-panel">
          <div class="kg-quota-legacy">
          <div class="quota-block">
            <div class="quota-title-row">
              <span class="quota-name">5 小时额度</span>
              <span class="quota-pct cur-quota-pct">--%</span>
            </div>
            <div class="quota-track">
              <div class="quota-bar cur-quota-bar" style="width: 0%;"></div>
            </div>
            <div class="quota-sub">
              <span class="cur-quota-reset">重置时间: --</span>
              <span class="quota-source-tag">官方限额</span>
            </div>
          </div>

          <div class="quota-block">
            <div class="quota-title-row">
              <span class="quota-name">每周限额</span>
              <span class="quota-pct week-quota-pct">--%</span>
            </div>
            <div class="quota-track">
              <div class="quota-bar week-quota-bar" style="width: 0%;"></div>
            </div>
            <div class="quota-sub">
              <span class="week-quota-reset">重置时间: --</span>
            </div>
          </div>

          <div class="agy-companion-row" style="display: none;">
            <span class="agy-companion-label">🪐 AGY 客户端</span>
            <span class="agy-companion-val">--</span>
          </div>
          </div>
          <div class="kg-usage-mount"></div>

          <div class="session-meta-row">
            <span class="meta-turns">当前会话: 第 0 轮</span>
            <span class="meta-tokens">预估: 0 tokens</span>
          </div>

          <div class="kimino-rate-alert" style="display: none;">
            <div class="alert-row">
              <span class="alert-label">🚨 额度见底！倒计时:</span>
              <span class="kimino-alert-clock">--:--:--</span>
            </div>
            <div class="alert-week-row">
              <span class="alert-week-label">📅 每周限额重置:</span>
              <span class="kimino-alert-week">--</span>
            </div>
          </div>
        </div>
      </div>

      <div class="kimino-sleep-clip"><div class="kimino-sleep-shell"><div class="kimino-character-box" role="button" tabindex="0" aria-label="猫娘，点击互动">
        <div class="kimino-press-layer">
          <div class="kimino-ear-glow glow-idle"></div>
          <img class="kimino-sprite" src="${getFrameUrl('idle')}" alt="Kimino Cat Pet" draggable="false" style="width: ${widgetScale}px;">
        </div>
        <span class="kimino-touch-spark" aria-hidden="true">✦</span>
      </div></div></div>

      <div class="kimino-settings" style="display: none;" role="dialog" aria-label="Catstella设置">
        <div class="kg-set-header">
          <div class="kg-set-brand">
            <span class="kg-set-title">🐾 Catstella · 设置</span>
            <span class="kg-bridge-pill">⚪ 独立模式</span>
          </div>
          <button type="button" class="kg-btn-close" title="关闭设置 (Esc)" aria-label="关闭设置">✕</button>
        </div>

        <div class="kg-tabs" role="tablist" aria-label="设置分类">
          <button type="button" class="kg-tab-btn active" data-tab="general" id="kg-tab-general" role="tab" aria-selected="true" aria-controls="kg-pane-general">常用设置</button>
          <button type="button" class="kg-tab-btn" data-tab="character" id="kg-tab-character" role="tab" aria-selected="false" aria-controls="kg-pane-character" tabindex="-1">🐱 形象</button>
          <button type="button" class="kg-tab-btn" data-tab="wallpaper" id="kg-tab-wallpaper" role="tab" aria-selected="false" aria-controls="kg-pane-wallpaper" tabindex="-1">🖼️ 壁纸</button>
        </div>

        <div class="kg-tab-body">
          <!-- Tab 1: 联动与常用 -->
          <div class="kg-tab-pane active" data-pane="general" id="kg-pane-general" role="tabpanel" aria-labelledby="kg-tab-general">
            <button type="button" class="kg-btn-wide kg-open-online">✦ 在线内容商店</button>
            <div class="kg-card">
              <div class="kg-card-head">
                <span>🪐 Antigravity 双端联动</span>
                <span class="kg-sync-port-hint" style="font-weight:500;font-size:10.5px;color:#a78bfa;">本地桥接</span>
              </div>
              <div class="kg-row">
                <div class="kg-row-label">
                  <span>同步反重力用量</span>
                  <small>关闭后，气泡只显示网页额度</small>
                </div>
                <label class="kg-switch"><input type="checkbox" class="kg-cfg" data-key="syncAgyUsage" aria-label="同步反重力用量"><span class="kg-switch-track"></span></label>
              </div>
              <div class="kg-slider-block" style="margin-top:2px;">
                <div class="kg-slider-head">
                  <span style="font-size:11.5px;color:#ddd6fe;">双端桌宠显示策略</span>
                </div>
                <div class="kg-seg-group">
                  <button type="button" class="kg-seg-btn" data-mode="both" title="桌面与网页挂件同时显示">双端同显</button>
                  <button type="button" class="kg-seg-btn" data-mode="prefer-desktop" title="连接桌面端时隐藏网页桌宠，仅保留毛玻璃皮肤">仅桌面端</button>
                </div>
              </div>
            </div>

            <div class="kg-card">
              <div class="kg-card-head"><span>✨ 基础体验</span></div>
              <div class="kg-row">
                <div class="kg-row-label"><span>桌宠挂件显示</span></div>
                <label class="kg-switch"><input type="checkbox" class="kg-cfg" data-key="enabled"><span class="kg-switch-track"></span></label>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-skin-style"><span>界面样式</span></label>
                <select class="kg-skin-style" id="kg-skin-style">
                  <option value="glass">星空毛玻璃</option>
                  <option value="solid">简洁实色</option>
                  <option value="native">Gemini 原生</option>
                </select>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-quota-style"><span>额度显示样式</span></label>
                <select class="kg-skin-style" id="kg-quota-style">
                  <option value="classic">经典进度条</option>
                  <option value="compact">反重力式圆环</option>
                </select>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-quota-display"><span>额度显示方式</span><small>适用于网页额度与同步的反重力额度</small></label>
                <select class="kg-skin-style" id="kg-quota-display" aria-label="额度显示方式">
                  <option value="remaining">剩余额度</option><option value="used">已使用额度</option>
                </select>
              </div>
              <div class="kg-row kg-compact-agy-row" hidden>
                <div class="kg-row-label">
                  <span>显示反重力模型用量</span>
                  <small>仅影响圆环面板，显示时需开启用量同步</small>
                </div>
                <label class="kg-switch"><input type="checkbox" class="kg-cfg" data-key="showAgyQuotaInCompact" aria-label="显示反重力模型用量"><span class="kg-switch-track"></span></label>
              </div>
              <div class="kg-row">
                <div class="kg-row-label"><span>台词与额度气泡</span></div>
                <label class="kg-switch"><input type="checkbox" class="kg-cfg" data-key="bubbleVisible"><span class="kg-switch-track"></span></label>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-sync-chat-style"><span>对话气泡跟随桌面</span><small id="kg-chat-sync-status">使用网页设置</small></label>
                <label class="kg-switch"><input type="checkbox" id="kg-sync-chat-style" aria-label="对话气泡跟随桌面"><span class="kg-switch-track"></span></label>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-chat-tint"><span>对话气泡颜色</span><small>只调整用户消息与 Gemini 回答，文字保持清晰</small></label>
                <input type="color" class="kg-color-input" id="kg-chat-tint" value="#181224" aria-label="对话气泡颜色">
              </div>
              <div class="kg-slider-block">
                <div class="kg-slider-head">
                  <span>对话气泡不透明度</span>
                  <span class="kg-val kg-val-chat">100%</span>
                </div>
                <input type="range" class="kg-range" id="kg-chat-opacity" min="0" max="100" step="1" aria-label="对话气泡不透明度">
              </div>
              <div class="kg-slider-block">
                <div class="kg-slider-head">
                  <span>回答气泡不透明度</span>
                  <span class="kg-val kg-val-reply">跟随用户气泡</span>
                </div>
                <input type="range" class="kg-range" id="kg-reply-opacity" min="0" max="100" step="1" aria-label="回答气泡不透明度">
                <small class="kg-hint" style="opacity:.7">默认跟随上面的用户气泡透明度；单独拖动后仅影响模型回答的底色。点击状态文字可恢复跟随。</small>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-ui-locale"><span>界面语言</span></label>
                <select class="kg-skin-style" id="kg-ui-locale"><option value="auto">自动</option><option value="zh-CN">中文</option><option value="en-US">English</option></select>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-dialogue-locale"><span>台词语言</span></label>
                <select class="kg-skin-style" id="kg-dialogue-locale">
                  <option value="zh-CN">中文</option>
                  <option value="en-US" lang="en">English</option>
                </select>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-honorific-mode"><span>桌宠互动称呼</span><small>跟随桌面需要同步互动偏好</small></label>
                <select class="kg-skin-style" id="kg-honorific-mode">
                  <option value="desktop">跟随桌面</option>
                  <option value="none">人类</option>
                  <option value="custom">自定义</option>
                </select>
              </div>
              <div class="kg-row" id="kg-honorific-custom" hidden>
                <label class="kg-row-label" for="kg-honorific-name"><span>自定义称呼</span></label>
                <input type="text" class="kg-skin-style" id="kg-honorific-name" maxlength="16" autocomplete="off">
              </div>
              <div class="kg-row">
                <div class="kg-row-label"><span>自动碎碎念</span></div>
                <label class="kg-switch"><input type="checkbox" class="kg-cfg" data-key="ambientChatter" aria-label="自动碎碎念"><span class="kg-switch-track"></span></label>
              </div>
              <div class="kg-row">
                <div class="kg-row-label"><span>点击互动音效</span></div>
                <label class="kg-switch"><input type="checkbox" class="kg-cfg" data-key="soundEnabled"><span class="kg-switch-track"></span></label>
              </div>
              <div class="kg-slider-block">
                <div class="kg-slider-head">
                  <span>挂件尺寸</span>
                  <span class="kg-val kg-val-scale">200px</span>
                </div>
                <input type="range" class="kg-range" data-key="widgetScale" min="120" max="320" step="10">
              </div>
              <button type="button" class="kg-btn-wide kg-reset-pos">📍 复位桌宠至右下角</button>
              <button type="button" class="kg-btn-wide kg-preview-nap">💤 预览打盹</button>
            </div>
          </div>

          <!-- Tab 2: 形象 -->
          <div class="kg-tab-pane" data-pane="character" id="kg-pane-character" role="tabpanel" aria-labelledby="kg-tab-character">
            <div class="kg-mode-banner kg-char-sync-banner">
              <div><b class="kg-char-sync-text"></b><small class="kg-char-saved"></small><small class="kg-char-mode"></small></div>
              <div class="kg-mode-actions">
                <button type="button" class="kg-mini-btn kg-toggle-char-sync">独立设置</button>
                <button type="button" class="kg-mini-btn kg-show-local-char" hidden>编辑备用</button>
              </div>
            </div>
            <div class="kg-character-grid"></div>
            <button type="button" class="kg-btn-wide kg-open-online" data-category="character">🌐 浏览在线桌宠</button>
          </div>

          <!-- Tab 3: 壁纸 -->
          <div class="kg-tab-pane" data-pane="wallpaper" id="kg-pane-wallpaper" role="tabpanel" aria-labelledby="kg-tab-wallpaper">
            <div class="kg-card kg-wallpaper-style" hidden>
              <div class="kg-card-head"><span>网页独立壁纸设置</span></div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-wallpaper-cycle">自动轮播</label>
                <label class="kg-switch"><input type="checkbox" id="kg-wallpaper-cycle"><span class="kg-switch-track"></span></label>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-wallpaper-minutes">轮播间隔（分钟）</label>
                <input type="number" id="kg-wallpaper-minutes" class="kg-skin-style" min="1" max="60" step="1">
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-wallpaper-fit">壁纸铺放方式</label>
                <select id="kg-wallpaper-fit" class="kg-skin-style"><option value="cover">填满裁切</option><option value="contain">完整显示</option></select>
              </div>
              <div class="kg-row">
                <label class="kg-row-label" for="kg-wallpaper-transition">壁纸过渡效果</label>
                <select id="kg-wallpaper-transition" class="kg-skin-style"><option value="fade">淡入切换</option><option value="none">直接切换</option></select>
              </div>
              <div class="kg-slider-block">
                <div class="kg-slider-head">
                  <label for="kg-wallpaper-opacity">壁纸不透明度</label>
                  <span class="kg-val kg-val-opacity">88%</span>
                </div>
                <input type="range" id="kg-wallpaper-opacity" class="kg-range" data-key="wallpaperOpacity" min="30" max="100" step="1">
              </div>
              <div class="kg-slider-block">
                <div class="kg-slider-head">
                  <label for="kg-wallpaper-blur">壁纸模糊程度</label>
                  <span class="kg-val kg-val-blur">0px</span>
                </div>
                <input type="range" id="kg-wallpaper-blur" class="kg-range" min="0" max="24" step="1" value="0">
              </div>
            </div>

            <div class="kg-card">
              <div class="kg-row">
                <label for="kg-shared-glass" class="kg-row-label"><span>阅读区共享模糊</span><small>静态壁纸 · 关闭后恢复逐卡片毛玻璃</small></label>
                <label class="kg-switch"><input id="kg-shared-glass" type="checkbox" class="kg-cfg" data-key="webSharedGlass"><span class="kg-switch-track"></span></label>
              </div>
            </div>
            <div class="kg-mode-banner kg-wall-sync-banner">
              <div><b class="kg-wall-sync-text"></b><small class="kg-wall-saved"></small><small class="kg-wall-mode"></small></div>
              <div class="kg-mode-actions">
                <button type="button" class="kg-mini-btn kg-toggle-wall-sync">独立设置</button>
                <button type="button" class="kg-mini-btn kg-show-local-wall" hidden>编辑备用</button>
              </div>
            </div>

            <div class="kg-desktop-wall-controls" style="display:none;">
              <div class="kg-action-row">
                <button type="button" class="kg-btn-wide primary kg-next-desktop-wall">⏭ 切换下一张桌面壁纸</button>
              </div>
            </div>

            <div class="kg-wallpaper-grid"></div>
            <div class="kg-action-row"><button type="button" class="kg-btn-wide kg-open-online" data-category="wallpaper">🌐 浏览在线壁纸</button></div>

            <div class="kg-local-wall-controls">
              <div class="kg-action-row">
                <button type="button" class="kg-btn-wide kg-btn-wallpaper">上传图片</button>
                <button type="button" class="kg-btn-wide kg-local-video">导入本地视频</button>
              </div>
            </div>
          </div>
        </div>

        <p class="kg-settings-feedback" role="status" hidden></p>
        <button type="button" class="kg-btn-wide kg-open-online kg-online-notice" role="status" hidden></button>
        <input type="file" accept="image/*" class="kg-file-input kg-file-wallpaper" style="display:none">
      </div>
    `);

    shadow.appendChild(wrapper);
    i18n?.apply(wrapper, uiLanguage());

    const charBox = wrapper.querySelector('.kimino-character-box');
    const sleepShell = charBox.parentElement;
    const spriteImg = wrapper.querySelector('.kimino-sprite');
    const earGlow = wrapper.querySelector('.kimino-ear-glow');
    const bubble = wrapper.querySelector('.kimino-bubble');
    // 对话气泡颜色与透明度：改动即时反映到桌宠气泡本身，设置面板不另做预览。
    const DEFAULT_CHAT_TINT = '#181224';
    const defaultChatOpacity = window.KiminoDefaultChatOpacity ?? 58;
    const normalizeChatTint = value => /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_CHAT_TINT;
    const previewChatStyle = (tint,opacity,reply) => window.KiminoPreviewChatStyle?.(tint,opacity,reply);
    const dialogueEl = wrapper.querySelector('.kimino-dialogue');
    let currentLine = { template: getDialogue() };
    function paintDialogue(line = currentLine) {
      currentLine = line;
      const desktop = syncInteraction ? bridgeState?.desktop?.honorific : null;
      const preference = honorificMode === 'desktop' ? desktop : { mode: honorificMode, name: honorificName };
      const address = preference?.mode === 'custom' ? readHonorificName(preference.name) : '';
      let formatted = line.template.replace(/\{user(?::([^{}]+))?\}|\{(count|today|step)\}/g, (token, fallback, key) =>
        key ? (line.fields?.[key] ?? token) : (address || fallback || (english ? 'human' : '人类')));
      const resolvedHonorific = address || '';
      if (!resolvedHonorific || /[\u4e00-\u9fff]/.test(resolvedHonorific)) {
        formatted = formatted.replace(/([\u4e00-\u9fff，。！？、：；…]) +([\u4e00-\u9fff])/g, (m, a, b) =>
          (m.includes('人类') || (resolvedHonorific && m.includes(resolvedHonorific))) ? a + b : m);
      }
      dialogueEl.lang = english ? 'en-US' : 'zh-CN';
      dialogueEl.textContent = formatted;
    }
    paintDialogue();
    const btnToggleBubble = wrapper.querySelector('.btn-toggle-bubble');
    const btnSyncQuota = wrapper.querySelector('.btn-sync-quota');
    const btnOpenSettings = wrapper.querySelector('.btn-open-settings');
    const settingsPanel = wrapper.querySelector('.kimino-settings');
    const btnCloseSettings = wrapper.querySelector('.kg-btn-close');

    const curQuotaPct = wrapper.querySelector('.cur-quota-pct');
    const curQuotaBar = wrapper.querySelector('.cur-quota-bar');
    const curQuotaReset = wrapper.querySelector('.cur-quota-reset');
    const weekQuotaPct = wrapper.querySelector('.week-quota-pct');
    const weekQuotaBar = wrapper.querySelector('.week-quota-bar');
    const weekQuotaReset = wrapper.querySelector('.week-quota-reset');
    const agyCompRow = wrapper.querySelector('.agy-companion-row');
    const agyCompVal = wrapper.querySelector('.agy-companion-val');
    const metaTurns = wrapper.querySelector('.meta-turns');
    const metaTokens = wrapper.querySelector('.meta-tokens');
    const rateAlert = wrapper.querySelector('.kimino-rate-alert');
    const alertClock = wrapper.querySelector('.kimino-alert-clock');
    const legacyQuota = wrapper.querySelector('.kg-quota-legacy');
    const usageMount = wrapper.querySelector('.kg-usage-mount');
    let usageViewer, usageSignature = '';
    function liveAgyQuota() {
      if (!syncAgyUsage || !bridgeState?.online) return null;
      const q = bridgeState.desktop?.agyQuota;
      if (!q || (!q.stale && q.online !== false)) return q;
      return q.manual ? { ...q, claudeGpt: null } : null;
    }

    function renderUsage() {
      const compact = quotaView === 'compact' && typeof window.KiminoUsageViewer === 'function';
      legacyQuota.hidden = compact;
      if (!compact) { usageViewer?.unmount(); return; }
      if (!usageViewer) {
        usageViewer = new window.KiminoUsageViewer({ compact: true, embedded: true });
      }
      usageViewer.mount(usageMount);
      const data = latestTrackerSnapshot;
      const quota = data?.realQuota;
      const usedToLeft = value => Number.isFinite(value) ? 100 - value : null;
      const groups = [{
        name: 'Gemini 网页',
        rows: [
          { label: quota?.displaySource === 'estimate' ? '5 小时 · 会话估算' : '5 小时额度',
            remaining: usedToLeft(data?.fatiguePercent), unknownLabel: '待同步',
            resetAt: quota?.fiveResetEpoch, resetLabel: quota?.currentResetTime ? '重置时间 ' + quota.currentResetTime : '',
            state: quota?.fivePending ? 'pending' : '' },
          { label: '每周额度', remaining: usedToLeft(quota?.weeklyUsagePercent), unknownLabel: '待同步',
            resetAt: quota?.weeklyResetEpoch, resetLabel: quota?.weeklyResetTime ? '重置时间 ' + quota.weeklyResetTime : '',
            state: quota?.weeklyPending ? 'pending' : '' }
        ]
      }];
      const desktop = showAgyQuotaInCompact ? liveAgyQuota() : null;
      if (desktop) {
        const row = (label, remaining, reset) => {
          const resetAt = typeof reset === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(reset) ? Date.parse(reset) : undefined;
          return { label, remaining, resetAt, resetLabel: Number.isFinite(resetAt) || !reset ? '' : reset };
        };
        const legacyArgon = /argon/i.test(desktop.modelName || '') && Number.isFinite(desktop.argonWeekly);
        const weekly = desktop.geminiWeekly ?? (legacyArgon ? null : desktop.weekly);
        if ([desktop.fiveHour, weekly, desktop.argonWeekly].some(Number.isFinite)) {
          const rows = [row('5 小时', desktop.fiveHour, desktop.fiveHourReset),
            row('每周', weekly, desktop.geminiWeeklyReset ?? (legacyArgon ? '' : desktop.weeklyReset))];
          if (Number.isFinite(desktop.argonWeekly)) rows.push(row('Argon · 每周', desktop.argonWeekly, desktop.argonWeeklyReset));
          groups.push({ name: '反重力 · Gemini', rows });
        }
        const other = desktop.claudeGpt;
        if ([other?.fiveHour, other?.weekly].some(Number.isFinite)) {
          groups.push({ name: '反重力 · Claude / GPT', rows: [
            row('5 小时', other.fiveHour, other.fiveHourReset), row('每周', other.weekly, other.weeklyReset)
          ] });
        }
      }
      for (const group of groups) for (const row of group.rows) row.display = quotaDisplay;
      const signature = JSON.stringify(groups);
      if (signature !== usageSignature) { usageSignature = signature; usageViewer.data = { groups }; }
    }

    const kgValScale = wrapper.querySelector('.kg-val-scale');
    const kgValOpacity = wrapper.querySelector('.kg-val-opacity');

    let settingsOpen = false;
    let pointer = null;
    let trackerStatus = window.__KIMINO_TRACKER__?.sessionData?.status ?? 'idle';
    let lastActivity, lastQuotaReset, statusTimer, statusLine, statusSource, lastAgyTalkKey;
    let dialogueCategory = 'idle';
    let petVisual = {};
    const PetBehavior = window.CatstellaPetBehavior;
    sleepShell.style.setProperty('--agy-wake-duration', `${PetBehavior.wakeTime}ms`);
    const pet = new PetBehavior(visual => {
      if (visual.rest === 'waking' && wrapper.dataset.rest !== 'waking') {
        const offset = new DOMMatrixReadOnly(getComputedStyle(sleepShell).transform).m42;
        sleepShell.style.setProperty('--agy-nuzzle-start', `${offset}px`);
      }
      petVisual = visual;
      wrapper.dataset.rest = visual.rest;
      wrapper.dataset.nuzzling = String(visual.expression === 'proud');
      paintFrame();
    });

    function isHiddenByDesktopPriority() {
      return Boolean(bridgeState?.online && petDisplayMode === 'prefer-desktop');
    }

    function syncPet() {
      const visible = widgetEnabled && (!isHiddenByDesktopPriority() || settingsOpen) && !document.hidden;
      const resting = visible && trackerStatus !== 'thinking';
      const desktop = bridgeState?.online && bridgeState.sync?.syncInteraction !== false ? bridgeState.desktop : null;
      pet.sync({
        visible,
        idle: resting && !pointer,
        rest: resting && (!pointer || pet.rest === 'sleeping') && !bubbleVisible && !settingsOpen,
        expressions: desktop?.easterEggs !== false
      });
    }

    function updateVisibilityAndBridgeUI() {
      const hiddenByUser = !widgetEnabled;
      const hiddenByPriority = isHiddenByDesktopPriority() && !settingsOpen;
      host.style.setProperty('display', (hiddenByUser || hiddenByPriority) ? 'none' : 'contents', 'important');

      // 设置面板开启时收起气泡防重叠；关闭设置后按 bubbleVisible 恢复
      if (settingsOpen) {
        bubble.style.display = 'none';
      } else {
        bubble.style.display = bubbleVisible ? 'block' : 'none';
      }
      syncPet();

      // 更新气泡内 AGY 额度行
      if (agyCompRow && agyCompVal) {
        const aq = liveAgyQuota();
        if (aq && (typeof aq.fiveHour === 'number' || typeof aq.weekly === 'number')) {
          const f5 = typeof aq.fiveHour === 'number' ? `5h ${quotaLabel()} ${quotaValue(aq.fiveHour)}%` : '5h —';
          const fw = typeof aq.weekly === 'number' ? `1w ${quotaLabel()} ${quotaValue(aq.weekly)}%` : '1w —';
          agyCompVal.textContent = `${f5} · ${fw}`;
          agyCompRow.style.display = 'flex';
        } else {
          agyCompRow.style.display = 'none';
        }
      }
      renderUsage();
      // The bubble ResizeObserver positions it before paint on reveal or resize.
    }

    function adjustBubblePlacement() {
      if (!bubbleVisible || settingsOpen || !widgetEnabled || isHiddenByDesktopPriority()) return;
      const rect = wrapper.getBoundingClientRect();
      const fit = quotaView === 'compact' && bubble.offsetHeight > 0
        ? Math.max(0, Math.min(1, (innerHeight - 16) / bubble.offsetHeight)) : 1;
      bubble.toggleAttribute('data-fit', fit < 1);
      if (fit < 1) bubble.style.setProperty('--kg-bubble-fit', String(fit));
      const width = bubble.offsetWidth * fit, height = bubble.offsetHeight * fit;
      const below = rect.top < height + 22 && innerHeight - rect.bottom > rect.top;
      const x = Math.max(8, Math.min(rect.right - width, innerWidth - width - 8));
      const preferred = below ? rect.bottom + 14 : rect.top - height - 14;
      const y = Math.max(8, Math.min(preferred, innerHeight - height - 8));
      bubble.classList.toggle('below-pet', below);
      Object.assign(bubble.style, { left: (x - rect.left) + 'px', top: (y - rect.top) + 'px', right:'auto', bottom:'auto' });
    }

    function adjustSettingsPlacement() {
      if (!settingsOpen) return;
      const rect = wrapper.getBoundingClientRect();
      const margin = 8;
      const gap = 10;
      const width = settingsPanel.offsetWidth;
      const above = rect.top - gap - margin;
      const below = innerHeight - rect.bottom - gap - margin;
      const height = Math.max(0, Math.min(inStore() ? 656 : 512, innerHeight - margin * 2));
      const useAbove = above >= height;
      const useBelow = !useAbove && below >= height;
      const top = useAbove ? rect.top - gap - height : useBelow ? rect.bottom + gap
        : Math.max(margin, Math.min(rect.top - gap, innerHeight - margin - height));
      Object.assign(settingsPanel.style, {
        left: `${Math.max(margin, Math.min(rect.right - width, innerWidth - width - margin))}px`,
        top: `${top}px`,
        bottom: 'auto',
        height: `${height}px`,
        transformOrigin: useAbove ? 'bottom right' : 'top right'
      });
    }
    window.addEventListener('resize', adjustSettingsPlacement);
    window.addEventListener('resize', adjustBubblePlacement);
    const bubbleSizeObserver = new ResizeObserver(adjustBubblePlacement);
    bubbleSizeObserver.observe(bubble);
    bubbleSizeObserver.observe(wrapper);

    let settingsMotion;
    const playSettingsMotion = opening => {
      const active = { opacity: 1, transform: 'none' };
      const resting = { opacity: 0, transform: 'translateY(5px) scale(.985)' };
      const previous = settingsMotion && settingsMotion.playState !== 'finished' ? getComputedStyle(settingsPanel) : null;
      const start = previous ? { opacity: previous.opacity, transform: previous.transform } : opening ? resting : active;
      settingsMotion?.cancel();
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        if (!opening) settingsPanel.style.display = 'none';
        return;
      }
      settingsMotion = settingsPanel.animate([start, opening ? active : resting], {
        duration: opening ? 190 : 140, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'both'
      });
      const animation = settingsMotion;
      animation.finished.then(() => {
        if (settingsMotion !== animation) return;
        if (!settingsOpen) settingsPanel.style.display = 'none';
        animation.cancel();
        settingsMotion = null;
      }, () => {});
    };
    function closeSettings() {
      if (!settingsOpen) return;
      if (inStore()) returnToSettings(false);
      settingsOpen = false;
      settingsPanel.inert = true;
      playSettingsMotion(false);
      updateVisibilityAndBridgeUI();
    }

    function openSettings() {
      settingsOpen = true;
      settingsPanel.style.display = 'flex';
      settingsPanel.inert = false;
      updateVisibilityAndBridgeUI();
      adjustSettingsPlacement();
      playSettingsMotion(true);
      syncSettingsUI();
      void checkOnlineNotice();
    }

    let onlineNoticePending = false, onlineUpdates = [], storePanel, storeHub, storeOpening, storeOpener;
    let storeRequest = 0, settingsScroll = 0;
    const inStore = () => settingsPanel.hasAttribute('data-store');
    function returnToSettings(restoreFocus = true) {
      storeRequest++;
      settingsPanel.removeAttribute('data-store');
      storePanel.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
      adjustSettingsPlacement();
      settingsPanel.querySelector('.kg-tab-body').scrollTop = settingsScroll;
      if (restoreFocus) {
        const target = storeOpener?.getClientRects().length ? storeOpener : settingsPanel.querySelector('.kg-tab-btn.active');
        target?.focus({preventScroll:true});
      }
      storeOpener = null;
    }
    function storeBack() {
      const nested = storePanel.querySelector('.hub-immersive[open]') || storePanel.querySelector('.hub-dialog[open]');
      if (nested) nested.close();
      else returnToSettings();
    }
    async function checkOnlineNotice() {
      if (onlineNoticePending) return;
      onlineNoticePending = true;
      const result = await api.sendMessage({ type: 'KG_ONLINE_AVAILABILITY' });
      onlineNoticePending = false;
      if (!settingsOpen) return;
      const notice = settingsPanel.querySelector('.kg-online-notice');
      onlineUpdates = result?.ok && Array.isArray(result.updates) ? result.updates : [];
      const kinds = new Set(onlineUpdates.map(item => item.kind));
      const labels = [['theme','主题'],['wallpaper','壁纸'],['character','桌宠']].filter(([kind]) => kinds.has(kind)).map(([, label]) => label);
      notice.hidden = !labels.length && result?.reason !== 'connection';
      if (labels.length) notice.textContent = '内容商店有' + labels.join('、') + '更新 · 查看更新';
      else if (result?.reason === 'connection') notice.textContent = '无法连接 GitHub，请检查网络或代理后重试。';
    }

    async function openOnlineStore(category = 'all', mode = 'all', opener) {
      if (typeof window.mountCatstellaStore !== 'function') return false;
      if (!settingsOpen) openSettings();
      if (!storePanel) {
        storePanel = document.createElement('section');
        storePanel.className = 'kg-store hub-web';
        storePanel.setAttribute('aria-labelledby','kg-store-title');
        setHTML(storePanel,`
          <header class="kg-store-head">
            <button type="button" class="kg-store-back">‹ 返回</button>
            <h2 id="kg-store-title">在线内容商店</h2>
            <button type="button" class="kg-store-close" aria-label="关闭浮窗">✕</button>
          </header>
          <div class="kg-store-scroll"><div class="kg-store-content" data-embedded>正在加载商店…</div>
            <details class="kg-store-maintenance" hidden>
              <summary>更新与配色管理</summary>
              <label><input type="checkbox" id="auto-update"> 自动检查更新</label>
              <div id="online-panel"></div>
              <p><button type="button" id="restore-palette">恢复默认星轨紫配色</button></p>
            </details>
          </div>`);
        storePanel.querySelector('.kg-store-back').onclick = storeBack;
        storePanel.querySelector('.kg-store-close').onclick = () => {
          closeSettings();
          if (bubbleVisible) btnOpenSettings.focus({preventScroll:true});
        };
        settingsPanel.append(storePanel);
      }
      if (inStore()) return true;
      const request = ++storeRequest;
      settingsScroll = settingsPanel.querySelector('.kg-tab-body').scrollTop;
      storeOpener = opener;
      settingsPanel.setAttribute('data-store','');
      adjustSettingsPlacement();
      storePanel.querySelector('.kg-store-back').focus({preventScroll:true});
      storeOpening ||= (async () => {
        const scrollHost = storePanel.querySelector('.kg-store-scroll');
        const root = storePanel.querySelector('.kg-store-content');
        const maintenance = storePanel.querySelector('.kg-store-maintenance');
        try {
          const response = await fetch(api.getURL('online/content-hub.css'));
          if (!response.ok) throw Error('store stylesheet unavailable');
          const style = document.createElement('style');
          style.textContent = await response.text();
          storePanel.querySelector('style')?.remove();
          storePanel.prepend(style);
          storeHub = await window.mountCatstellaStore(root,{maintenance,scrollHost});
          void storeHub.load();
          maintenance.hidden = false;
          return true;
        } catch {
          root.textContent = '暂时无法加载商店，请关闭后重试。';
          return false;
        }
      })();
      if (!await storeOpening) { storeOpening = null; return false; }
      if (request !== storeRequest || !inStore()) return false;
      storeHub.filter(['wallpaper','character','theme'].includes(category) ? category : 'all',mode);
      storePanel.querySelector('.kg-store-scroll').scrollTop = 0;
      return true;
    }

    function paintFrame() {
      const { blink, expression } = petVisual;
      const frame = blink ? 'blink' : expression === 'angry' ? 'sad' : expression || baseFrame;
      const src = getFrameUrl(frame);
      if (spriteImg.getAttribute('src') !== src) spriteImg.src = src;
    }

    spriteImg.addEventListener('error', () => {
      const fallback = getFrameUrl('idle');
      if (spriteImg.src !== fallback) spriteImg.src = fallback;
    });

    let ambientTimer, ambientLine, previousLine, ambientScope;
    const quietAmbient = () => {
      clearTimeout(ambientTimer);
      if (ambientLine && currentLine === ambientLine) paintDialogue(previousLine);
      ambientLine = null;
    };
    const Chatter = window.CatstellaChatter;
    const pickPat = Chatter?.createPatPicker();
    const chatter = Chatter && new Chatter({
      allowed: () => widgetEnabled && bubbleVisible && !settingsOpen && !pointer &&
        !isHiddenByDesktopPriority() && !document.hidden && document.hasFocus() &&
        trackerStatus === 'idle' && dialogueCategory === 'idle' && !statusLine &&
        !(bridgeState?.online && ['model-running','model-waiting'].includes(bridgeState.desktop?.modelActivity?.kind)),
      pick: () => {
        const offer = pickPat(config);
        if (offer) return { text: getDialogue(offer.category), fields: offer.fields };
        if (english) {
          const pool = english.lines.ambient?.[ambientPeriod(new Date().getHours())];
          if (!pool?.length) return getDialogue('idle');
          const choices = pool.filter(text => text !== chatter.lastLine);
          return choices[Math.floor(Math.random() * choices.length)] || pool[0];
        }
        // The shared idle scheduler chooses a regular line when this returns undefined.
      },
      speak: line => {
        previousLine = currentLine;
        ambientLine = typeof line === 'string' ? {template:line} : {template:line.text,fields:line.fields};
        paintDialogue(ambientLine);
        ambientTimer = setTimeout(quietAmbient, 4500);
      }
    });
    const resetChatter = () => { quietAmbient(); chatter?.reset(); };
    const configureChatter = enabled => {
      if (!chatter || chatter.enabled === enabled) return;
      chatter.configure(enabled);
      ambientScope?.abort();
      ambientScope = null;
      if (!enabled) { quietAmbient(); return; }
      ambientScope = new AbortController();
      const { signal } = ambientScope;
      document.addEventListener('pointerdown', resetChatter, {capture:true, passive:true, signal});
      document.addEventListener('keydown', resetChatter, {capture:true, passive:true, signal});
      document.addEventListener('visibilitychange', resetChatter, {signal});
      window.addEventListener('blur', resetChatter, {signal});
      window.addEventListener('focus', resetChatter, {signal});
    };
    configureChatter(config.ambientChatter === true);

    function nextDialogue() {
      clearTimeout(statusTimer);
      statusLine = statusSource = null;
      const line = getDialogue(dialogueCategory);
      paintDialogue({ template: line });
      if (english ? english.expressionTags.shy.includes(line) : shyLines.has(line)) pet.show('shy', 'dialogue');
    }

    function showStatusLine(category, duration = 0, fields, source = 'web') {
      quietAmbient();
      clearTimeout(statusTimer);
      if (statusSource === 'agy' && source !== 'agy') lastAgyTalkKey = null;
      statusSource = source;
      statusLine = { category, template: getDialogue(category), fields };
      paintDialogue(statusLine);
      if (duration) statusTimer = setTimeout(() => {
        clearStatusLine();
        if (trackerStatus === 'thinking' && lastActivity?.kind === 'generating' && widgetEnabled &&
            bubbleVisible && !settingsOpen && !document.hidden && !isHiddenByDesktopPriority()) {
          showStatusLine('webGenerating');
        } else syncAgyTalk();
      }, duration);
    }

    function clearStatusLine() {
      clearTimeout(statusTimer);
      if (statusLine && currentLine === statusLine) paintDialogue({ template: getDialogue(dialogueCategory) });
      statusLine = statusSource = null;
    }

    const claimedAgyEventIds = new Set();
    const inFlightAgyClaims = new Set();
    let isNoticeReceiver = false;
    let routeGeneration = 0;
    let lastRoutePath = window.location.pathname;
    const syncRouteGeneration = () => {
      if (window.location.pathname !== lastRoutePath) {
        lastRoutePath = window.location.pathname;
        routeGeneration++;
        if (statusSource === 'web') clearStatusLine();
      }
      return routeGeneration;
    };
    const markAgyEventClaimed = (id) => {
      if (!id) return;
      claimedAgyEventIds.add(id);
      if (claimedAgyEventIds.size > 128) {
        const oldest = claimedAgyEventIds.values().next().value;
        claimedAgyEventIds.delete(oldest);
      }
    };
    const isAgyEventClaimed = (id) => {
      if (!id) return true;
      if (claimedAgyEventIds.has(id)) return true;
      const bridgeClaimed = bridgeState?.desktop?.claimedNoticeIds;
      if (Array.isArray(bridgeClaimed) && bridgeClaimed.includes(id)) {
        markAgyEventClaimed(id);
        return true;
      }
      return false;
    };

    function syncAgyTalk() {
      const gen = syncRouteGeneration();
      if (!bridgeState?.online) {
        if (statusSource === 'agy') clearStatusLine();
        return;
      }
      const noticeOwner = bridgeState?.desktop?.agyNoticeOwner;
      const activity = bridgeState.desktop?.modelActivity;
      const { kind, stepIndex, expiresAt, waitingUser, eventId } = activity || {};
      // Cover both standalone model-waiting and running+waitingUser interruptions.
      const ongoing = kind === 'model-waiting' || (kind === 'model-running' && waitingUser === true);
      const terminal = kind === 'model-error' && Number.isFinite(expiresAt) && expiresAt > Date.now();
      if (!Number.isSafeInteger(stepIndex) || (!ongoing && !terminal)) {
        if (statusSource === 'agy') clearStatusLine();
        return;
      }
      const displayKind = ongoing ? 'model-waiting' : 'model-error';
      const prefix = ongoing ? 'wait' : 'err';
      // Canonical eventId shared identically with Desktop (`wait:<id>` / `err:<id>`).
      const canonicalId = eventId ? `${prefix}:${eventId}` : `${prefix}:${stepIndex}`;

      if (noticeOwner === 'desktop' || noticeOwner === 'none') {
        // Desktop owns alerts or Bridge globally muted (`none` is consumed centrally by Bridge).
        if (statusSource === 'agy') clearStatusLine();
        return;
      }
      if (isAgyEventClaimed(canonicalId) || inFlightAgyClaims.has(canonicalId)) return;

      // Hidden or non-elected background tabs never claim/consume notices so they cannot steal foreground alerts.
      if (document.hidden || !isNoticeReceiver) return;

      const locallyMuted = !bubbleVisible || !widgetEnabled;
      if (locallyMuted) {
        inFlightAgyClaims.add(canonicalId);
        Promise.resolve(api.sendMessage({ type: 'KG_CLAIM_NOTICE', eventId: canonicalId, muted: true }))
          .then(res => { if (res?.consumed || res?.alreadyClaimed) markAgyEventClaimed(canonicalId); })
          .catch(() => {})
          .finally(() => { inFlightAgyClaims.delete(canonicalId); });
        return;
      }
      if (trackerStatus !== 'idle' || settingsOpen || isHiddenByDesktopPriority() || (statusLine && statusSource !== 'agy')) {
        return;
      }

      // Atomically claim the eventId from Desktop Bridge BEFORE displaying; fail closed on null/offline errors.
      inFlightAgyClaims.add(canonicalId);
      Promise.resolve(api.sendMessage({ type: 'KG_CLAIM_NOTICE', eventId: canonicalId, muted: false }))
        .then(res => {
          if (res?.alreadyClaimed || res?.consumed) markAgyEventClaimed(canonicalId);
          if (res?.granted !== true) return;
          markAgyEventClaimed(canonicalId);
          if (gen !== routeGeneration || !bridgeState?.online || document.hidden || !isNoticeReceiver || !bubbleVisible || !widgetEnabled) return;
          if (bridgeState?.desktop?.agyNoticeOwner === 'desktop' || bridgeState?.desktop?.agyNoticeOwner === 'none') return;
          lastAgyTalkKey = canonicalId;
          showStatusLine(displayKind, ongoing ? 0 : Math.max(1, expiresAt - Date.now()), { step: stepIndex }, 'agy');
        })
        .catch(() => {})
        .finally(() => { inFlightAgyClaims.delete(canonicalId); });
    }

    let sparkFeedback, sparkReduced, lastTalkClick = -Infinity;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pressLayer = wrapper.querySelector('.kimino-press-layer');
    const touchSpark = wrapper.querySelector('.kimino-touch-spark');
    const replay = animation => { animation.currentTime = 0; animation.play(); };
    // One compositor animation for the whole gesture. Samples describe
    // compression (0 = neutral, 1 = desktop press, negative = rebound).
    // A new input splices into the displayed pose without a style/layout read.
    let motion, samples, holdTimer;
    function compression() {
      const progress = motion?.effect.getComputedTiming().progress;
      if (progress == null) return 0;
      const index = progress * (samples.length - 1);
      const i = Math.min(Math.floor(index), samples.length - 2);
      return samples[i] + (samples[i + 1] - samples[i]) * (index - i);
    }
    function animateContact(values, duration, holding) {
      if (reducedMotion.matches) return motion?.cancel();
      samples = values;
      const frames = values.map(v => ({ transform: `scale(${1 + .08 * v}, ${1 - .14 * v})` }));
      const timing = { duration, fill: holding ? 'forwards' : 'none' };
      if (!motion) {
        motion = pressLayer.animate(frames, timing);
        motion.id = 'catstella-head-press';
      } else {
        motion.effect.setKeyframes(frames);
        motion.effect.updateTiming(timing);
        replay(motion);
      }
      if (document.timeline.currentTime != null) motion.startTime = document.timeline.currentTime;
    }
    function pressHead() {
      const latency = interactionAudio.playContact('press');
      const from = compression();
      // Bottom-anchored 1.08 x .86, with the desktop curve's soft overshoot.
      animateContact([0, .53, .86, 1.02, 1.075, 1.06, 1.025, 1, 1]
        .map(v => from + (1 - from) * v), 150 + latency, true);
      charBox.setAttribute('data-head-pressed', '');
      holdTimer = setTimeout(cancelHead, PetBehavior.tapLimit);
    }
    function cancelHead() {
      clearTimeout(holdTimer);
      if (!charBox.hasAttribute('data-head-pressed')) return;
      charBox.removeAttribute('data-head-pressed');
      const from = compression();
      animateContact([from, from * .48, from * .14, 0], 90, false);
    }
    function releaseHead() {
      clearTimeout(holdTimer);
      charBox.removeAttribute('data-head-pressed');
      const latency = interactionAudio.playContact('release');
      const from = compression();
      // Down and up can land before a single paint. Finish the impulse only
      // for those short taps. The lift peaks with the WAV at ~102 ms + latency.
      const impulse = Math.min(1, Math.max(0, (.85 - from) / .4));
      const lift = [from, from * .68 + (.56 - .36 * from) * impulse,
        from * .22 * (1 - impulse) + .8 * impulse, -.08 + .5 * impulse, -.3 + .16 * impulse];
      animateContact([...lift, -.39, -.31, -.1, .07, .095, .03, 0], (102 + latency) * 11 / 5, false);
      if (motion) motion.id = 'catstella-head-tap';
    }
    reducedMotion.addEventListener('change', () => motion?.cancel());

    function showHeadFeedback(x, y) {
      const reduce = reducedMotion.matches;
      const left = Math.max(8, Math.min(92, Math.round(x * 100))) + '%';
      const top = Math.max(8, Math.min(82, Math.round(y * 100))) + '%';
      if (touchSpark.style.left !== left) touchSpark.style.left = left;
      if (touchSpark.style.top !== top) touchSpark.style.top = top;
      if (!sparkFeedback || sparkReduced !== reduce) {
        sparkFeedback?.cancel();
        sparkReduced = reduce;
        sparkFeedback = touchSpark.animate(reduce
          ? [{ opacity:.9 }, { opacity:0 }]
          : [{ opacity:1, scale:'.62', translate:'0 0' }, { opacity:1, scale:'1.05', translate:'0 -5px', offset:.28 },
            { opacity:0, scale:'1.3', translate:'0 -16px' }],
          { duration:reduce ? 160 : 180, easing:'ease-out' });
        sparkFeedback.id = 'catstella-head-spark';
      } else replay(sparkFeedback);
    }
    async function recordHeadPat() {
      // Only committed storage changes feed idle dialogue, including taps in other tabs.
      try { await api.sendMessage({ type: 'KG_HEAD_PAT' }); } catch {}
    }
    function activate(head) {
      if (settingsOpen) closeSettings();
      else if (!bubbleVisible) {
        bubbleVisible = true;
        updateVisibilityAndBridgeUI();
        api.storageSet({ bubbleVisible });
      } else if (!head || !statusLine && performance.now() - lastTalkClick >= 180) {
        if (head) lastTalkClick = performance.now();
        nextDialogue();
      }
      if (head) pet.tap();
    }

    // A stationary tap never needs to measure the wrapper or the page.
    // Capture the original position only when the gesture turns into a drag.
    function beginDrag() {
      if (pointer.origin) return;
      cancelHead();
      pointer.origin = wrapper.getBoundingClientRect();
    }
    const pointerDistance = event => Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y);
    function faceViewport(center, margin = 12) {
      if (center < innerWidth / 2 - margin) wrapper.dataset.facing = 'left';
      else if (center > innerWidth / 2 + margin) wrapper.dataset.facing = 'right';
    }
    const placeWidget = ({ x, y }, snap = false) => {
      const maxX = Math.max(0, innerWidth - wrapper.offsetWidth);
      const maxY = Math.max(0, innerHeight - wrapper.offsetHeight);
      const clamp = (n, max) => n <= 0 || (snap && n < 18) ? 0 : n >= max || (snap && max - n < 18) ? max : Math.round(n);
      const position = { x: clamp(x, maxX), y: clamp(y, maxY) };
      Object.assign(wrapper.style, { left: position.x + 'px', top: position.y + 'px', right: 'auto', bottom: 'auto' });
      faceViewport(position.x + wrapper.offsetWidth / 2);
      adjustSettingsPlacement();
      adjustBubblePlacement();
      return position;
    };
    charBox.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || pointer) return;
      // The artwork and spark are pointer-transparent, so offsets are relative
      // to the unscaled hit target even while the pet breathes or rebounds.
      const x = event.offsetX / charBox.clientWidth;
      const y = event.offsetY / charBox.clientHeight;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, distance: 0, origin: null, facing: wrapper.dataset.facing,
        startedAt: performance.now(),
        sleeping: pet.rest === 'sleeping', head: x >= .04 && x <= .96 && y >= 0 && y <= .84, headX:x, headY:y };
      charBox.setPointerCapture(event.pointerId);
      pointer.pressingHead = pointer.head && pet.rest === 'awake';
      if (pointer.pressingHead) pressHead();
      else if (!pointer.sleeping) playSound('press');
      pet.activity();
      syncPet();
    });
    charBox.addEventListener('pointermove', event => {
      if (pointer?.id === event.pointerId) {
        pointer.distance = Math.max(pointer.distance, pointerDistance(event));
        if (pointer.distance > PetBehavior.tapSlop) {
          beginDrag();
          placeWidget({
            x: pointer.origin.left + event.clientX - pointer.x, y: pointer.origin.top + event.clientY - pointer.y
          });
        }
      }
    });
    charBox.addEventListener('pointerenter', () => pet.activity());
    function release(cancel, event) {
      if (!pointer || (event && event.pointerId !== pointer.id)) return;
      const { sleeping, head, headX, headY, startedAt, pressingHead } = pointer;
      const distance = event ? Math.max(pointer.distance, pointerDistance(event)) : pointer.distance;
      const isTap = !cancel && PetBehavior.isTap(performance.now() - startedAt, distance);
      if (pointer.distance > PetBehavior.tapSlop || (!cancel && distance > PetBehavior.tapSlop)) {
        beginDrag();
        if (cancel) {
          placeWidget({ x: pointer.origin.left, y: pointer.origin.top });
          wrapper.dataset.facing = pointer.facing || 'right';
        }
        else {
          const widgetPos = placeWidget({
            x: pointer.origin.left + event.clientX - pointer.x, y: pointer.origin.top + event.clientY - pointer.y
          }, true);
          void api.storageSet({ widgetPos });
        }
      }
      pointer = null;
      if (!isTap) cancelHead();
      else if (pressingHead) releaseHead();
      else playSound('release');
      syncPet();
      if (isTap && !pet.activity(true) && !sleeping && pet.rest === 'awake') {
        if (head) showHeadFeedback(headX, headY);
        activate(head);
        if (head) void recordHeadPat();
      }
    }
    charBox.addEventListener('pointerup', event => release(false, event));
    charBox.addEventListener('pointercancel', event => release(true, event));
    charBox.addEventListener('lostpointercapture', event => release(true, event));
    window.addEventListener('blur', () => release(true));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        release(true);
        motion?.cancel();
        sparkFeedback?.cancel();
      }
      syncPet();
    });
    charBox.addEventListener('keydown', event => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat && !pet.activity(true) && pet.rest === 'awake') activate(false);
    });
    settingsPanel.querySelector('.kg-preview-nap').addEventListener('click', () => pet.previewNap());

    dialogueEl.addEventListener('click', () => {
      nextDialogue();
      playSound('press');
    });

    btnToggleBubble.addEventListener('click', (e) => {
      e.stopPropagation();
      bubbleVisible = false;
      updateVisibilityAndBridgeUI();
      api.storageSet({ bubbleVisible: false });
    });

    let quotaBounce;
    btnSyncQuota.addEventListener('click', async (e) => {
      e.stopPropagation();
      playSound('press');
      btnSyncQuota.disabled = true;
      btnSyncQuota.textContent = '同步中…';
      let confirmed = false;
      try {
        confirmed = await window.__KIMINO_TRACKER__?.refreshUsageLedger('widget', true) === true;
        if (confirmed && pet.show('proud', 'system')) {
          if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            quotaBounce?.cancel();
            quotaBounce = sleepShell.animate([{ translate:'0 0' }, { translate:'0 -9px', offset:.38 }, { translate:'0 0' }],
              { duration:340, easing:'ease-out' });
            quotaBounce.id = 'catstella-quota-success';
          }
        }
      } catch {}
      btnSyncQuota.textContent = confirmed ? '已同步' : '未确认';
      sendHeartbeat();
      setTimeout(() => { btnSyncQuota.textContent = '刷新额度'; btnSyncQuota.disabled = false; }, 1500);
    });

    const wallpaperToDataUrl = file => new Promise((resolve) => {
      try {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            try {
              const scale = Math.min(1920 / img.width, 1080 / img.height, 1);
              const w = Math.max(1, Math.round(img.width * scale));
              const h = Math.max(1, Math.round(img.height * scale));
              const cv = document.createElement('canvas');
              cv.width = w;
              cv.height = h;
              const ctx = cv.getContext('2d');
              ctx.fillStyle = '#211e2d';
              ctx.fillRect(0, 0, w, h);
              ctx.drawImage(img, 0, 0, w, h);
              resolve(cv.toDataURL('image/jpeg', 0.85));
            } catch (e) { resolve(null); }
          };
          img.onerror = () => resolve(null);
          img.src = reader.result;
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      } catch (e) { resolve(null); }
    });

    // ===== 画廊清单 =====
    let kgManifestCache = null;
    const loadGalleryManifest = async () => {
      if (kgManifestCache) return kgManifestCache;
      try {
        const res = await fetch(api.getURL('assets/manifest.json'));
        kgManifestCache = await res.json();
      } catch (e) {
        kgManifestCache = {
          wallpapers: [{ id: 'gemini-character-sheet-v1', name: '星语 · 星幕夜话', src: 'assets/wallpapers/gemini-sheet.webp' }],
          characters: [
            { id: 'gemini-star-v1', name: '星语', preview: 'assets/characters/gemini-star-v1/idle.webp' }
          ]
        };
      }
      return kgManifestCache;
    };

    const pushBridgePatch = async (patch) => {
      const res = await api.sendMessage({ type: 'KG_BRIDGE_PATCH', patch });
      return res;
    };

    let showLocalChar = false;
    let showLocalWall = false;
    const expandedLocalWallpaperPacks = new Set(), expandedDesktopWallpaperPacks = new Set();
    const settingsFeedback = settingsPanel.querySelector('.kg-settings-feedback');
    const opacitySlider = settingsPanel.querySelector('#kg-wallpaper-opacity');
    const wallCycle = settingsPanel.querySelector('#kg-wallpaper-cycle');
    const wallMinutes = settingsPanel.querySelector('#kg-wallpaper-minutes');
    const wallFit = settingsPanel.querySelector('#kg-wallpaper-fit');
    const wallTransition = settingsPanel.querySelector('#kg-wallpaper-transition');
    const wallpaperSettings = window.KiminoWallpaperSettings;
    const blurSlider = settingsPanel.querySelector('#kg-wallpaper-blur');
    const uiSelect = settingsPanel.querySelector('#kg-ui-locale');
    const languageSelect = settingsPanel.querySelector('#kg-dialogue-locale');
    const honorificSelect = settingsPanel.querySelector('#kg-honorific-mode');
    const honorificInput = settingsPanel.querySelector('#kg-honorific-name');
    const kgValBlur = settingsPanel.querySelector('.kg-val-blur');
    const renderOpacity = (opacity = 0.88) => {
      opacitySlider.value = String(Math.round(opacity * 100));
      kgValOpacity.textContent = opacitySlider.value + '%';
    };
    const renderBlur = (blur = 0) => {
      blurSlider.value = String(blur);
      kgValBlur.textContent = blurSlider.value + 'px';
    };
    const reportSettings = (message = '') => {
      settingsFeedback.textContent = message;
      settingsFeedback.hidden = !message;
    };
    const settingsKeys = [
      'enabled', 'skinStyle', 'skinEnabled', 'quotaView', 'quotaDisplay', 'syncAgyUsage', 'showAgyQuotaInCompact', 'bubbleVisible', 'chatTint', 'chatOpacity', 'replyOpacity', 'syncChatStyle', 'ambientChatter', 'soundEnabled', 'widgetScale',
      'wallpaperOpacity', 'wallpaperBlur', 'webSharedGlass', 'character', 'wallpaperId', 'customWallpapers',
      'webWallpaperSlideshow','webWallpaperInterval','webWallpaperCycle','webWallpaperFit','webWallpaperTransition',
      'uiLocale', 'dialogueLocale', 'userHonorificMode', 'customHonorific',
      'syncCharacter', 'syncWallpaper', 'petDisplayMode', 'agyBridgeState', 'agySyncedWallpaper'
    ];
    const appearanceOf = state => JSON.stringify([state?.online, state?.desktop?.characterPack,
      state?.desktop?.characterPackIds, state?.desktop?.wallpaperId, state?.desktop?.wallpaperRev,
      state?.desktop?.slideshow,state?.desktop?.slideshowIntervalMinutes,state?.desktop?.chatAppearance]);
    const saveLocal = async (updates) => {
      const saved = await api.storageSet(updates);
      reportSettings(saved ? '' : '未能保存网页选择，请重试。');
      await syncSettingsUI();
      return saved;
    };
    let settingsRevision = 0;
    const syncSettingsUI = async () => {
      const revision = ++settingsRevision;
      try {
        const st = await api.storageGet(settingsKeys);

        if (revision !== settingsRevision) return;
        const state = st.agyBridgeState || null;
        const isOnline = !!state?.online;
        const curSyncChar = st.syncCharacter !== false;
        const curSyncWall = st.syncWallpaper !== false;
        const curMode = st.petDisplayMode === 'prefer-desktop' ? 'prefer-desktop' : 'both';

        // Header 状态胶囊
        const pill = settingsPanel.querySelector('.kg-bridge-pill');
        const portHint = settingsPanel.querySelector('.kg-sync-port-hint');
        if (pill) {
          pill.className = 'kg-bridge-pill' + (isOnline ? ' online' : '');
          pill.textContent = isOnline ? '🟢 AGY 已联动' : '⚪ 独立运行';
        }
        if (portHint) {
          portHint.textContent = isOnline ? '已连接本机桌面套件' : '桌面未连接，网页设置仍可使用';
        }

        // 同步开关与显示策略
        settingsPanel.querySelectorAll('.kg-seg-btn').forEach((btn) => {
          const selected = btn.dataset.mode === curMode;
          btn.classList.toggle('active', selected);
          btn.setAttribute('aria-pressed', String(selected));
        });

        // 常规开关与滑条
        settingsPanel.querySelectorAll('.kg-cfg').forEach((cb) => {
          const k = cb.dataset.key;
          cb.checked = st[k] !== undefined ? !!st[k] : ['enabled', 'syncAgyUsage', 'bubbleVisible'].includes(k);
        });
        settingsPanel.querySelector('.kg-skin-style').value =
          window.KiminoSkinStyle?.read(st) ?? (st.skinEnabled === false ? 'native' : 'glass');
        quotaDisplay = st.quotaDisplay === 'used' ? 'used' : 'remaining';
        settingsPanel.querySelector('#kg-quota-display').value = quotaDisplay;
        paintQuota(latestTrackerSnapshot);updateVisibilityAndBridgeUI();
        settingsPanel.querySelector('#kg-quota-style').value = st.quotaView === 'compact' ? 'compact' : 'classic';
        settingsPanel.querySelector('.kg-compact-agy-row').hidden = st.quotaView !== 'compact';
      uiSelect.value = st.uiLocale || 'auto';
        languageSelect.value = st.dialogueLocale === 'en-US' ? 'en-US' : 'zh-CN';
        honorificSelect.value = readHonorificMode(st.userHonorificMode);
        settingsPanel.querySelector('#kg-honorific-custom').hidden = honorificSelect.value !== 'custom';
        if (shadow.activeElement !== honorificInput) honorificInput.value = readHonorificName(st.customHonorific);
        const scale = st.widgetScale || 200;
        const rScale = settingsPanel.querySelector('.kg-range[data-key="widgetScale"]');
        if (rScale) { rScale.value = scale; if (kgValScale) kgValScale.textContent = scale + 'px'; }
        if (shadow.activeElement !== opacitySlider) renderOpacity(st.wallpaperOpacity);
        if (shadow.activeElement !== blurSlider) renderBlur(st.wallpaperBlur);
        const appearance = window.KiminoReadChatStyle?.(st) || {tint:st.chatTint,opacity:st.chatOpacity,reply:st.replyOpacity,following:false};
        const chatSync = settingsPanel.querySelector('#kg-sync-chat-style');
        chatSync.checked = st.syncChatStyle === true;
        settingsPanel.querySelector('#kg-chat-sync-status').textContent = appearance.following ? '已跟随桌面'
          : chatSync.checked ? (isOnline ? '桌面暂未提供气泡设置，使用网页设置' : '桌面未连接，使用网页设置') : '使用网页设置';
        const chatTintInput = settingsPanel.querySelector('#kg-chat-tint');
        const rBubble = settingsPanel.querySelector('#kg-chat-opacity');
        const rReply = settingsPanel.querySelector('#kg-reply-opacity');
        for (const control of [chatTintInput,rBubble,rReply]) control.disabled = appearance.following;
        if (appearance.following || shadow.activeElement !== chatTintInput) chatTintInput.value = normalizeChatTint(appearance.tint);
        if (appearance.following || shadow.activeElement !== rBubble) rBubble.value = Number.isFinite(appearance.opacity) ? appearance.opacity : defaultChatOpacity;
        const hasReply = Number.isFinite(appearance.reply);
        if (appearance.following || shadow.activeElement !== rReply) rReply.value = hasReply ? appearance.reply : rBubble.value;
        settingsPanel.querySelector('.kg-val-chat').textContent = rBubble.value + '%';
        const replyLabel = settingsPanel.querySelector('.kg-val-reply');
        replyLabel.dataset.custom = String(hasReply);
        replyLabel.textContent = hasReply ? rReply.value + '%' : '跟随用户气泡';
        settingsPanel.querySelector('.kg-wallpaper-style').hidden = curSyncWall;
        wallCycle.checked = st.webWallpaperSlideshow === true;
        wallMinutes.disabled = !wallCycle.checked;
        if (shadow.activeElement !== wallMinutes) wallMinutes.value = wallpaperSettings?.minutes(st.webWallpaperInterval) ?? 5;
        wallFit.value = st.webWallpaperFit === 'contain' ? 'contain' : 'cover';
        wallTransition.value = st.webWallpaperTransition === 'none' ? 'none' : 'fade';

        // ---- 形象 Tab 渲染 ----
        const man = await loadGalleryManifest();
        if (revision !== settingsRevision) return;
        const chGrid = settingsPanel.querySelector('.kg-character-grid');
        const desktopChar = syncedCharacter(curSyncChar, state);
        const savedChar = CHAR_LABELS[st.character] || onlineCharacterPacks[st.character]?.frames?.idle ? st.character : 'gemini-star-v1';
        const charName = id => CHAR_LABELS[id]?.name || onlineCharacterPacks[id]?.name || id;
        const savedCharName = charName(savedChar);
        const charDesktopGallery = curSyncChar && isOnline && !showLocalChar;
        const charMode = !curSyncChar ? '独立设置' : !isOnline ? '同步待连接' : !desktopChar ? '桌面形象未安装' : '同步桌面';
        settingsPanel.querySelector('.kg-char-sync-banner').classList.toggle('independent', !curSyncChar);
        settingsPanel.querySelector('.kg-char-sync-text').textContent = `当前显示：${desktopChar ? charName(desktopChar) : savedCharName}`;
        settingsPanel.querySelector('.kg-char-saved').textContent = `网页独立：${savedCharName}`;
        settingsPanel.querySelector('.kg-char-mode').textContent = charMode;
        const charModeButton = settingsPanel.querySelector('.kg-toggle-char-sync');
        charModeButton.textContent = curSyncChar ? '独立设置' : '同步桌面';
        charModeButton.dataset.syncEnabled = String(curSyncChar);
        const charGallerySwitch = settingsPanel.querySelector('.kg-show-local-char');
        charGallerySwitch.hidden = !(curSyncChar && isOnline);
        charGallerySwitch.textContent = showLocalChar ? '桌面图库' : '编辑备用';
        if (chGrid) {
          chGrid.textContent = '';
          const builtIn = man.characters && man.characters.length ? man.characters : [
            { id: 'gemini-star-v1', name: '星语', preview: 'assets/characters/gemini-star-v1/idle.webp' }
          ];
          const chars = [...builtIn, ...Object.entries(onlineCharacterPacks).map(([id, pack]) => ({
            id, name: pack.name, description: pack.description, preview: pack.frames.idle, downloaded: true
          }))];
          chars.filter(c => !charDesktopGallery || !c.downloaded || state.desktop?.characterPackIds?.includes(c.id)).forEach((c) => {
            const meta = CHAR_LABELS[c.id] || { name: c.name, desc: c.description || '在线角色包' };
            const selected = charDesktopGallery ? desktopChar === c.id : savedChar === c.id;
            const isActive = desktopChar ? desktopChar === c.id && charDesktopGallery : selected && !charDesktopGallery;
            const cell = document.createElement('button');
            cell.type = 'button';
            cell.className = 'kg-char-card' + (selected ? ' kg-active' : '');
            cell.setAttribute('aria-pressed', String(selected));
            if (selected) {
              const badge = document.createElement('span');
              badge.className = 'kg-active-badge';
              badge.textContent = isActive ? '使用中' : '已保存';
              cell.appendChild(badge);
            }
            const img = document.createElement('img');
            img.src = c.downloaded ? c.preview : api.getURL(c.preview);
            img.alt = '';
            cell.appendChild(img);
            const name = document.createElement('div');
            name.className = 'kg-char-name';
            name.textContent = meta.name;
            cell.appendChild(name);
            const desc = document.createElement('div');
            desc.className = 'kg-char-desc';
            desc.textContent = meta.desc;
            cell.appendChild(desc);

            cell.addEventListener('click', async () => {
              playSound('press');
              if (charDesktopGallery) {
                const result = await pushBridgePatch({ characterPack: c.id });
                reportSettings(result?.state?.desktop?.characterPack === c.id ? '' : '桌面形象未切换，请检查连接后重试。');
              } else {
                return saveLocal({ character: c.id });
              }
              syncSettingsUI();
            });
            chGrid.appendChild(cell);
          });

        }

        // ---- 壁纸 Tab 渲染 ----
        const wallBanner = settingsPanel.querySelector('.kg-wall-sync-banner');
        const wallBannerText = settingsPanel.querySelector('.kg-wall-sync-text');
        const wallToggleBtn = settingsPanel.querySelector('.kg-toggle-wall-sync');
        const desktopWallControls = settingsPanel.querySelector('.kg-desktop-wall-controls');
        const localWallControls = settingsPanel.querySelector('.kg-local-wall-controls');
        const wpGrid = settingsPanel.querySelector('.kg-wallpaper-grid');

        const usingDesktopWall = curSyncWall && !!st.agySyncedWallpaper?.dataUrl;
        const wallDesktopGallery = curSyncWall && isOnline && !showLocalWall;
        const customs = st.customWallpapers || [];
        const items = [
          ...(man.wallpapers || []).map(w => ({ id: w.id, title: w.name || w.id, src: api.getURL(w.src), custom: false })),
          ...customs.map((c, idx) => ({ id: c.id, title: c.title || `自定义 #${idx + 1}`, src: c.dataUrl, custom: true, kind:c.kind, pack:c.pack }))
        ];
        const savedId = wallpaperSettings?.id(st) || st.wallpaperId;
        const localId = savedId === 'gemini-sheet' ? 'gemini-character-sheet-v1' : savedId;
        const localWall = items.find(item => item.id === localId) || items[0];
        const localTitle = localWall?.title || '默认壁纸';
        const desktop = state?.desktop;
        const desktopCycle = desktop?.slideshow === false ? '同步桌面 · 固定壁纸' :
          Number.isFinite(desktop?.slideshowIntervalMinutes) ? '同步桌面 · 每 ' + desktop.slideshowIntervalMinutes + ' 分钟轮播' : '同步桌面';
        const wallMode = !curSyncWall ? '独立设置' : !isOnline ? (usingDesktopWall ? '桌面离线 · 保留上次壁纸' : '同步待连接') :
          !usingDesktopWall ? '正在读取桌面壁纸' : desktopCycle;
        if (wallBanner && wallBannerText && wallToggleBtn) {
          wallBanner.classList.toggle('independent', !curSyncWall);
          wallBannerText.textContent = `当前显示：${usingDesktopWall ? st.agySyncedWallpaper.title || '桌面壁纸' : localTitle}`;
          settingsPanel.querySelector('.kg-wall-saved').textContent = `网页独立：${localTitle}`;
          settingsPanel.querySelector('.kg-wall-mode').textContent = wallMode;
          wallToggleBtn.textContent = curSyncWall ? '独立设置' : '同步桌面';
          wallToggleBtn.dataset.syncEnabled = String(curSyncWall);
        }
        if (desktopWallControls) desktopWallControls.style.display = wallDesktopGallery ? 'block' : 'none';
        if (localWallControls) localWallControls.hidden = wallDesktopGallery;
        const wallGallerySwitch = settingsPanel.querySelector('.kg-show-local-wall');
        wallGallerySwitch.hidden = !(curSyncWall && isOnline);
        wallGallerySwitch.textContent = showLocalWall ? '桌面图库' : '编辑备用';

        if (wpGrid) {
          wpGrid.textContent = '';
          const makeThumb = (title, selected, badge) => {
            const thumb = document.createElement('button');
            thumb.type = 'button';
            thumb.className = 'kg-thumb' + (selected ? ' kg-active' : '');
            thumb.title = title;
            thumb.setAttribute('aria-pressed', String(selected));
            const img = document.createElement('img');
            img.alt = '';
            img.loading = 'lazy';
            const cap = document.createElement('span');
            cap.className = 'kg-thumb-caption';
            cap.textContent = title;
            thumb.append(img, cap);
            if (badge) {
              const mark = document.createElement('span');
              mark.className = 'kg-active-badge';
              mark.textContent = badge;
              thumb.append(mark);
            }
            return { thumb, img };
          };
          const paintGallery = (walls,activeId,expanded,addWall,setImage) => {
            for (const group of window.CatstellaWallpaperPacks.groups(walls)) {
              if (!group.name) { addWall(wpGrid,group.items[0]); continue; }
              const active = group.items.find(wall => wall.id === activeId);
              const {thumb,img} = makeThumb(group.name + ' · ' + group.items.length + ' 张',!!active,active ? (usingDesktopWall && !wallDesktopGallery ? '已保存' : '使用中') : '');
              thumb.classList.add('wallpaper-pack');
              thumb.removeAttribute('aria-pressed');
              thumb.setAttribute('aria-label',group.name + '，' + group.items.length + ' 张壁纸');
              setImage(img,active || group.items[0]);
              wpGrid.appendChild(thumb);
              window.CatstellaWallpaperPacks.attach(thumb,group.key,expanded,parent => {
                for (const wall of group.items) addWall(parent,wall);
              });
            }
          };
          if (wallDesktopGallery) {
            // 实时展示桌面端壁纸画廊，点击即可双端同步切换！
            const res = await api.sendMessage({ type: 'KG_GET_DESKTOP_WALLPAPERS' });
            if (revision !== settingsRevision) return;
            const dWalls = (res && res.wallpapers) || [];
            const activeId = usingDesktopWall ? st.agySyncedWallpaper.id : '';
            if (!dWalls.length) {
              const note = document.createElement('span');
              note.className = 'kg-card-hint';
              note.textContent = '桌面图库暂不可用。可以编辑网页独立选择。';
              wpGrid.append(note);
            }
            const loadPreview = (img,dw) => {
              api.sendMessage({ type: 'KG_GET_WALLPAPER_PREVIEW', id: dw.id, revision: dw.revision || '' }).then(preview => {
                if (revision !== settingsRevision || !img.isConnected) return;
                if (preview?.dataUrl) img.src = preview.dataUrl;
                else img.alt = '预览暂不可用';
              });
            };
            paintGallery(dWalls,activeId,expandedDesktopWallpaperPacks,(parent,dw) => {
              const selected = dw.id === activeId;
              const { thumb, img } = makeThumb(dw.title, selected, selected ? '使用中' : '');
              loadPreview(img,dw);
              thumb.addEventListener('click', async () => {
                playSound('press');
                const result = await pushBridgePatch({ dreamSkin: { wallpaperId: dw.id } });
                reportSettings(result?.state?.desktop?.wallpaperId === dw.id ? '' : '桌面壁纸未切换，请检查连接后重试。');
                syncSettingsUI();
              });
              parent.appendChild(thumb);
            },loadPreview);
          } else {
            paintGallery(items,localWall?.id,expandedLocalWallpaperPacks,(parent,item) => {
              const selected = localWall?.id === item.id;
              const { thumb, img } = makeThumb(item.title, selected, selected ? (usingDesktopWall ? '已保存' : '使用中') : '');
              img.src = item.src;
              const slot = document.createElement('div');
              slot.className = 'kg-thumb-slot';
              slot.append(thumb);
              if (item.custom) {
                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'kg-thumb-del';
                del.textContent = '✕';
                del.setAttribute('aria-label', `删除 ${item.title}`);
                del.title = `删除 ${item.title}`;
                del.addEventListener('click', async () => {
                  playSound('press');
                  if (item.kind === 'video') {
                    const result = await api.sendMessage({type:'KG_VIDEO_DELETE',id:item.id});
                    if (!result?.ok) reportSettings('未能移除本地视频，请重试。');
                    else await syncSettingsUI();
                    return;
                  }
                  const current = await api.storageGet(['customWallpapers', 'wallpaperId']);
                  const payload = { customWallpapers: (current.customWallpapers || []).filter(c => c.id !== item.id) };
                  if (current.wallpaperId === item.id) payload.wallpaperId = man.wallpapers?.[0]?.id || '';
                  await saveLocal(payload);
                });
                slot.appendChild(del);
              }
              thumb.addEventListener('click', () => {
                playSound('press');
                void saveLocal({ wallpaperId: item.id, webWallpaperCycle:null });
              });
              parent.appendChild(slot);
            },(img,item) => { img.src = item.src; });
          }
        }
      } catch (e) {}
    };

    const changeAppearanceSync = async (key, enabled) => {
      const result = await pushBridgePatch({ [key]: enabled });
      reportSettings(result?.ok ? '' : '未能保存同步设置，请重试。');
      await syncSettingsUI();
    };

    // 面板外部点击与 Esc 收起
    const closePanelFromOutside = (e) => {
      if (!settingsOpen) return;
      const path = e.composedPath ? e.composedPath() : [];
      if (path.includes(settingsPanel) || path.includes(btnOpenSettings)) return;
      closeSettings();
    };
    document.addEventListener('click', closePanelFromOutside, true);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !settingsOpen || e.isComposing || e.defaultPrevented) return;
      if (inStore()) {
        e.preventDefault();
        storeBack();
        return;
      }
      closeSettings();
      if (bubbleVisible) btnOpenSettings.focus({preventScroll:true});
    });

    if (btnOpenSettings) {
      btnOpenSettings.addEventListener('click', (e) => {
        e.stopPropagation();
        playSound('press');
        if (settingsOpen) closeSettings();
        else {
          openSettings();
          if (e.detail === 0) settingsPanel.querySelector('.kg-tab-btn.active')?.focus();
        }
      });
    }
    if (btnCloseSettings) {
      btnCloseSettings.addEventListener('click', (e) => {
        e.stopPropagation();
        playSound('press');
        closeSettings();
      });
    }

    if (settingsPanel) {
      settingsPanel.addEventListener('click', (e) => e.stopPropagation());
      settingsPanel.querySelectorAll('.kg-open-online').forEach(button => {
        button.addEventListener('click', async () => {
          const updates = button.classList.contains('kg-online-notice') ? onlineUpdates : [];
          const isNotice = updates.length > 0;
          const opened = await openOnlineStore(button.dataset.category,isNotice ? 'recent' : 'all',button);
          if (opened && isNotice) {
            const {seenOnlineUpdates} = await api.storageGet(['seenOnlineUpdates']);
            const seen = Array.isArray(seenOnlineUpdates) ? seenOnlineUpdates : [];
            await api.storageSet({seenOnlineUpdates:[...new Set([...seen,...updates.map(item => item.revision)])].slice(-180)});
            onlineUpdates = [];
            button.hidden = true;
            if (storeOpener === button) storeOpener = settingsPanel.querySelector('.kg-tab-pane.active .kg-open-online');
          }
        });
      });
      api.raw?.runtime?.onMessage?.addListener((message, sender, respond) => {
        if (message?.type !== 'KG_SHOW_ONLINE_STORE' || sender.id !== api.raw.runtime.id) return;
        openOnlineStore().then(ok => respond({ok}),() => respond({ok:false}));
        return true;
      });

      // Tab 切换
      const tabs = [...settingsPanel.querySelectorAll('.kg-tab-btn')];
      const selectTab = tab => {
        if (tab.getAttribute('aria-selected') === 'true') return;
        playSound('press');
        tabs.forEach(button => {
          const selected = button === tab;
          button.classList.toggle('active', selected);
          button.setAttribute('aria-selected', String(selected));
          button.tabIndex = selected ? 0 : -1;
        });
        settingsPanel.querySelectorAll('.kg-tab-pane').forEach(pane => {
          const selected = pane.dataset.pane === tab.dataset.tab;
          pane.classList.toggle('active', selected);
          pane.toggleAttribute('data-entering', selected);
        });
        settingsPanel.querySelector('.kg-tab-body').scrollTop = 0;
      };
      tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => selectTab(tab));
        tab.addEventListener('keydown', event => {
          const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
            : event.key === 'ArrowRight' ? (index + 1) % tabs.length
            : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
          if (target === -1) return;
          event.preventDefault();
          selectTab(tabs[target]);
          tabs[target].focus();
        });
      });

      // 双端显示策略切换
      settingsPanel.querySelectorAll('.kg-seg-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          playSound('press');
          const mode = btn.dataset.mode;
          petDisplayMode = mode;
          await pushBridgePatch({ petDisplayMode: mode });
          syncSettingsUI();
          updateVisibilityAndBridgeUI();
        });
      });

      // 形象/壁纸 Tab 内快捷切换同步/独立按钮
      settingsPanel.querySelector('.kg-show-local-char').onclick = () => {
        showLocalChar = !showLocalChar;
        reportSettings();
        void syncSettingsUI();
      };
      settingsPanel.querySelector('.kg-show-local-wall').onclick = () => {
        showLocalWall = !showLocalWall;
        reportSettings();
        void syncSettingsUI();
      };
      const toggleCharSyncBtn = settingsPanel.querySelector('.kg-toggle-char-sync');
      if (toggleCharSyncBtn) {
        toggleCharSyncBtn.addEventListener('click', async () => {
          playSound('press');
          const enabled = toggleCharSyncBtn.dataset.syncEnabled !== 'true';
          toggleCharSyncBtn.dataset.syncEnabled = String(enabled);
          await changeAppearanceSync('syncCharacter', enabled);
        });
      }
      const toggleWallSyncBtn = settingsPanel.querySelector('.kg-toggle-wall-sync');
      if (toggleWallSyncBtn) {
        toggleWallSyncBtn.addEventListener('click', async () => {
          playSound('press');
          const enabled = toggleWallSyncBtn.dataset.syncEnabled !== 'true';
          toggleWallSyncBtn.dataset.syncEnabled = String(enabled);
          await changeAppearanceSync('syncWallpaper', enabled);
        });
      }
      const nextDesktopWallBtn = settingsPanel.querySelector('.kg-next-desktop-wall');
      if (nextDesktopWallBtn) {
        nextDesktopWallBtn.addEventListener('click', async () => {
          playSound('press');
          nextDesktopWallBtn.textContent = '✨ 正在切换...';
          nextDesktopWallBtn.disabled = true;
          const result = await pushBridgePatch({ action: 'next-wallpaper' });
          reportSettings(result?.online && result?.state?.sync?.syncWallpaper !== false ? '' : '桌面壁纸未切换，请检查同步连接。');
          setTimeout(() => {
            nextDesktopWallBtn.disabled = false;
            nextDesktopWallBtn.textContent = '⏭ 切换下一张桌面壁纸';
            syncSettingsUI();
          }, 280);
        });
      }

      // 常规开关
      const skinSelect = settingsPanel.querySelector('.kg-skin-style');
      const quotaSelect = settingsPanel.querySelector('#kg-quota-style');
      quotaSelect.addEventListener('change', () => void saveLocal({ quotaView: quotaSelect.value }));
      const quotaDisplaySelect = settingsPanel.querySelector('#kg-quota-display');
      quotaDisplaySelect.addEventListener('change', () => void saveLocal({ quotaDisplay: quotaDisplaySelect.value }));
    uiSelect.addEventListener('change', () => void saveLocal({ uiLocale: uiSelect.value }));
      languageSelect.addEventListener('change', () => void saveLocal({ dialogueLocale: languageSelect.value }));
      honorificSelect.addEventListener('change', () => void saveLocal({ userHonorificMode: honorificSelect.value }));
      honorificInput.addEventListener('change', () => {
        honorificInput.value = readHonorificName(honorificInput.value);
        void saveLocal({ customHonorific: honorificInput.value });
      });
      skinSelect.addEventListener('change', () => {
        const style = skinSelect.value;
        void saveLocal(window.KiminoSkinStyle?.patch(style) ?? { skinStyle: style, skinEnabled: style !== 'native' });
      });
      settingsPanel.querySelectorAll('.kg-cfg').forEach((cb) => {
        cb.addEventListener('change', () => {
          const key = cb.dataset.key;
          const payload = { [key]: cb.checked };
          if (key === 'soundEnabled') {
            soundEnabled = cb.checked;
            interactionAudio.configure(soundEnabled);
            interactionAudio.unlock();
          }
          if (key === 'syncAgyUsage') void saveLocal(payload);
          else api.storageSet(payload);
          if (key === 'soundEnabled') {
            pushBridgePatch({ sound: cb.checked });
          }
        });
      });

      // 滑条
      wallCycle.addEventListener('change',() => void saveLocal({webWallpaperSlideshow:wallCycle.checked,webWallpaperCycle:null}));
      wallMinutes.addEventListener('change',() => {
        const minutes = wallpaperSettings?.minutes(wallMinutes.valueAsNumber) ?? 5;
        wallMinutes.value = minutes;
        void saveLocal({webWallpaperInterval:minutes,webWallpaperCycle:null});
      });
      wallFit.addEventListener('change',() => void saveLocal({webWallpaperFit:wallFit.value}));
      wallTransition.addEventListener('change',() => void saveLocal({webWallpaperTransition:wallTransition.value}));
      const scaleSlider = settingsPanel.querySelector('.kg-range[data-key="widgetScale"]');
      scaleSlider.addEventListener('input', () => {
        void api.storageSet({ widgetScale: Number(scaleSlider.value) });
        kgValScale.textContent = scaleSlider.value + 'px';
      });
      opacitySlider.addEventListener('input', () => {
        kgValOpacity.textContent = opacitySlider.value + '%';
        window.KiminoPreviewWallpaperOpacity?.(Number(opacitySlider.value) / 100);
      });
      const chatSync = settingsPanel.querySelector('#kg-sync-chat-style');
      chatSync.addEventListener('change',()=>void saveLocal({syncChatStyle:chatSync.checked}));
      const chatTintInput = settingsPanel.querySelector('#kg-chat-tint');
      const chatOpacitySlider = settingsPanel.querySelector('#kg-chat-opacity');
      const replySlider = settingsPanel.querySelector('#kg-reply-opacity');
      const replyLabel = settingsPanel.querySelector('.kg-val-reply');
      let bubbleSaveRevision = 0, bubbleSaveQueue = Promise.resolve();
      const saveBubble = updates => {
        const revision = ++bubbleSaveRevision;
        bubbleSaveQueue = bubbleSaveQueue.then(async () => {
          const ok = await api.storageSet(updates);
          if (revision !== bubbleSaveRevision) return;
          reportSettings(ok ? '' : '未能保存对话气泡外观，请重试。');
          if (!ok) {
            const saved = await api.storageGet(settingsKeys);
            if (revision !== bubbleSaveRevision) return;
            const appearance = window.KiminoReadChatStyle?.(saved) || {tint:saved.chatTint,opacity:saved.chatOpacity,reply:saved.replyOpacity};
            previewChatStyle(appearance.tint,appearance.opacity,appearance.reply);
            chatTintInput.value = normalizeChatTint(appearance.tint);
            chatOpacitySlider.value = Number.isFinite(appearance.opacity) ? appearance.opacity : defaultChatOpacity;
            replySlider.value = Number.isFinite(appearance.reply) ? appearance.reply : chatOpacitySlider.value;
            await syncSettingsUI();
          }
        }).catch(() => reportSettings('未能保存对话气泡外观，请重试。'));
      };
      const previewLocalChat = () => previewChatStyle(chatTintInput.value,Number(chatOpacitySlider.value),
        replyLabel.dataset.custom === 'true' ? Number(replySlider.value) : null);
      chatTintInput.addEventListener('input', () => {
        if (chatTintInput.disabled) return;
        previewLocalChat();
        saveBubble({chatTint:chatTintInput.value});
      });
      chatOpacitySlider.addEventListener('input', () => {
        if (chatOpacitySlider.disabled) return;
        settingsPanel.querySelector('.kg-val-chat').textContent = chatOpacitySlider.value + '%';
        if (replyLabel.dataset.custom !== 'true') replySlider.value = chatOpacitySlider.value;
        previewLocalChat();
        saveBubble({chatOpacity:Number(chatOpacitySlider.value)});
      });
      replySlider.addEventListener('input', () => {
        if (replySlider.disabled) return;
        const value = Number(replySlider.value);
        replyLabel.dataset.custom = 'true';
        replyLabel.textContent = value + '%';
        previewLocalChat();
        saveBubble({replyOpacity:value});
      });
      replyLabel.addEventListener('click', () => {
        if (replySlider.disabled) return;
        replyLabel.dataset.custom = 'false';
        replySlider.value = chatOpacitySlider.value;
        replyLabel.textContent = '跟随用户气泡';
        previewLocalChat();
        saveBubble({replyOpacity:null});
      });
      opacitySlider.addEventListener('change', async () => {
        const selected = opacitySlider.value;
        const ok = await api.storageSet({ wallpaperOpacity: Number(selected) / 100 });
        if (ok || opacitySlider.value !== selected) return;
        const { wallpaperOpacity = 0.88 } = await api.storageGet(['wallpaperOpacity']);
        if (opacitySlider.value !== selected) return;
        renderOpacity(wallpaperOpacity);
        window.KiminoPreviewWallpaperOpacity?.(wallpaperOpacity);
        reportSettings('未能保存壁纸不透明度，请重试。');
      });
      blurSlider.addEventListener('input', () => {
        kgValBlur.textContent = blurSlider.value + 'px';
        window.KiminoPreviewWallpaperBlur?.(blurSlider.valueAsNumber);
      });
      blurSlider.addEventListener('change', async () => {
        const selected = blurSlider.value;
        const ok = await api.storageSet({ wallpaperBlur: blurSlider.valueAsNumber });
        if (ok || blurSlider.value !== selected) return;
        const { wallpaperBlur = 0 } = await api.storageGet(['wallpaperBlur']);
        if (blurSlider.value !== selected) return;
        renderBlur(wallpaperBlur);
        window.KiminoPreviewWallpaperBlur?.(wallpaperBlur);
        reportSettings('未能保存壁纸模糊程度，请重试。');
      });

      const resetBtn = settingsPanel.querySelector('.kg-reset-pos');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          playSound('press');
          api.storageSet({ widgetPos: null });
          wrapper.style.setProperty('left', 'auto', 'important');
          wrapper.style.setProperty('top', 'auto', 'important');
          wrapper.style.setProperty('right', '32px', 'important');
          wrapper.style.setProperty('bottom', '32px', 'important');
          wrapper.dataset.facing = 'right';
          adjustSettingsPlacement();
          resetBtn.textContent = '✓ 已复位至右下角喵～';
          setTimeout(() => { resetBtn.textContent = '📍 复位桌宠至右下角'; }, 1200);
        });
      }

      settingsPanel.querySelector('.kg-local-video').addEventListener('click', async () => {
        const result = await api.sendMessage({type:'KG_VIDEO_OPEN'});
        if (!result?.ok) reportSettings('未能打开视频选择页，请重新加载扩展。');
      });

      // Upload updates the saved Web wallpaper without touching sync.
      {
        const btn = settingsPanel.querySelector('.kg-btn-wallpaper');
        const input = settingsPanel.querySelector('.kg-file-wallpaper');
        const origLabel = btn.textContent;
        btn.addEventListener('click', () => { playSound('press'); input.click(); });
        input.addEventListener('change', async () => {
          const file = input.files && input.files[0];
          if (!file) return;
          btn.textContent = '⏳ 处理中...';
          const dataUrl = await wallpaperToDataUrl(file);
          btn.textContent = origLabel;
          input.value = '';
          if (!dataUrl) return;
          const st = await api.storageGet(['customWallpapers']);
          const id = 'custom:' + Date.now();
          await saveLocal({ customWallpapers: [...(st.customWallpapers || []), { id, dataUrl }], wallpaperId: id, webWallpaperCycle:null });
        });
      }
    }

    // ---- 与 Background / AGY Bridge 实时心跳 ----
    let blurHeartbeatTimer = null;
    let heartbeatTimer = null;
    let lastHeartbeatScope = window.__KIMINO_TRACKER__?.currentScope;
    let heartbeatSequence = 0;
    const sendHeartbeat = (forceHidden = false) => {
      if (document.hidden && !forceHidden) return;
      if (blurHeartbeatTimer !== null && !document.hidden && !document.hasFocus()) return;
      const isFocused = !document.hidden && document.hasFocus();
      const sentScope = window.__KIMINO_TRACKER__?.currentScope;
      const sequence = ++heartbeatSequence;
      lastHeartbeatScope = sentScope;
      Promise.resolve(api.sendMessage({
        type: 'KG_TAB_HEARTBEAT',
        sentAt: Date.now(),
        scope: sentScope,
        quotaAt: latestTrackerSnapshot?.realQuota?.fiveFetchedAt,
        weekQuotaAt: latestTrackerSnapshot?.realQuota?.weeklyFetchedAt,
        resetAt: latestTrackerSnapshot?.realQuota?.fiveResetEpoch,
        weekResetAt: latestTrackerSnapshot?.realQuota?.weeklyResetEpoch,
        active: isFocused,
        visible: !document.hidden,
        webQuota: buildWebQuotaPayload(latestTrackerSnapshot)
      })).then(res => {
        if (sequence !== heartbeatSequence || window.__KIMINO_TRACKER__?.currentScope !== sentScope) return;
        window.__KIMINO_TRACKER__?.setQuotaReader?.(!document.hidden && res?.quotaReader === true);
        if (typeof res?.noticeReceiver === 'boolean') {
          const promoted = res.noticeReceiver && !isNoticeReceiver;
          isNoticeReceiver = !document.hidden && res.noticeReceiver;
          if (promoted && !document.hidden) syncAgyTalk();
        }
      }).catch(() => {});
    };

    const syncHeartbeatLoop = () => {
      if (document.hidden) {
        isNoticeReceiver = false;
        window.__KIMINO_TRACKER__?.setQuotaReader?.(false);
        if (heartbeatTimer !== null) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
        sendHeartbeat(true);
      } else {
        if (heartbeatTimer === null) heartbeatTimer = setInterval(() => sendHeartbeat(false), 4500);
        sendHeartbeat(false);
      }
    };

    const sendFocusHeartbeat = () => {
      if (blurHeartbeatTimer !== null) clearTimeout(blurHeartbeatTimer);
      blurHeartbeatTimer = null;
      if (!document.hidden && !document.hasFocus()) {
        blurHeartbeatTimer = setTimeout(() => { blurHeartbeatTimer = null; sendHeartbeat(false); }, 300);
      } else syncHeartbeatLoop();
    };
    window.addEventListener('focus', sendFocusHeartbeat);
    window.addEventListener('blur', sendFocusHeartbeat);
    document.addEventListener('visibilitychange', syncHeartbeatLoop);
    if (!document.hidden) heartbeatTimer = setInterval(() => sendHeartbeat(false), 4500);
    setTimeout(() => sendHeartbeat(false), 400);

    // 订阅追踪器数据
    function paintQuota(data) {
      if (!data?.realQuota) return;
        const curPct = data.fatiguePercent;
        const sourceTag = wrapper.querySelector('.quota-source-tag');
        if (sourceTag) {
          sourceTag.textContent = data.realQuota.fivePending || data.realQuota.displaySource === 'official' ? '官方限额' : '会话估算';
        }

        const curRemain = quotaValue(Number.isFinite(curPct) ? 100-curPct : null);
        curQuotaPct.textContent = data.realQuota.fivePending ? '等待更新' : curRemain === null ? '待同步' : `${quotaLabel()} ${curRemain}%`;
        curQuotaBar.style.width = `${curRemain ?? 0}%`;
        curQuotaBar.style.background = getBarGradient(curPct);
        curQuotaReset.textContent = data.realQuota.fivePending ? '已到重置时间' : data.realQuota.currentResetTime
          ? `重置时间: ${data.realQuota.currentResetTime}`
          : '实时推算中';

        if (data.realQuota.weeklyPending) {
          weekQuotaPct.textContent = '等待更新';
          weekQuotaBar.style.width = '0%';
          weekQuotaReset.textContent = '已到重置时间';
        } else if (Number.isFinite(data.realQuota.weeklyUsagePercent)) {
          const weekRemain = quotaValue(100-data.realQuota.weeklyUsagePercent);
          weekQuotaPct.textContent = `${quotaLabel()} ${weekRemain}%`;
          weekQuotaBar.style.width = `${weekRemain}%`;
          weekQuotaBar.style.background = getBarGradient(data.realQuota.weeklyUsagePercent);
          weekQuotaReset.textContent = data.realQuota.weeklyResetTime
            ? `重置时间: ${data.realQuota.weeklyResetTime}`
            : '每周限额';
        } else {
          weekQuotaPct.textContent = '待同步';
          weekQuotaBar.style.width = '0%';
          weekQuotaReset.textContent = data.realQuota.weeklyResetTime
            ? `重置时间: ${data.realQuota.weeklyResetTime}`
            : '点右上🔄同步拉取账本';
        }

    }

    if (window.__KIMINO_TRACKER__) {
      window.__KIMINO_TRACKER__.subscribe((data) => {
        const activityChanged = data.activity !== lastActivity;
        const reset = data.quotaReset !== lastQuotaReset ? data.quotaReset : null;
        lastActivity = data.activity;
        lastQuotaReset = data.quotaReset;
        if (trackerStatus !== data.status) { trackerStatus = data.status; resetChatter(); }
        latestTrackerSnapshot = data;
        metaTurns.textContent = `当前会话: 第 ${data.turns} 轮`;
        const totalK = (data.totalTokensEst / 1000).toFixed(1);
        metaTokens.textContent = `预估: ~${totalK}k tokens`;

        const curPct = data.fatiguePercent;
        paintQuota(data);

        earGlow.className = 'kimino-ear-glow';
        charBox.classList.remove('rate-limited');

        let warning;
        if (!data.realQuota.fivePending && (data.rateLimited || (data.realQuota.displaySource === 'official' && curPct >= 100))) {
          earGlow.classList.add('glow-rate_limited');
          charBox.classList.add('rate-limited');
          baseFrame = 'sad';
          dialogueCategory = 'crying';
          rateAlert.style.display = 'flex';
          alertClock.textContent = data.resetCountdownText || data.realQuota.currentResetTime || '恢复中...';
          const alertWeek = wrapper.querySelector('.kimino-alert-week');
          if (alertWeek) {
            alertWeek.textContent = data.realQuota.weeklyPending ? '等待更新' : data.realQuota.weeklyResetTime || '周周期推算中...';
          }
          warning = 'exhausted';
        } else if (!data.realQuota.fivePending && curPct >= 80) {
          earGlow.classList.add('glow-exhausted');
          baseFrame = 'sad';
          dialogueCategory = 'warning';
          rateAlert.style.display = 'none';
          warning = data.realQuota.displaySource === 'official' ? 'highUsage' : 'highEstimate';
        } else if (curPct >= 60) {
          earGlow.classList.add('glow-warning');
          baseFrame = 'idle';
          dialogueCategory = 'warning';
          rateAlert.style.display = 'none';
        } else if (data.status === 'thinking') {
          earGlow.classList.add('glow-thinking');
          baseFrame = 'idle';
          dialogueCategory = 'thinking';
          rateAlert.style.display = 'none';
        } else {
          earGlow.classList.add('glow-idle');
          baseFrame = 'idle';
          dialogueCategory = 'idle';
          rateAlert.style.display = 'none';
        }
        if (warning === 'exhausted') {
          if (statusSource !== warning) showStatusLine(warning, 0, undefined, warning);
        } else {
          if (statusSource === 'exhausted' || (statusSource === 'highUsage' || statusSource === 'highEstimate') && statusSource !== warning) clearStatusLine();
          if (bubbleVisible && !settingsOpen && !document.hidden) {
            if (reset && Date.now() - reset.at < 5000) showStatusLine(reset.cycle === 'five' ? 'fiveReset' : 'weeklyReset', 4500);
            else if (activityChanged && data.activity?.kind === 'generating') showStatusLine('webGenerating');
            else if (activityChanged && data.activity?.kind === 'completed') showStatusLine('webCompleted', 4000);
            else if (activityChanged && data.activity?.kind === 'interrupted') showStatusLine('webInterrupted', 4000);
            else if (activityChanged && statusSource === 'web') clearStatusLine();
            if (!statusLine && warning) showStatusLine(warning, 0, undefined, warning);
            syncAgyTalk();
          } else if (activityChanged && statusSource === 'web') clearStatusLine();
        }
        renderUsage();
        if (window.__KIMINO_TRACKER__ && window.__KIMINO_TRACKER__.currentScope !== lastHeartbeatScope && !document.hidden) {
          sendHeartbeat(false);
        }
        // Size changes are handled by the bubble observer.
        syncPet();
        paintFrame();
      });
    }

    api.onChanged((changes, area) => {
      if (area === 'local') {
        const patKeys = ['headPatTotal','headPatToday','headPatDay'];
        for (const key of patKeys) if (changes[key]) config[key] = changes[key].newValue;
        if (Object.keys(changes).every(key => patKeys.includes(key))) return;
        if (changes.character) {
          localCharacter = changes.character.newValue || 'gemini-star-v1';
        }
        if (changes.onlineCharacterPacks) {
          onlineCharacterPacks = changes.onlineCharacterPacks.newValue || {};
        }
        if (changes.syncCharacter !== undefined) {
          syncCharacter = changes.syncCharacter.newValue !== false;
        }
        if (changes.petDisplayMode !== undefined) {
          petDisplayMode = changes.petDisplayMode.newValue === 'prefer-desktop' ? 'prefer-desktop' : 'both';
        }
        if (changes.agyBridgeState !== undefined) {
          bridgeState = changes.agyBridgeState.newValue || null;
        }
        if (changes.syncInteraction) syncInteraction = changes.syncInteraction.newValue !== false;
      if (changes.dialogueLocale || changes.uiLocale) {
        if (changes.uiLocale) {
          config.uiLocale = changes.uiLocale.newValue || 'auto';
          uiSelect.value = config.uiLocale;
          i18n?.apply(wrapper, uiLanguage());
        }
        if (changes.dialogueLocale) config.dialogueLocale = changes.dialogueLocale.newValue;
        const locale = speechLanguage();
          void loadDialogue(locale).then(applied => {
            if (!applied) return;
            quietAmbient();
            if (statusLine) {
              statusLine.template = getDialogue(statusLine.category);
              paintDialogue(statusLine);
            } else paintDialogue({ template: getDialogue(dialogueCategory) });
            if (locale === 'en-US' && !english) reportSettings('英文台词载入失败，暂用中文。');
          });
        }
        if (changes.userHonorificMode) honorificMode = readHonorificMode(changes.userHonorificMode.newValue);
        if (changes.customHonorific) honorificName = readHonorificName(changes.customHonorific.newValue);
        if (changes.agyBridgeState || changes.syncInteraction || changes.userHonorificMode || changes.customHonorific) paintDialogue();
        if (changes.syncAgyUsage) syncAgyUsage = changes.syncAgyUsage.newValue !== false;
        if (changes.showAgyQuotaInCompact) showAgyQuotaInCompact = changes.showAgyQuotaInCompact.newValue === true;
        if (changes.quotaDisplay) { quotaDisplay = changes.quotaDisplay.newValue === 'used' ? 'used' : 'remaining'; paintQuota(latestTrackerSnapshot); }
        if (changes.quotaView) quotaView = changes.quotaView.newValue === 'compact' ? 'compact' : 'classic';
        if (changes.character || changes.onlineCharacterPacks || changes.syncCharacter || changes.agyBridgeState) paintFrame();
        if (changes.soundEnabled !== undefined) {
          soundEnabled = !!changes.soundEnabled.newValue;
          if (!soundEnabled) stopSound();
          else interactionAudio.configure(true);
        }
        if (changes.widgetScale) {
          widgetScale = changes.widgetScale.newValue;
          spriteImg.style.width = `${widgetScale}px`;
        }
        if (changes.ambientChatter) configureChatter(changes.ambientChatter.newValue === true);
        if (changes.bubbleVisible || changes.enabled || changes.petDisplayMode || isHiddenByDesktopPriority()) quietAmbient();
        if (changes.bubbleVisible !== undefined) {
          bubbleVisible = !!changes.bubbleVisible.newValue;
        }
        if (changes.enabled !== undefined) {
          widgetEnabled = changes.enabled.newValue !== false;
        }
        if (changes.widgetPos && changes.widgetPos.newValue == null) {
          wrapper.style.setProperty('left', 'auto', 'important');
          wrapper.style.setProperty('top', 'auto', 'important');
          wrapper.style.setProperty('right', '32px', 'important');
          wrapper.style.setProperty('bottom', '32px', 'important');
          wrapper.dataset.facing = 'right';
        } else if (changes.widgetPos && !pointer && Number.isFinite(changes.widgetPos.newValue?.x) && Number.isFinite(changes.widgetPos.newValue?.y)) {
          placeWidget(changes.widgetPos.newValue);
        }
        updateVisibilityAndBridgeUI();
        if (changes.agyBridgeState || changes.bubbleVisible) syncAgyTalk();
        if (settingsOpen && changes.wallpaperOpacity && shadow.activeElement !== opacitySlider) renderOpacity(changes.wallpaperOpacity.newValue);
        if (settingsOpen && changes.wallpaperBlur && shadow.activeElement !== blurSlider) renderBlur(changes.wallpaperBlur.newValue);
        if (settingsOpen && (settingsKeys.some(key => !['agyBridgeState', 'wallpaperOpacity', 'wallpaperBlur'].includes(key) && changes[key]) ||
            changes.onlineCharacterPacks || (changes.agyBridgeState &&
            appearanceOf(changes.agyBridgeState.oldValue) !== appearanceOf(changes.agyBridgeState.newValue)))) syncSettingsUI();
      }
    });

    updateVisibilityAndBridgeUI();
    syncAgyTalk();
    const initialPet = wrapper.getBoundingClientRect();
    wrapper.dataset.facing = 'right';
    if (initialPet.width) faceViewport(initialPet.left + initialPet.width / 2, 0);
    else if (Number.isFinite(config.widgetPos?.x)) faceViewport(config.widgetPos.x + widgetScale / 2, 0);
    wrapper.dataset.ready = 'true';
    console.log('[Catstella] 桌宠挂件注入完毕，Stella 已就位🐾');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initWidget().catch((e) => console.error('[Catstella] 桌宠挂件初始化失败:', e));
    });
  } else {
    initWidget().catch((e) => console.error('[Catstella] 桌宠挂件初始化失败:', e));
  }
})();
