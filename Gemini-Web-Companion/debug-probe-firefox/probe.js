// 星语探针FF · 只读诊断探针 (Firefox 适配版 v0.3.0)
// 基线：debug-probe/probe.js v0.2.0（thinking pill / upload preview / edit mode / 壁纸时间线）
// 新增：性能监听层（帧间隙 jank / 长任务 / DOM 变更风暴 / 输入标记）—— 针对 Firefox 卡顿排查。
// 设计红线：绝不修改页面、绝不发送消息、绝不触发交互事件；只读取并把快照回传本机收集器（127.0.0.1:17877）。
// DOM 采样可用 localStorage.setItem('kg-probe-ff-dom-sample','0') 关闭（性能监听不受影响）。
(() => {
  if (window.__KG_PROBE_FF_ACTIVE__) return;
  window.__KG_PROBE_FF_ACTIVE__ = true;

  const FLUSH_MS = 2000;
  const MAX_BUFFER = 400;
  const buffer = [];
  let seq = 0;
  const DOM_SAMPLE = localStorage.getItem('kg-probe-ff-dom-sample') !== '0';

  const now = () => Date.now();

  // ---------- 命名空间兼容（Firefox 同时提供 chrome/browser；Chrome 仅 chrome） ----------
  const rt = (typeof chrome !== 'undefined' && chrome && chrome.runtime) ||
             (typeof browser !== 'undefined' && browser && browser.runtime) || null;

  // ---------- 环境快照 ----------
  const env = () => ({
    url: location.pathname,
    vis: document.visibilityState,
    skin: document.documentElement.classList.contains('kimino-dream-active'),
    dom: document.getElementsByTagName('*').length,
    sheets: document.styleSheets.length,
    kg: {
      thinking: document.querySelectorAll('[data-kg="thinking"]').length,
      card: document.querySelectorAll('[data-kg="card"]').length,
      composer: document.querySelectorAll('[data-kg="composer"]').length,
    },
  });

  const push = (record) => {
    if (buffer.length >= MAX_BUFFER) buffer.shift();
    buffer.push({ seq: ++seq, ts: now(), ...env(), ...record });
  };

  const sig = (arr) => JSON.stringify(arr.map((x) => [x.tag, x.cls, x.bg, x.bi, x.bf, x.rc])).slice(0, 4000);
  const lastSigs = new Map();

  // ---------- 1) 思维链药丸采样（与 v0.2.0 保持一致，便于跨浏览器对比） ----------
  const pick = (el) => {
    try {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        cls: String(el.className || '').slice(0, 120),
        kg: el.getAttribute && el.getAttribute('data-kg'),
        bg: cs.backgroundColor,
        bi: cs.backgroundImage !== 'none' ? cs.backgroundImage.slice(0, 60) : '',
        bf: cs.backdropFilter !== 'none' ? cs.backdropFilter.slice(0, 30) : '',
        br: cs.borderRadius,
        ov: cs.overflow,
        dp: cs.display,
        op: cs.opacity,
        co: cs.color.slice(0, 28),
        rc: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
        tx: el.children.length === 0 ? (el.textContent || '').trim().slice(0, 60) : '',
      };
    } catch (e) { return null; }
  };
  const tree = (root, maxDepth = 8, maxNodes = 60) => {
    const out = [];
    const walk = (el, d) => {
      if (d > maxDepth || out.length >= maxNodes) return;
      const p = pick(el);
      if (p) out.push({ d, ...p });
      [...el.children].forEach((c) => walk(c, d + 1));
    };
    walk(root, 0);
    return out;
  };
  const parents = (el, n = 5) => {
    const out = [];
    let cur = el.parentElement;
    for (let i = 0; cur && i < n; i++) {
      const p = pick(cur);
      if (p) out.push({ lv: i, ...p });
      cur = cur.parentElement;
    }
    return out;
  };

  if (DOM_SAMPLE) {
    let thinkingSeen = false;
    setInterval(() => {
      const tc = document.querySelector('.thinking-container');
      if (!tc) { thinkingSeen = false; return; }
      const treeArr = tree(tc, 9, 70);
      const parentsArr = parents(tc, 6);
      const key = sig(treeArr) + '|' + sig(parentsArr);
      if (!thinkingSeen || lastSigs.get('thinking') !== key) {
        thinkingSeen = true;
        lastSigs.set('thinking', key);
        push({ kind: 'thinking', tree: treeArr, parents: parentsArr });
      }
    }, 300);

    // ---------- 2) 上传预览卡采样 ----------
    let uploadSig = '';
    setInterval(() => {
      const host = document.querySelector('uploader-file-preview');
      if (!host) { uploadSig = ''; return; }
      const treeArr = tree(host, 9, 70);
      const parentsArr = parents(host, 5);
      const key = sig(treeArr);
      if (uploadSig !== key) {
        uploadSig = key;
        push({ kind: 'upload', tree: treeArr, parents: parentsArr });
      }
    }, 400);

    // ---------- 3) 编辑态采样 ----------
    let editSig = '';
    setInterval(() => {
      const form = document.querySelector('.edit-form.rich-edit-form');
      const btnArea = document.querySelector('.edit-button-area');
      if (!form && !btnArea) { editSig = ''; return; }
      const treeArr = [...(form ? tree(form, 6, 40) : []), ...(btnArea ? tree(btnArea, 5, 30) : [])];
      const key = sig(treeArr);
      if (editSig !== key) {
        editSig = key;
        push({ kind: 'edit', tree: treeArr });
      }
    }, 500);
  }

  // ---------- 4) 壁纸时间线（沿用 v0.2.0 指纹法，不落 data URL 原文） ----------
  const wpFingerprint = (s) => {
    if (!s || s.length < 64) return String(s || '').slice(0, 30);
    return 'len' + s.length + ':' + s.charCodeAt(64) + ',' + s.charCodeAt(Math.floor(s.length / 3)) + ',' + s.charCodeAt(Math.floor(s.length * 2 / 3)) + ',' + s.charCodeAt(s.length - 64);
  };
  let wpHooked = false;
  const ensureWpHook = () => {
    if (wpHooked) return;
    const wp = document.getElementById('kimino-dream-wallpaper');
    if (!wp) return;
    wpHooked = true;
    const rec = (ev, detail = {}) => push({ kind: 'wallpaper', ev, ...detail });
    rec('hook', { fp: wpFingerprint(wp.style.backgroundImage), stage: !!wp.__kgWallpaperStage });
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.attributeName === 'style') {
          const bi = wp.style.backgroundImage || '';
          rec('commit', { fp: wpFingerprint(bi), hasStage: !!wp.__kgWallpaperStage });
        }
      }
    }).observe(wp, { attributes: true, attributeFilter: ['style'] });
    new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeType === 1 && n.classList && n.classList.contains('kimino-wallpaper-incoming')) rec('xfade-start', { fp: wpFingerprint(n.style.backgroundImage || '') });
        }
        for (const n of m.removedNodes) {
          if (n.nodeType === 1 && n.classList && n.classList.contains('kimino-wallpaper-incoming')) rec('xfade-end', {});
        }
      }
    }).observe(wp, { childList: true });
  };
  let lastFrame = 0;
  const resetFrameClock = () => { lastFrame = 0; };
  setInterval(ensureWpHook, 700);
  document.addEventListener('visibilitychange', () => { resetFrameClock(); push({ kind: 'wallpaper', ev: 'visibility', vis: document.visibilityState }); }, true);
  window.addEventListener('focus', () => { resetFrameClock(); push({ kind: 'wallpaper', ev: 'focus', vis: document.visibilityState }); }, true);
  window.addEventListener('blur', () => push({ kind: 'wallpaper', ev: 'blur', vis: document.visibilityState }), true);

  // ---------- 5) 性能监听：帧间隙 jank（rAF 时间戳差；后台标签 rAF 自动暂停） ----------
  let frameCount = 0;
  let jankCount = 0;
  let worstGap = 0;
  let lastJankPushAt = 0;
  const mutSnapshot = () => ({ add: mutAdd, rem: mutRem, attr: mutAttr });
  const tick = (t) => {
    if (lastFrame) {
      const gap = t - lastFrame;
      frameCount++;
      if (gap > 50) { // 60Hz 丢了 3+ 帧
        jankCount++;
        if (gap > worstGap) worstGap = gap;
        if (gap > 100 && now() - lastJankPushAt > 1000) {
          lastJankPushAt = now();
          push({ kind: 'jank', gap: Math.round(gap), mut: mutSnapshot(), path: location.pathname });
        }
      }
    }
    lastFrame = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  // ---------- 6) 性能监听：DOM 变更风暴计数（只计数不读取，O(n) 常数极小） ----------
  let mutAdd = 0;
  let mutRem = 0;
  let mutAttr = 0;
  const mutSeries = []; // 每秒一格，滚动 8 格，flush 时随 perf 记录
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes') { mutAttr++; continue; }
      mutAdd += m.addedNodes.length;
      mutRem += m.removedNodes.length;
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  setInterval(() => {
    mutSeries.push({ add: mutAdd, rem: mutRem, attr: mutAttr });
    if (mutSeries.length > 8) mutSeries.shift();
  }, 1000);

  // ---------- 7) 性能监听：长任务 / 长动画帧 / 输入延迟（逐个 feature-detect，Firefox 未支持即跳过） ----------
  const tryObserve = (type, cb, opts) => {
    try {
      const o = new PerformanceObserver((list) => cb(list.getEntries()));
      o.observe(opts || { type: type, buffered: false });
      return true;
    } catch (e) { return false; }
  };
  let ltWorst = 0;
  const ltOk = tryObserve('longtask', (entries) => {
    for (const e of entries) {
      if (e.duration > ltWorst) ltWorst = Math.round(e.duration);
      if (e.duration > 80) push({ kind: 'longtask', dur: Math.round(e.duration), at: Math.round(e.startTime), name: e.name || '' });
    }
  });
  const loafOk = tryObserve('long-animation-frame', (entries) => {
    for (const e of entries) {
      if (e.duration > 80) push({ kind: 'loaf', dur: Math.round(e.duration), at: Math.round(e.startTime), styleDur: Math.round(e.styleLayoutDuration || 0) });
    }
  });
  const evtOk = tryObserve('event', (entries) => {
    for (const e of entries) {
      if (e.duration > 100 && e.processingStart) {
        push({ kind: 'inputdelay', dur: Math.round(e.duration), delay: Math.round(e.processingStart - e.startTime), at: Math.round(e.startTime) });
      }
    }
  });

  // ---------- 8) 性能监听：输入标记（passive 只读，绝不 preventDefault；500ms 节流） ----------
  let lastMarkAt = {};
  const mark = (m) => {
    const t = now();
    if (lastMarkAt[m] && t - lastMarkAt[m] < 500) return;
    lastMarkAt[m] = t;
    push({ kind: 'marker', m: m, mut: mutSnapshot() });
  };
  window.addEventListener('scroll', () => mark('scroll'), { passive: true, capture: true });
  document.addEventListener('pointerdown', () => mark('pointerdown'), true);
  document.addEventListener('keydown', () => mark('keydown'), true);

  // ---------- 启动记录 ----------
  push({
    kind: 'boot',
    ua: navigator.userAgent.slice(0, 140),
    dpr: devicePixelRatio,
    cores: navigator.hardwareConcurrency,
    domSample: DOM_SAMPLE,
    obs: { longtask: ltOk, loaf: loafOk, eventTiming: evtOk },
  });

  // ---------- 回传：background 优先；失败降级为内容脚本直连（收集器已开 CORS） ----------
  const COLLECTOR = 'http://127.0.0.1:17877/kg-probe';
  const sendViaBg = (batch) => new Promise((resolve) => {
    if (!rt || !rt.sendMessage) { resolve({ ok: false, err: 'no-runtime' }); return; }
    try {
      rt.sendMessage({ type: 'kg-probe-flush', batch }, (resp) => {
        const err = rt.lastError ? String(rt.lastError.message || rt.lastError) : null;
        resolve({ ok: !!resp && resp.ok, err: err || (!resp || !resp.ok ? 'no-response' : null) });
      });
    } catch (e) { resolve({ ok: false, err: String(e) }); }
  });
  const sendDirect = (batch) => fetch(COLLECTOR, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' }, // 简单请求：跳过 CORS 预检
    body: JSON.stringify({ probe: 'kg-probe-firefox', v: 3, via: 'cs-fallback', at: new Date().toISOString(), records: batch }),
    keepalive: true,
  }).then((r) => ({ ok: r.ok, via: 'cs-fallback' })).catch((e) => ({ ok: false, err: String(e), via: 'cs-fallback' }));

  let bgFailStreak = 0;
  let warnShown = false;
  let flushSeq = 0;
  const flush = async () => {
    if (!buffer.length) { return; }
    const batch = buffer.splice(0, buffer.length);
    let res = await sendViaBg(batch);
    if (res.ok) {
      bgFailStreak = 0;
    } else {
      bgFailStreak++;
      res = await sendDirect(batch);
    }
    if (!res.ok && bgFailStreak >= 3 && !warnShown) {
      warnShown = true;
      console.warn('[星语探针FF] 回传失败×3（失败批次已丢弃）：请检查 1) 收集器是否已启动 node collector.cjs  2) 站点权限（工具栏探针按钮一键授权）。后续采样继续累积。');
    }
    // 每 10 次 flush 补一条心跳 + perf 汇总（保持收集器端可观测活性）
    if (++flushSeq % 10 === 0) {
      push({
        kind: 'perf',
        frames: frameCount, jank: jankCount, worstGap: Math.round(worstGap),
        ltWorst: ltWorst, mutSeries: mutSeries.slice(),
        mutTotals: { add: mutAdd, rem: mutRem, attr: mutAttr },
      });
      frameCount = 0; jankCount = 0; worstGap = 0; ltWorst = 0;
    }
  };
  setInterval(flush, FLUSH_MS);
  window.addEventListener('pagehide', () => { try { flush(); } catch (e) {} });

  // 探针间通信（popup 用）：仅报告自身状态，无任何页面操作
  if (rt && rt.onMessage && rt.onMessage.addListener) {
    rt.onMessage.addListener((msg, _s, sendResponse) => {
      if (msg && msg.type === 'kg-probe-ping') {
        sendResponse({ alive: true, probe: 'kg-probe-firefox', seq: seq, bufferLen: buffer.length });
      }
      return false;
    });
  }

  console.log('[星语探针FF] 只读诊断已启动（DOM采样' + (DOM_SAMPLE ? '开' : '关') + ' · jank/mutation/longtask → 127.0.0.1:17877）');
})();
