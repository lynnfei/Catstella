// Catstella · Dream Skin —— 增量表面标注 (JS 结构标注 + 常驻 CSS 渲染)
// 架构：不再让 CSS 猜 Google 的类名（A/B 分流导致类名随会话漂移），
// 而是由本引擎按产品级语义锚点（user-query / model-response / rich-textarea /
// bard-sidenav 等，比类名稳定一个数量级）定位表面，向上爬到真正绘制背景的
// 视觉容器后打上 data-kg 标记；skin.css 只认 [data-kg="..."]。
// 任何一处标注失败 → 该表面保持 Google 原生暗色（优雅降级，永远可读）。
(() => {
  if (window.__KIMINO_SKIN_READY__) return;
  window.__KIMINO_SKIN_READY__ = true;

  const api = window.KIMINO_API || {
    available: false,
    getURL: (p) => p,
    storageGet: async () => ({}),
    onChanged: () => {}
  };

  let wallpaperEl = null;
  let wallpaperController = null;
  let movieId = '', movieFrame = null;
  function syncMovie() {
    const wanted = skinCurrentlyEnabled && movieId;
    if (movieFrame && (!wanted || movieFrame.dataset.videoId !== wanted ||
        !movieFrame.isConnected || movieFrame.parentNode !== wallpaperEl)) {
      movieFrame.remove();
      movieFrame = null;
    }
    if (!wanted || movieFrame || !wallpaperEl?.isConnected || document.hidden) return;
    // Never expose a video Blob or its local path to the Gemini document.
    const frame = document.createElement('iframe');
    frame.className = 'kg-video-frame';
    frame.dataset.videoId = wanted;
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.src = api.getURL('content/video-player.html') + '#' + wanted;
    wallpaperEl.appendChild(frame);
    movieFrame = frame;
  }
  let wallpaperTransition = 'fade';
  let usingDesktopWallpaper = false;
  let baseLayer = null;
  let wallpaperSrc = null; // 自定义或同步壁纸 dataURL，或 null（用默认）
  let skinCurrentlyEnabled = false;
  let currentSkinOpacity = 0.88;
  let opacityRevision = 0;
  let blurRevision = 0;
  let fixedFade = null;

  const isGeckoEngine = () => document.documentElement?.dataset?.kgEngine === 'gecko' ||
    (/\bGecko\/\d/i.test(navigator.userAgent || '') && !/AppleWebKit|Chrome/i.test(navigator.userAgent || '')) ||
    (typeof CSS !== 'undefined' && !!CSS.supports?.('-moz-appearance', 'none') && !/AppleWebKit|Chrome/i.test(navigator.userAgent || ''));
  const syncHomeState = () => {
    const root = document.documentElement;
    if (!root) return;
    const isHome = skinCurrentlyEnabled && !document.querySelector('user-query, model-response');
    if (root.hasAttribute('data-kg-home') !== isHome) root.toggleAttribute('data-kg-home', isHome);
  };
  const getWallpaperUrl = () => wallpaperSrc || api.getURL('assets/wallpapers/gemini-sheet.webp');
  let lastAppliedOpacity = '';
  const setWallpaperOpacity = opacity => {
    if (usingDesktopWallpaper) return;
    ++opacityRevision;
    currentSkinOpacity = typeof opacity === 'number' ? opacity : 0.88;
    if (!wallpaperEl || !skinCurrentlyEnabled) return;
    const next = String(currentSkinOpacity);
    if (lastAppliedOpacity !== next || wallpaperEl.style.opacity !== next) {
      lastAppliedOpacity = next;
      wallpaperEl.style.opacity = next;
      fixedFade?.syncWallpaper(wallpaperEl, currentSkinOpacity);
    }
  };
  window.KiminoPreviewWallpaperOpacity = setWallpaperOpacity;
  let lastAppliedBlur = null;
  const setWallpaperBlur = blur => {
    ++blurRevision;
    const radius = Number.isFinite(blur) ? Math.max(0, Math.min(24, blur)) : 0;
    if (radius === lastAppliedBlur) return;
    lastAppliedBlur = radius;
    const root = document.documentElement;
    if (radius > 0) {
      root.style.setProperty('--kg-wallpaper-filter', `blur(${radius}px)`);
      root.setAttribute('data-kg-wallpaper-blurred', '');
    } else {
      root.style.removeProperty('--kg-wallpaper-filter');
      root.removeAttribute('data-kg-wallpaper-blurred');
    }
  };
  window.KiminoPreviewWallpaperBlur = setWallpaperBlur;

  const applySkin = (enabled = true, opacity = 0.88) => {
    skinCurrentlyEnabled = !!enabled;
    currentSkinOpacity = typeof opacity === 'number' ? opacity : 0.88;
    try {
      if (enabled) {
        if (!fixedFade && window.KiminoFixedFade) fixedFade = new window.KiminoFixedFade(scheduleGeometry);
        const mountRoot = document.documentElement || document.body;
        // 基底层：全窗基底色（z -100000，位于壁纸之下；body 保持透明不遮挡）
        if (!baseLayer || !baseLayer.isConnected) {
          baseLayer = document.getElementById('kimino-base-layer') || document.createElement('div');
          baseLayer.id = 'kimino-base-layer';
          baseLayer.setAttribute('aria-hidden', 'true');
          if (!baseLayer.isConnected && mountRoot) mountRoot.appendChild(baseLayer);
        }
        baseLayer.style.display = 'block';

        const imgUrl = getWallpaperUrl();
        if (!wallpaperEl || !wallpaperEl.isConnected) {
          wallpaperController?.stop();
          wallpaperEl = document.getElementById('kimino-dream-wallpaper') || document.createElement('div');
          wallpaperEl.id = 'kimino-dream-wallpaper';
          wallpaperEl.__kgSrc = '';
          if (!wallpaperEl.isConnected && mountRoot) mountRoot.appendChild(wallpaperEl);
          wallpaperController = window.KiminoWallpaper ? new window.KiminoWallpaper(wallpaperEl, () => {
            fixedFade?.syncWallpaper(wallpaperEl, currentSkinOpacity);
            scheduleGeometry();
          }) : null;
        }
        if (isGeckoEngine() && !document.documentElement.hasAttribute('data-kg-engine')) {
          document.documentElement.setAttribute('data-kg-engine', 'gecko');
        }
        syncMovie();
        if (wallpaperController) {
          const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          void wallpaperController.setSource(imgUrl, (movieId || reduced || isGeckoEngine()) ? 'none' : wallpaperTransition);
        } else if (wallpaperEl.__kgSrc !== imgUrl) {
          wallpaperEl.__kgSrc = imgUrl;
          wallpaperEl.style.backgroundImage = `linear-gradient(rgba(20, 15, 35, 0.38), rgba(20, 15, 35, 0.62)), url("${imgUrl}")`;
        }
        wallpaperEl.style.opacity = currentSkinOpacity.toString();
        wallpaperEl.style.display = 'block';
        fixedFade?.syncWallpaper(wallpaperEl, currentSkinOpacity);
        if (!document.documentElement.classList.contains('kimino-dream-active')) {
          document.documentElement.classList.add('kimino-dream-active');
        }
        startSkin();
      } else {
        stopSkin();
        syncMovie();
        wallpaperController?.stop();
        if (wallpaperEl) {
          wallpaperEl.style.display = 'none';
        }
        if (baseLayer) {
          baseLayer.style.display = 'none';
        }
        document.documentElement.classList.remove('kimino-dream-active');
        syncHomeState();
        resetManagedStyles();
      }
    } catch (e) {
      console.warn('[Catstella] 皮肤应用异常:', e);
    }
  };

  // 画廊清单（构建期生成 assets/manifest.json；skin 侧用于解析内置壁纸 id → src）
  let kgManifestPromise = null;
  const loadGalleryManifest = () => {
    if (!kgManifestPromise) {
      kgManifestPromise = fetch(api.getURL('assets/manifest.json'))
        .then((r) => r.json())
        .catch(() => ({ wallpapers: [], characters: [] }));
    }
    return kgManifestPromise;
  };

  let configRevision = 0;
  let chatRevision = 0, chatReady = false;
  const chatKeys = ['chatTint','chatOpacity','replyOpacity','syncChatStyle','agyBridgeState'];
  const chatConfig = {};
  const readChatStyle = config => {
    const desktop = config.agyBridgeState?.desktop?.chatAppearance;
    if (config.syncChatStyle === true && config.agyBridgeState?.online === true && desktop &&
        /^#[0-9a-f]{6}$/i.test(desktop.tint || '') && Number.isFinite(desktop.opacity) && Number.isFinite(desktop.reply)) {
      return { tint:desktop.tint, opacity:desktop.opacity, reply:desktop.reply, following:true };
    }
    return { tint:config.chatTint, opacity:config.chatOpacity, reply:config.replyOpacity, following:false };
  };
  window.KiminoReadChatStyle = readChatStyle;
  window.KiminoDefaultChatOpacity = 58;
  const applyChatConfig = () => {
    const {tint,opacity,reply} = readChatStyle(chatConfig);
    paintChatStyle(tint,opacity,reply);
  };
  let lastChatStyleSig = '';
  const paintChatStyle = (tint, opacity, reply) => {
    if (typeof opacity === 'string' && opacity.trim()) opacity = Number(opacity);
    if (typeof reply === 'string' && reply.trim()) reply = Number(reply);
    const replyCustom = Number.isFinite(reply);
    const custom = /^#[0-9a-f]{6}$/i.test(tint || '') || Number.isFinite(opacity) || replyCustom;
    const hex = /^#[0-9a-f]{6}$/i.test(tint || '') ? tint.slice(1) : '181224';
    const rgb = [0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)).join(',');
    const chatAlpha = (Number.isFinite(opacity) ? Math.max(0,Math.min(100,opacity)) : window.KiminoDefaultChatOpacity)/100;
    const chatReply = replyCustom ? Math.max(0,Math.min(100,reply)) : null;
    const replyVal = String(chatReply === null ? chatAlpha : chatReply/100);
    const sig = `${custom}|${rgb}|${chatAlpha}|${replyVal}`;
    if (sig === lastChatStyleSig) return;
    lastChatStyleSig = sig;
    const root = document.documentElement;
    root.toggleAttribute('data-kg-chat-custom', custom);
    root.style.setProperty('--kg-chat-rgb', rgb);
    root.style.setProperty('--kg-chat-alpha', String(chatAlpha));
    root.style.setProperty('--kg-reply-alpha', replyVal);
  };
  window.KiminoPreviewChatStyle = (...values) => {
    ++chatRevision;
    paintChatStyle(...values);
  };
  const loadAndApply = async () => {
    const revision = ++configRevision;
    const previousOpacityRevision = opacityRevision;
    const previousBlurRevision = blurRevision;
    const previousChatRevision = chatRevision;
    const res = await api.storageGet([
      'skinStyle', 'skinEnabled', 'webSharedGlass', 'webContentVisibility', 'wallpaperOpacity', 'wallpaperBlur', 'wallpaperId', 'customWallpapers', 'customWallpaper',
      'syncWallpaper', 'agyBridgeState', 'agySyncedWallpaper', 'onlinePalette',
      'webWallpaperSlideshow','webWallpaperInterval','webWallpaperCycle','webWallpaperFit','webWallpaperTransition',...chatKeys.filter(key=>key!=='agyBridgeState')
    ]);
    const style = window.KiminoSkinStyle?.read(res) ?? (res?.skinEnabled === false ? 'native' : 'glass');
    if (!chatReady) {
      chatReady = true;
      for (const key of chatKeys) if (!Object.hasOwn(chatConfig,key)) chatConfig[key] = res[key];
      if (previousChatRevision === chatRevision) applyChatConfig();
    }
    const isEnabled = style !== 'native';
    const opacity = res && typeof res.wallpaperOpacity === 'number' ? res.wallpaperOpacity : 0.88;

    let src = null, nextMovie = '';
    // 双端壁纸同步模式：启用同步且存在桌面端同步壁纸时优先应用桌面壁纸（支持轮播自动跟进）
    const usingDesktop = res?.syncWallpaper !== false && !!res?.agySyncedWallpaper?.dataUrl;
    if (usingDesktop) {
      src = res.agySyncedWallpaper.dataUrl;
    }

    // 独立模式或尚未与桌面端首次握手：解析 Web 本地画廊壁纸
    if (!src) {
      const configured = window.KiminoWallpaperSettings?.id(res) || res?.wallpaperId || '';
      const wid = configured === 'gemini-sheet' ? 'gemini-character-sheet-v1' : configured;
      if (wid.startsWith('custom:')) {
        const c = ((res && res.customWallpapers) || []).find((x) => x.id === wid);
        if (c) src = c.dataUrl;
        if (c?.kind === 'video' && /^custom:video-[0-9a-f-]{36}$/.test(wid)) nextMovie = wid;
      } else if (wid) {
        try {
          const man = await loadGalleryManifest();
          const w = (man.wallpapers || []).find((x) => x.id === wid);
          if (w) src = api.getURL(w.src);
        } catch (e) {}
      }
      if (!src && res && res.customWallpaper) src = res.customWallpaper; // 旧版单图迁移兜底
    }

    if (revision !== configRevision) return; // A slow gallery lookup cannot undo a newer toggle.
    const palette = res?.onlinePalette;
    const root = document.documentElement;
    if (style === 'solid') root.dataset.kiminoStyle = style;
    else delete root.dataset.kiminoStyle;
    if (isEnabled && ['pink', 'ocean', 'onyx'].includes(palette)) root.dataset.kiminoPalette = palette;
    else delete root.dataset.kiminoPalette;
    const desktop = usingDesktop ? res.agyBridgeState?.desktop : null;
    usingDesktopWallpaper = usingDesktop;
    wallpaperTransition = (usingDesktop ? desktop?.wallpaperTransition : res?.webWallpaperTransition) === 'none' ? 'none' : 'fade';
    const fit = (usingDesktop ? desktop?.wallpaperFit : res?.webWallpaperFit) === 'contain' ? 'contain' : 'cover';
    if (root.style.getPropertyValue('--kg-wallpaper-fit') !== fit) root.style.setProperty('--kg-wallpaper-fit', fit);
    if (res?.webContentVisibility === true) {
      if (root.dataset.kgVirtualize !== 'true') root.dataset.kgVirtualize = 'true';
    } else if (root.dataset.kgVirtualize !== undefined) {
      delete root.dataset.kgVirtualize;
    }
    const previousGlass = root.dataset.kgGlassMode;
    movieId = nextMovie;
    if (isEnabled && (movieId || res?.webSharedGlass)) root.dataset.kgGlassMode = movieId ? 'video' : 'shared';
    else delete root.dataset.kgGlassMode;
    wallpaperSrc = src; // null → getWallpaperUrl 回落默认
    if (usingDesktop || previousBlurRevision === blurRevision) setWallpaperBlur(usingDesktop ? 0 : res?.wallpaperBlur);
    const desktopOpacity = Number.isFinite(desktop?.opacity) ? Math.max(0,Math.min(1,desktop.opacity / 100)) : null;
    applySkin(isEnabled, desktopOpacity ?? (previousOpacityRevision === opacityRevision ? opacity : currentSkinOpacity));
    if (isEnabled && previousGlass !== root.dataset.kgGlassMode) scheduleGeometry();
  };

  // Surface discovery is incremental. CSS owns appearance, JS owns only geometry/semantics.
  const mark = (el, kind) => {
    if (el && el.getAttribute('data-kg') !== kind) el.setAttribute('data-kg', kind);
  };
  const scoped = (root, selector) => [
    ...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)
  ];
  // Scope the fallback to the input. A page shell or image editor can
  // also have a painted background and must never become the chat pill.
  const chatEditor = 'rich-textarea:not(.edit-rich-textarea, user-query *, model-response *, [role="dialog"] *)';
  const queryComposerTextarea = () =>
    document.querySelector('input-area-v2 ' + chatEditor) ||
    document.querySelector('input-container ' + chatEditor) ||
    document.querySelector(chatEditor);
  const composerSurface = editor => {
    const known = editor.closest('input-area-v2') || editor.closest('.input-area-container') ||
      editor.closest('.input-area') || editor.closest('.text-input-field');
    if (known) return known;
    // Only inspect unknown variants inside a verified composer boundary.
    const boundary = editor.closest('input-container');
    if (!boundary) return editor;
    for (let node = editor.parentElement; node && node !== boundary; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none') return node;
    }
    return editor;
  };
  const tagExpandButtons = (root) => {
    scoped(root, 'button, [role="button"]').forEach(button => {
      if (button.closest('bard-sidenav, [data-test-id="side-nav"]') ||
          !button.closest('user-query, model-response')) return;
      const label = button.getAttribute('aria-label') || button.textContent?.trim() || '';
      if (button.matches('.luminous-toggle-button, [aria-expanded]') ||
          /展开|收起|show more|read more|expand|collapse/i.test(label) ||
          /expand_more|expand_less|keyboard_arrow_down|keyboard_arrow_up/.test(button.querySelector('mat-icon')?.textContent || '')) {
        if (!button.hasAttribute('data-kg-expand-btn')) button.setAttribute('data-kg-expand-btn', 'true');
      }
    });
  };
  const answerContent = 'message-content, .message-content, structured-content, .structured-content, .markdown, response-footer, .response-footer';
  const annotate = (root = document) => {
    if (!skinCurrentlyEnabled || (root !== document && !root.isConnected)) return;
    scoped(root, 'user-query').forEach(uq => {
      mark(uq, 'query-root');
      const edit = uq.querySelector('.edit-form.rich-edit-form');
      let bubble = edit || uq.querySelector('.user-query-bubble-with-background');
      // Bounded semantic fallback for a different host class: inspect this query's
      // content shells only, never every element in the conversation/page.
      if (!bubble) {
        const content = uq.querySelector('user-query-content, .user-query-content') || uq;
        bubble = [...content.children].find(el => {
          const cs = getComputedStyle(el);
          return (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none') &&
            el.getBoundingClientRect().height > 16;
        });
      }
      if (bubble) mark(bubble, 'bubble');
    });
    scoped(root, 'model-response').forEach(mr => {
      mark(mr, 'card');
      const thoughts = [...mr.querySelectorAll('model-thoughts, .thought-container, .thought-box, .thinking-container, [data-test-id="thinking-process"]')];
      thoughts.forEach(node => {
        if (!node.closest('response-footer, .response-footer') && !thoughts.some(other => other !== node && other.contains(node))) mark(node, 'thinking');
      });
      const thinkingOnly = thoughts.length > 0 && ![...mr.querySelectorAll(answerContent)]
        .some(content => !content.closest('[data-kg="thinking"]'));
      if (mr.hasAttribute('data-kg-thinking-only') !== thinkingOnly) {
        mr.toggleAttribute('data-kg-thinking-only', thinkingOnly);
      }
    });
    for (const editor of scoped(root, chatEditor)) {
      mark(composerSurface(editor), 'composer');
    }
    // Notification live-region was the known dark box; never inspect every body descendant.
    scoped(root, 'aside[aria-label="Notifications"]').forEach(el => mark(el, 'ghost'));
    if (location.pathname === '/usage') {
      scoped(root, 'li').forEach(el => {
        if (!/重置时间|resets?/i.test(el.textContent) || !/当前用量|每周限额|usage|weekly/i.test(el.textContent)) return;
        mark(el, 'usage-card');
        let shell = el.parentElement;
        for (let depth = 0; shell && depth < 5 && shell.matches('ul, div, section'); depth++, shell = shell.parentElement) {
          // Require the shared usage surface, never an individual card or the app shell.
          if (shell.matches('section') || shell.matches('ul') || shell.querySelector('h1,h2')) {
            shell.setAttribute('data-kg-usage-shell', '');
          }
        }
      });
      scoped(root, 'section').forEach(el => {
        if (/AI Ultra/.test(el.textContent) && /升级|upgrade/i.test(el.textContent)) mark(el, 'usage-banner');
      });
    }
    tagExpandButtons(root);
  };

  // A single inherited value sizes existing and virtualized replies. Never hold references to
  // old cards or overwrite the host's inline styles. Height-only changes don't resize a column.
  let columnAnchor = null, navAnchor = null, columnObserver = null;
  let composerAnchor = null, chatAnchor = null, scrollerAnchor = null;
  const watchWidths = (column, nav, scroller) => {
    if (!window.ResizeObserver || (column === columnAnchor && nav === navAnchor && scroller === scrollerAnchor)) return;
    columnObserver?.disconnect();
    columnAnchor = column;
    navAnchor = nav;
    scrollerAnchor = scroller;
    const widths = new WeakMap();
    columnObserver = new ResizeObserver(entries => {
      for (const { target, contentRect } of entries) {
        const width = contentRect.width;
        if (widths.has(target) && widths.get(target) !== width) scheduleGeometry();
        widths.set(target, width);
      }
    });
    if (column) columnObserver.observe(column);
    if (nav) columnObserver.observe(nav);
    if (scroller) columnObserver.observe(scroller);
  };
  // Unknown layout wrappers can create a backdrop root too. Mark only the
  // common path from the scroller / input to the app, never the whole history.
  const glassPath = new Set();
  const syncGlassPath = (scroller, pill) => {
    const next = new Set();
    for (const surface of [scroller, pill]) {
      for (let node = surface?.parentElement; node && node !== document.body; node = node.parentElement) {
        if (node.matches('dialog, [role="dialog"], [role="menu"], [data-kg="card"], model-response, user-query')) break;
        if (node.matches('div, main, section, chat-window, chat-app-orchestrator, side-navigation-content')) next.add(node);
        if (node.matches('main')) break;
      }
    }
    for (const node of glassPath) {
      if (!next.has(node)) {
        node.removeAttribute('data-kg-glass-path');
        glassPath.delete(node);
      }
    }
    for (const node of next) {
      if (glassPath.has(node)) continue;
      node.setAttribute('data-kg-glass-path', '');
      glassPath.add(node);
    }
  };
  const updateGeometry = () => {
    if (!skinCurrentlyEnabled) return;
    // Resolve the painted input before clearing backgrounds on its ancestors.
    const uq = document.querySelector('user-query');
    const rt = queryComposerTextarea();
    const pill = rt?.closest('input-area-v2, [data-kg="composer"]') || (rt && composerSurface(rt));
    const nav = document.querySelector('bard-sidenav');
    composerAnchor = rt;
    chatAnchor = uq || document.querySelector('model-response');
    const scroller = chatAnchor?.closest('infinite-scroller, .chat-history');
    watchWidths(uq || pill, nav, isGeckoEngine() || document.documentElement.dataset.kgGlassMode ? scroller : null);
    syncGlassPath(scroller || chatAnchor, pill);
    if (pill) mark(pill, 'composer');
    const measured = uq ? uq.getBoundingClientRect().width : (pill ? pill.getBoundingClientRect().width + 48 : 720);
    const width = measured >= 480 && measured <= 880 ? Math.round(measured) : 720;
    updatePaneGeometry(nav, scroller);
    setStyleVar(document.documentElement, '--kg-column-width', width + 'px');
    syncHomeState();
    fixedFade?.update(wallpaperEl, currentSkinOpacity, rt);
  };
  const updatePaneGeometry = (nav, scroller) => {
    if (!wallpaperEl || !skinCurrentlyEnabled) return;
    const left = Math.max(0, Math.round(nav ? nav.getBoundingClientRect().right : 0));
    // Align the single fixed glass layer with the chat pane, including split view.
    if (isGeckoEngine() || document.documentElement.dataset.kgGlassMode) {
      const bounds = scroller?.getBoundingClientRect();
      const center = bounds ? (bounds.left + bounds.right) / 2 : (window.innerWidth + left) / 2;
      setStyleVar(wallpaperEl, '--kg-chat-center', Math.round(center - left) + 'px');
      setStyleVar(wallpaperEl, '--kg-chat-span', Math.round(bounds?.width || window.innerWidth - left) + 'px');
    }
    const values = { left: left + 'px', top: '0px', width: Math.max(240, window.innerWidth - left) + 'px', height: window.innerHeight + 'px', right: 'auto', bottom: 'auto', 'border-radius': '22px', 'box-shadow': 'inset 0 0 0 1px rgba(174, 142, 218, 0.14)' };
    for (const [key, value] of Object.entries(values)) {
      if (wallpaperEl.style.getPropertyValue(key) !== value) wallpaperEl.style.setProperty(key, value, 'important');
    }
  };

  let annotateTimer = null;
  let animGateUntil = 0;
  const dirtyRoots = new Set();
  const schedule = (root = document) => {
    if (!skinCurrentlyEnabled) return;
    if (root === document) { dirtyRoots.clear(); dirtyRoots.add(document); }
    else if (!dirtyRoots.has(document)) dirtyRoots.add(root);
    if (annotateTimer !== null) return;
    annotateTimer = setTimeout(flushAnnotations, 60);
  };
  const flushAnnotations = () => {
    annotateTimer = null;
    if (!skinCurrentlyEnabled) { dirtyRoots.clear(); return; }
    const wait = animGateUntil - performance.now();
    if (wait > 0) { annotateTimer = setTimeout(flushAnnotations, wait + 16); return; }
    document.documentElement.toggleAttribute('data-kg-usage-page', location.pathname === '/usage');
    for (const root of dirtyRoots) {
      let parent = root.parentNode;
      while (parent && !dirtyRoots.has(parent)) parent = parent.parentNode;
      if (!parent) annotate(root);
    }
    dirtyRoots.clear();
  };
  const enterAnimGate = (button) => {
    if (!skinCurrentlyEnabled) return;
    // Defer measurement only. Never disable a stylesheet, flip a root class or remove blur.
    animGateUntil = performance.now() + 400;
    schedule(button.closest('user-query, model-response') || button);
  };
  const toastSelector = 'mat-snack-bar-container, snack-bar, [role="status"], [role="alert"]';
  const copiedPrompt = /^(?:已复制提示(?:词)?|已複製提示(?:詞)?|prompt copied(?: to clipboard)?)[。.!！]?(?:\s*(?:发起新对话|發起新對話|start new chat|start a new chat))?$/i;
  let copyAnchor, copyAt = -Infinity, activeToast;
  const placeCopyToast = () => {
    if (!activeToast?.isConnected) { activeToast = null; return; }
    const { width, height } = activeToast.getBoundingClientRect();
    const anchor = copyAnchor?.isConnected && performance.now() - copyAt < 5000 ? copyAnchor.getBoundingClientRect() : null;
    const composer = document.querySelector('input-container, input-area-v2')?.getBoundingClientRect();
    const limit = (value, end) => Math.max(8, Math.min(value, end - 8));
    const near = anchor && anchor.bottom > 0 && anchor.top < innerHeight;
    const center = near ? (anchor.left + anchor.right) / 2 : innerWidth / 2;
    const fallback = composer?.top > height + 16 && composer.top < innerHeight ? composer.top - height - 12 : innerHeight - height - 20;
    const y = near && anchor.top >= height + 16 ? anchor.top - height - 8
      : near && anchor.bottom + height + 16 < innerHeight ? anchor.bottom + 8 : fallback;
    activeToast.style.setProperty('--kg-toast-left', limit(center - width / 2, innerWidth - width) + 'px');
    activeToast.style.setProperty('--kg-toast-top', limit(y, innerHeight - height) + 'px');
    activeToast.setAttribute('data-kg-copy-toast', '');
  };
  const findCopyToast = node => {
    const candidates = new Set([node.closest(toastSelector), ...node.querySelectorAll(toastSelector)]);
    for (const candidate of candidates) {
      if (!candidate || !copiedPrompt.test(candidate.textContent.trim().replace(/\s+/g, ' '))) continue;
      activeToast?.removeAttribute('data-kg-copy-toast');
      activeToast = candidate.closest('mat-snack-bar-container, snack-bar') || candidate;
      placeCopyToast();
      break;
    }
  };
  const atPanelSelector = '#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel';
  let activeAtPane = null, atResizeObserver = null, atObservedComp = null, atRaf = 0;
  const setStyleVar = (el, name, value) => {
    if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
  };
  const clearAtMentionsPlacement = (pane = activeAtPane) => {
    if (atRaf) {
      cancelAnimationFrame(atRaf);
      atRaf = 0;
    }
    if (atResizeObserver) {
      atResizeObserver.disconnect();
      atObservedComp = null;
    }
    if (pane) {
      pane.removeAttribute('data-kg-at-placement');
      pane.style.removeProperty('--kg-at-left');
      pane.style.removeProperty('--kg-at-top');
      pane.style.removeProperty('--kg-at-bottom');
      pane.style.removeProperty('--kg-at-width');
      pane.style.removeProperty('--kg-at-max-h');
    }
    if (pane === activeAtPane) activeAtPane = null;
  };
  const scheduleAtMentions = () => {
    if (atRaf) return;
    atRaf = requestAnimationFrame(() => {
      atRaf = 0;
      placeAtMentionsPanel();
    });
  };
  const placeAtMentionsPanel = () => {
    if (!skinCurrentlyEnabled) { clearAtMentionsPlacement(); return; }
    const panel = document.querySelector('#at-mentions-v2-panel, .at-mentions-v2-panel');
    const pane = panel?.closest('.cdk-overlay-pane') || document.querySelector('.cdk-overlay-pane.at-mentions-menu-redesign-panel');
    if (!pane?.isConnected) { clearAtMentionsPlacement(); return; }
    const comp = document.querySelector('input-area-v2, [data-kg="composer"]');
    if (!comp?.isConnected) { clearAtMentionsPlacement(pane); return; }
    const cr = comp.getBoundingClientRect();
    if (cr.width <= 0 || cr.height <= 0) return;

    const margin = 12, gap = 8, minComfortable = 240;
    const maxCap = Math.min(380, Math.max(160, Math.floor(innerHeight * 0.56)));
    const spaceBelow = Math.max(0, Math.floor(innerHeight - cr.bottom - gap - margin));
    const spaceAbove = Math.max(0, Math.floor(cr.top - gap - margin));
    const box = pane.closest('.cdk-overlay-connected-position-bounding-box');
    const boxRect = box?.getBoundingClientRect();
    const cdkPrefersAbove = !!boxRect && boxRect.height > 0 && boxRect.bottom <= cr.top + 24 && boxRect.top < cr.top;
    const placement = cdkPrefersAbove
      ? ((spaceAbove < minComfortable && spaceBelow > spaceAbove + 40) ? 'below' : 'above')
      : ((spaceBelow < minComfortable && spaceAbove > spaceBelow + 40) ? 'above' : 'below');

    const width = Math.round(Math.min(cr.width, innerWidth - margin * 2));
    const left = Math.round(Math.max(margin, Math.min(cr.left, innerWidth - width - margin)));
    if (activeAtPane && activeAtPane !== pane) clearAtMentionsPlacement(activeAtPane);
    activeAtPane = pane;

    setStyleVar(pane, '--kg-at-left', left + 'px');
    setStyleVar(pane, '--kg-at-width', width + 'px');
    if (placement === 'above') {
      const maxH = Math.max(120, Math.min(maxCap, spaceAbove));
      const bottom = Math.round(Math.max(margin, innerHeight - cr.top + gap));
      setStyleVar(pane, '--kg-at-bottom', bottom + 'px');
      setStyleVar(pane, '--kg-at-max-h', maxH + 'px');
      pane.style.removeProperty('--kg-at-top');
    } else {
      const maxH = Math.max(120, Math.min(maxCap, spaceBelow));
      const top = Math.round(Math.max(margin, cr.bottom + gap));
      setStyleVar(pane, '--kg-at-top', top + 'px');
      setStyleVar(pane, '--kg-at-max-h', maxH + 'px');
      pane.style.removeProperty('--kg-at-bottom');
    }
    if (pane.getAttribute('data-kg-at-placement') !== placement) {
      pane.setAttribute('data-kg-at-placement', placement);
    }

    if (window.ResizeObserver) {
      if (!atResizeObserver) atResizeObserver = new ResizeObserver(() => scheduleAtMentions());
      if (atObservedComp !== comp) {
        atResizeObserver.disconnect();
        atResizeObserver.observe(comp);
        atObservedComp = comp;
      }
    }
  };
  const anchors = answerContent + ', user-query, model-response, input-area-v2, input-container, rich-textarea, bard-sidenav, aside[aria-label="Notifications"], details, model-thoughts, .thought-container, .thought-box, .thinking-container';
  const layoutShells = 'input-area-v2, input-container, rich-textarea:not(.edit-rich-textarea), bard-sidenav, infinite-scroller.chat-history, .gem-banner-container, .inline-upgrade-banner-row, [data-test-id="gem-banner-description-input"]';
  const queueMutation = (mutation) => {
    const parent = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
    if (!parent || parent.closest('#kimino-companion-root')) return;
    if (activeAtPane && mutation.removedNodes?.length && !activeAtPane.isConnected) {
      clearAtMentionsPlacement();
    }
    // Ordinary typing only changes the editor contents. ResizeObserver
    // handles wrapping and multiline height changes.
    if (parent.closest(chatEditor)) return;
    if (mutation.removedNodes.length && ((chatAnchor && !chatAnchor.isConnected) ||
        (composerAnchor && !composerAnchor.isConnected) || (navAnchor && !navAnchor.isConnected) ||
        parent.closest('input-container, input-area-v2'))) scheduleGeometry();
    const inOverlay = parent === document.body || !!parent.closest?.('.cdk-overlay-container');
    const inMsgContent = !!parent.closest('message-content, .message-content, structured-content, .structured-content, .markdown');
    for (const node of mutation.addedNodes) {
      if (node.nodeType === 3) {
        if (parent.closest(toastSelector)) findCopyToast(parent);
        continue;
      }
      if (node.nodeType !== 1 || node.id?.startsWith('kimino-')) continue;
      if ((inOverlay || node.id === 'at-mentions-v2-panel') &&
          (node.matches(atPanelSelector) || node.closest(atPanelSelector) || node.querySelector(atPanelSelector))) {
        placeAtMentionsPanel();
        scheduleAtMentions();
      }
      if ((inOverlay || node.matches(toastSelector)) &&
          (node.matches(toastSelector) || node.closest(toastSelector) || node.querySelector(toastSelector))) {
        findCopyToast(node);
      }
      // A streamed paragraph or toolbar is not a new turn. Inspect only
      // controls in the inserted fragment, never the accumulating response.
      if (inMsgContent) {
        if (node.childElementCount || node.matches('button, [role="button"]')) tagExpandButtons(node);
        continue;
      }
      // Streaming toolbars and code buttons have no bearing on shared chat geometry.
      if (node.matches('button, [role="button"]') && node.closest('user-query, model-response')) {
        tagExpandButtons(node);
        continue;
      }
      if (node.matches(layoutShells) || node.querySelector(layoutShells) ||
          (!chatAnchor && (node.matches('user-query, model-response') || node.querySelector('user-query, model-response'))) ||
          (chatAnchor?.localName !== 'user-query' && (node.matches('user-query') || node.querySelector('user-query')))) {
        scheduleGeometry();
      }
      const quotaSurface = location.pathname === '/usage' && (node.matches('li, section') || node.querySelector('li, section'));
      if (!quotaSurface && !node.matches(anchors) && !node.querySelector(anchors + ', button, [role="button"]')) continue;
      // CSS already covers recreated bubbles/buttons in the first frame. Mark only this subtree.
      const scope = node.closest('user-query, model-response, input-area-v2, input-container, bard-sidenav') || node;
      schedule(scope);
    }
  };
  const resetManagedStyles = () => {
    clearAtMentionsPlacement();
    syncGlassPath(null, null);
    if (geometryTimer !== null) clearTimeout(geometryTimer);
    geometryTimer = null;
    if (annotateTimer !== null) clearTimeout(annotateTimer);
    annotateTimer = null;
    dirtyRoots.clear();
    columnObserver?.disconnect();
    columnObserver = columnAnchor = navAnchor = composerAnchor = chatAnchor = scrollerAnchor = null;
    document.documentElement.style.removeProperty('--kg-column-width');
    document.documentElement.removeAttribute('data-kg-usage-page');
    activeToast?.removeAttribute('data-kg-copy-toast');
    activeToast = copyAnchor = null;
    animGateUntil = 0;
    fixedFade?.destroy();
    fixedFade = null;
  };

  let geometryTimer = null;
  const scheduleGeometry = () => {
    if (!skinCurrentlyEnabled || geometryTimer !== null) return;
    geometryTimer = setTimeout(() => {
      geometryTimer = null;
      updateGeometry();
    }, 16);
  };

  // Third-party dark-mode extensions (Dark Reader and forks such as Gloom Dark Mode)
  // may inject a page-wide fallback sheet (`.dm-fb` / `darkreader--fallback`) that
  // paints every element with `!important` solid colors. On Gemini's Material
  // surfaces that turns translucent layers opaque and covers buttons/links with
  // opaque `.mat-focus-indicator` overlays. While the skin is active, keep those
  // broken fallback sheets disabled; restore them when the skin is turned off.
  const DARK_FALLBACK_CLASS = /(?:^|\s)(?:dm-fb|darkreader--fallback)(?:\s|$)/;
  const DARK_FALLBACK_TEXT = /body\s*:not\(\s*iframe\s*\)/;
  const isDarkFallbackStyle = (el) => {
    if (!el || el.tagName !== 'STYLE' || !el.isConnected) return false;
    const cls = String(el.className || '');
    if (!DARK_FALLBACK_CLASS.test(cls)) return false;
    const text = el.textContent || '';
    if (!text || text.length > 8192) return false;
    return DARK_FALLBACK_TEXT.test(text) && /!important/.test(text);
  };
  const guardDarkFallbacks = (signal) => {
    // Own only sheets changed by this scope. Text replacement creates a new sheet.
    const owned = new Map();
    const inspect = el => {
      if (el?.tagName !== 'STYLE') return;
      const sheet = el.sheet;
      const previous = owned.get(el);
      if (!isDarkFallbackStyle(el) || !sheet) {
        if (previous && previous === sheet) previous.disabled = false;
        owned.delete(el);
        return;
      }
      if (previous !== sheet) owned.delete(el);
      if (sheet.disabled) return;
      sheet.disabled = true;
      owned.set(el, sheet);
    };
    const observer = new MutationObserver(records => {
      const changed = new Set();
      for (const record of records) {
        const target = record.target;
        changed.add(target.nodeType === 3 ? target.parentElement : target);
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.tagName === 'STYLE') changed.add(node);
          else node.querySelectorAll('style').forEach(el => changed.add(el));
        }
      }
      for (const el of owned.keys()) if (!el.isConnected) owned.delete(el);
      changed.forEach(inspect);
    });
    const watch = () => {
      if (!document.head) return;
      document.querySelectorAll('style').forEach(inspect);
      observer.observe(document.head, { childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ['class'] });
    };
    if (document.head) watch();
    else document.addEventListener('DOMContentLoaded', watch, { once: true, signal });
    signal.addEventListener('abort', () => {
      observer.disconnect();
      for (const [el, sheet] of owned) {
        if (el.isConnected && el.sheet === sheet) sheet.disabled = false;
      }
      owned.clear();
    }, { once: true });
  };

  // Only the preference subscription survives native mode. A single scope owns all
  // page work, including SPA recovery, so toggling repeatedly cannot stack listeners.
  let skinScope = null;
  const stopSkin = () => {
    skinScope?.abort();
    skinScope = null;
  };
  const startSkin = () => {
    if (skinScope) return;
    skinScope = new AbortController();
    const { signal } = skinScope;
    guardDarkFallbacks(signal);
    const ensureSkinAlive = () => {
      if (!skinCurrentlyEnabled) return;
      if (!document.documentElement.classList.contains('kimino-dream-active') ||
          !baseLayer?.isConnected || !wallpaperEl?.isConnected) {
        applySkin(true, currentSkinOpacity);
        scheduleGeometry();
      }
    };
    let observedBody = null;
    const htmlObserver = new MutationObserver(() => {
      ensureSkinAlive();
      if (document.body !== observedBody && document.readyState !== 'loading') start();
    });
    htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'], childList: true });
    const observer = new MutationObserver(records => records.forEach(queueMutation));
    const start = () => {
      if (!document.body || signal.aborted) return;
      observer.disconnect();
      observedBody = document.body;
      if (!document.hidden) {
        observer.observe(observedBody, { childList: true, subtree: true });
        document.documentElement.toggleAttribute('data-kg-usage-page', location.pathname === '/usage');
        annotate();
        updateGeometry();
        placeAtMentionsPanel();
      }
    };
    const recover = () => {
      ensureSkinAlive();
      if (!document.hidden) scheduleGeometry();
    };
    window.addEventListener('focus', recover, { signal });
    document.addEventListener('visibilitychange', () => {
      wallpaperController?.setVisible(!document.hidden);
      syncMovie();
      if (document.hidden) {
        observer.disconnect();
        if (geometryTimer !== null) { clearTimeout(geometryTimer); geometryTimer = null; }
        if (annotateTimer !== null) { clearTimeout(annotateTimer); annotateTimer = null; }
        dirtyRoots.clear();
        return;
      }
      if (document.body && !signal.aborted) {
        observedBody = document.body;
        observer.observe(observedBody, { childList: true, subtree: true });
        annotate();
      }
      recover();
    }, { signal });
    window.addEventListener('resize', () => {
      scheduleGeometry();
      placeCopyToast();
      if (activeAtPane?.isConnected) scheduleAtMentions();
    }, { passive: true, signal });
    window.addEventListener('popstate', () => { schedule(); scheduleGeometry(); }, { signal });
    signal.addEventListener('abort', () => {
      observer.disconnect();
      htmlObserver.disconnect();
    }, { once: true });
    // 收起/展开切换 → 进入动画禁窗（捕获阶段，键盘 Enter 触发的 click 同样命中）
    document.addEventListener('click', (ev) => {
      const control = ev.target?.closest?.('user-query button, user-query [role="button"]');
      const label = control?.getAttribute('aria-label') || control?.getAttribute('title') || '';
      if (/复制|複製|\bcopy\b/i.test(label)) {
        copyAnchor = control;
        copyAt = performance.now();
      }
      const b = ev.target && ev.target.closest && ev.target.closest('.luminous-toggle-button, [data-kg-expand-btn="true"]');
      if (b && !b.closest('bard-sidenav') && !b.closest('[data-test-id="side-nav"]')) enterAnimGate(b);
    }, { capture: true, passive: true, signal });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true, signal });
    else start();
  };

  // ============ 启动 ============
  (async () => {
    try {
      api.onChanged((changes, area) => {
        if (area !== 'local') return;
        if (chatKeys.some(key=>changes[key])) {
          const previous = JSON.stringify(readChatStyle(chatConfig));
          for (const key of chatKeys) if (changes[key]) chatConfig[key] = changes[key].newValue;
          if (previous !== JSON.stringify(readChatStyle(chatConfig))) applyChatConfig();
        }
        if (changes.wallpaperOpacity) setWallpaperOpacity(changes.wallpaperOpacity.newValue);
        if (changes.wallpaperBlur && !usingDesktopWallpaper) setWallpaperBlur(changes.wallpaperBlur.newValue);
        const before = changes.agyBridgeState?.oldValue;
        const after = changes.agyBridgeState?.newValue;
        const bridgeAffectsWallpaper = before?.online !== after?.online ||
          before?.desktop?.wallpaperTransition !== after?.desktop?.wallpaperTransition ||
          before?.desktop?.wallpaperFit !== after?.desktop?.wallpaperFit || before?.desktop?.opacity !== after?.desktop?.opacity;
        if (
          changes.skinStyle || changes.skinEnabled || changes.onlinePalette || changes.customWallpaper ||
          changes.webSharedGlass || changes.webContentVisibility || changes.wallpaperId || changes.customWallpapers || changes.syncWallpaper ||
          changes.agySyncedWallpaper || bridgeAffectsWallpaper ||
          changes.webWallpaperSlideshow || changes.webWallpaperCycle || changes.webWallpaperInterval ||
          changes.webWallpaperFit || changes.webWallpaperTransition
        ) {
          loadAndApply();
        }
      });
      await loadAndApply();
    } catch (err) {
      console.warn('[Catstella] 初始化皮肤配置异常，使用默认参数兜底:', err);
      applySkin(true, 0.88);
    }
  })();
})();
