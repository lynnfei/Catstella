// 星语探针 · 只读 DOM 采样 (thinking pill / upload preview / edit mode / 页面诊断快照)
// 设计红线：绝不修改页面、绝不发送消息、绝不触发交互事件；
// 只读取 computed style 并把快照回传本机收集器（经 background SW fetch）。
(() => {
  if (window.__KG_PROBE_ACTIVE__) return;
  window.__KG_PROBE_ACTIVE__ = true;

  const FLUSH_MS = 2000;
  const MAX_BUFFER = 300;
  const buffer = [];
  let seq = 0;

  const now = () => Date.now();
  const pick = (el) => {
    try {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        cls: String(el.className || '').slice(0, 120),
        kg: el.getAttribute && el.getAttribute('data-kg'),
        bg: cs.backgroundColor,
        bi: cs.backgroundImage !== 'none' ? 'present' : '',
        bf: cs.backdropFilter !== 'none' ? cs.backdropFilter.slice(0, 30) : '',
        br: cs.borderRadius,
        ov: cs.overflow,
        dp: cs.display,
        op: cs.opacity,
        co: cs.color.slice(0, 28),
        rc: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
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

  const env = () => ({

    skin: document.documentElement.classList.contains('kimino-dream-active'),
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

  // ============ 1) 思维链药丸采样 ============
  let thinkingSeen = false;
  const thinkSigKey = 'thinking';
  setInterval(() => {
    const tc = document.querySelector('.thinking-container');
    if (!tc) { thinkingSeen = false; return; }
    const treeArr = tree(tc, 9, 70);
    const parentsArr = parents(tc, 6);
    const key = sig(treeArr) + '|' + sig(parentsArr);
    if (!thinkingSeen || lastSigs.get(thinkSigKey) !== key) {
      thinkingSeen = true;
      lastSigs.set(thinkSigKey, key);
      push({ kind: 'thinking', tree: treeArr, parents: parentsArr });
    }
  }, 300);

  // ============ 2) 上传预览卡采样 ============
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

  // ============ 3) 编辑态采样（验证修复用） ============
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

  // ============ 4) 壁纸时间线（2026-11-09 壁纸同步风暴排查） ============
  // data URL 动辄数 MB：不落原文，用长度+散布采样指纹区分不同壁纸。
  const wpFingerprint = (s) => {
    if (!s || s.length < 64) return String(s?.length || 0);
    return 'len' + s.length + ':' + s.charCodeAt(64) + ',' + s.charCodeAt(Math.floor(s.length / 3)) + ',' + s.charCodeAt(Math.floor(s.length * 2 / 3)) + ',' + s.charCodeAt(s.length - 64);
  };
  let wpHooked = false;
  const ensureWpHook = () => {
    if (wpHooked) return;
    const wp = document.getElementById('kimino-dream-wallpaper');
    if (!wp) return;
    wpHooked = true;
    const rec = (ev, detail = {}) => push({ kind: 'wallpaper', ev, vis: document.visibilityState, ...detail });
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
  setInterval(ensureWpHook, 700);
  document.addEventListener('visibilitychange', () => push({ kind: 'wallpaper', ev: 'visibility', vis: document.visibilityState, t: Date.now() }), true);
  window.addEventListener('focus', () => push({ kind: 'wallpaper', ev: 'focus', vis: document.visibilityState, t: Date.now() }), true);
  window.addEventListener('blur', () => push({ kind: 'wallpaper', ev: 'blur', vis: document.visibilityState, t: Date.now() }), true);

  // ============ 5) 页面诊断快照（2026-12-18：侧栏空白 / 输入框黑块 / 壁纸不可见排查） ============
  // 只读采样：页面整体结构 + 侧栏/输入框计算样式 + 关键坐标命中栈（elementsFromPoint）。
  const dNode = (el) => {
    try {
      const c = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        t: el.tagName.toLowerCase(),
        c: String(el.className || '').slice(0, 70),
        id: el.id || '',
        kg: el.getAttribute?.('data-kg') || '',
        bg: c.backgroundColor,
        bi: c.backgroundImage !== 'none' ? 'present' : '',
        co: c.color.slice(0, 24),
        dp: c.display,
        vi: c.visibility,
        op: c.opacity,
        ov: c.overflowY,
        z: c.zIndex,
        pos: c.position,
        r: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      };
    } catch (e) { return null; }
  };
  const dTree = (root, maxDepth = 7, maxNodes = 90) => {
    const out = [];
    const walk = (el, d) => {
      if (d > maxDepth || out.length >= maxNodes) return;
      const n = dNode(el);
      if (n) out.push({ d, ...n });
      for (const ch of el.children) walk(ch, d + 1);
    };
    if (root) walk(root, 0);
    return out;
  };
  const diagSnapshot = () => {
    const rootEl = document.documentElement;
    const hcs = getComputedStyle(rootEl);
    const vars = {};
    for (const k of ['--kg-palette-base', '--kg-palette-rgb', '--kg-palette-accent', '--kg-palette-selected', '--kg-palette-card-rgb', '--kg-palette-glass-rgb', '--kg-palette-shade-rgb', '--kg-wallpaper-fit', '--kg-filter-override', '--kg-column-width', '--kg-chat-rgb', '--kg-chat-alpha', '--kg-reply-alpha', '--kg-wallpaper-filter']) {
      vars[k] = hcs.getPropertyValue(k).trim().slice(0, 80);
    }
    const pickSel = (sel) => { const el = document.querySelector(sel); return el ? dNode(el) : null; };
    const wp = document.getElementById('kimino-dream-wallpaper');
    const wpNode = wp ? {
      ...dNode(wp),
      styleBg: wp.style.backgroundColor,
      bgLen: (wp.style.backgroundImage || '').length,
      styleOp: wp.style.opacity,
      filter: getComputedStyle(wp).filter.slice(0, 50),
      clip: getComputedStyle(wp).clipPath.slice(0, 60),
    } : null;
    const kgCounts = {};
    for (const el of document.querySelectorAll('[data-kg]')) {
      const k = el.getAttribute('data-kg');
      kgCounts[k] = (kgCounts[k] || 0) + 1;
    }
    const side = document.querySelector('bard-sidenav');
    const sideNode = side ? {
      ...dNode(side),
      bf: getComputedStyle(side).backdropFilter.slice(0, 40),
      links: side.querySelectorAll('a').length,
      navItems: side.querySelectorAll('mat-nav-list, gem-nav-list-item, .gds-sidenav-list').length,
      scrollers: [...side.querySelectorAll('infinite-scroller')].map(el => {
        const c = getComputedStyle(el);
        return { ...dNode(el), st: Math.round(el.scrollTop), sh: Math.round(el.scrollHeight), ch: Math.round(el.clientHeight), mask: c.maskImage !== 'none' };
      }),
      tree: dTree(side, 7, 100),
    } : null;
    const ia = document.querySelector('input-area-v2') || document.querySelector('input-container');
    const composerNode = ia ? { ...dNode(ia), tree: dTree(ia, 9, 100) } : null;
    const big = [];
    try {
      const vArea = innerWidth * innerHeight;
      for (const el of document.querySelectorAll('body > *, body > * > *, main > *, chat-window > *, chat-window-content > *, .main-content > *, .content-wrapper > *, .content-container > *, side-navigation-v2 > *, bard-sidenav > *')) {
        const r = el.getBoundingClientRect();
        if (r.width * r.height < vArea * 0.2) continue;
        const c = getComputedStyle(el);
        if (c.backgroundColor === 'rgba(0, 0, 0, 0)' && c.backgroundImage === 'none') continue;
        const n = dNode(el);
        if (n) big.push({ ...n, bf: c.backdropFilter.slice(0, 40) });
        if (big.length >= 25) break;
      }
    } catch (e) {}
    const pts = [];
    const addPt = (name, x, y) => {
      try {
        const stack = document.elementsFromPoint(Math.round(x), Math.round(y)).slice(0, 10).map(dNode).filter(Boolean);
        pts.push({ name, xy: [Math.round(x), Math.round(y)], stack });
      } catch (e) {}
    };
    if (side) {
      const r = side.getBoundingClientRect();
      addPt('side-top-third', r.left + r.width / 2, r.top + r.height * 0.28);
      addPt('side-mid', r.left + r.width / 2, r.top + r.height * 0.48);
      addPt('side-low', r.left + r.width / 2, r.top + r.height * 0.72);
    }
    if (ia) {
      const r = ia.getBoundingClientRect();
      addPt('comp-left', r.left + 22, r.top + r.height / 2);
      addPt('comp-text', r.left + r.width * 0.35, r.top + r.height / 2);
      addPt('comp-right', r.right - 60, r.top + r.height / 2);
    }
    addPt('main-mid', innerWidth * 0.6, innerHeight * 0.42);
    return {
      vp: [innerWidth, innerHeight, devicePixelRatio],

      htmlClass: rootEl.className,
      vars,
      sheets: document.styleSheets.length,
      body: document.body ? dNode(document.body) : null,
      skin: {
        base: pickSel('#kimino-base-layer'),
        wp: wpNode,
        fade: pickSel('#kimino-static-fade'),
        host: pickSel('#kimino-companion-root'),
        kgCounts,
      },
      side: sideNode,
      composer: composerNode,
      mode: pickSel('bard-mode-switcher'),
      big,
      pts,
    };
  };
  let diagSig = '';
  const diagKey = () => {
    try {
      const side = document.querySelector('bard-sidenav');
      const wp = document.getElementById('kimino-dream-wallpaper');
      const ia = document.querySelector('input-area-v2');
      const px = el => { if (!el) return '0'; const r = el.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); };
      return [
        document.documentElement.className,
        document.documentElement.getAttribute('data-kg-home') ?? '',
        document.documentElement.getAttribute('data-kimino-palette') || '',
        document.documentElement.getAttribute('data-kimino-style') || '',
        side ? side.querySelectorAll('a').length + ':' + side.querySelectorAll('mat-nav-list').length + ':' + px(side) : 'no-side',
        wp ? (wp.style.opacity || '') + ':' + (wp.style.backgroundImage || '').length + ':' + getComputedStyle(wp).display : 'no-wp',
        ia ? px(ia) + ':' + getComputedStyle(ia).backgroundColor : 'no-ia',
        document.querySelectorAll('[data-kg]').length,
      ].join('|');
    } catch (e) { return 'err'; }
  };
  let diagLastAt = 0;
  const sampleDiag = (force = false) => {
    if (document.hidden) return;
    if (document.readyState === 'loading') return;
    const key = diagKey();
    if (!force && key === diagSig) return;
    const t = now();
    if (!force && t - diagLastAt < 1000) return;
    diagSig = key;
    diagLastAt = t;
    try { push({ kind: 'diag', snap: diagSnapshot() }); } catch (e) {}
  };
  setInterval(() => sampleDiag(false), 1500);
  setTimeout(() => sampleDiag(true), 1200);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sampleDiag(false); }, true);

  // ============ 回传（background SW 统一 fetch，规避 MV3 内容脚本跨域限制） ============
  const flush = () => {
    if (!buffer.length) return;
    const batch = buffer.splice(0, buffer.length);
    try {
      chrome.runtime.sendMessage({ type: 'kg-probe-flush', batch }, () => { void chrome.runtime.lastError; });
    } catch (e) {
      // 扩展上下文失效时静默丢弃，绝不影响页面
    }
  };
  setInterval(flush, FLUSH_MS);
  window.addEventListener('pagehide', () => { try { flush(); } catch (e) {} });

  console.log('[星语探针] 只读采样已启动（thinking/upload/edit/diag → 127.0.0.1:17877）');
})();
