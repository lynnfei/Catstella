// Catstella · Gemini Web Agent Avatar Overlay (Default OFF, Fail-Closed, Trusted-Types Safe)
// Non-destructively masks the native star graphic leaf with CSS and renders an
// authorized custom sprite sheet in an isolated Shadow DOM layer without mutating
// host Angular/Wiz child nodes or reading conversation content.
(() => {
  if (window.KiminoAgentAvatar) return;

  const LAYER_ID = 'kimino-agent-avatar-layer';
  const HOST_ATTR = 'data-kg-avatar-host';
  const MASK_STYLE_ID = 'kimino-agent-avatar-mask-style';
  const KNOWN_STATES = new Set(['idle', 'thinking', 'working', 'failed']);

  function ensureMaskStyle() {
    let style = document.getElementById(MASK_STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = MASK_STYLE_ID;
      style.textContent =
        `[${HOST_ATTR}="1"] svg, [${HOST_ATTR}="1"] canvas, [${HOST_ATTR}="1"] img.avatar-sparkle {` +
        ` opacity: 0 !important; visibility: hidden !important; }`;
      (document.head || document.documentElement).appendChild(style);
    }
    return style;
  }

  function detectDarkTone() {
    try {
      const body = document.body;
      if (body?.classList?.contains('dark-theme') || document.documentElement?.getAttribute('data-theme') === 'dark') {
        return 'dark';
      }
      const bg = getComputedStyle(body || document.documentElement).backgroundColor;
      const m = bg.match(/[\d.]+/g);
      if (m && m.length >= 3) {
        const lum = (Number(m[0]) * 299 + Number(m[1]) * 587 + Number(m[2]) * 114) / 1000;
        return lum < 128 ? 'dark' : 'light';
      }
    } catch {}
    return 'dark';
  }

  class AgentAvatarController {
    constructor(options = {}) {
      this.enabled = options.enabled === true; // Strictly opt-in (default OFF)
      this.selector = options.selector || 'bard-avatar';
      this.spriteUrls = options.spriteUrls || null; // { idle, thinking, working, failed }
      this.frameCount = Number.isInteger(options.frameCount) && options.frameCount > 0 ? options.frameCount : 4;
      this.pixelArt = options.pixelArt === true;
      this.state = 'idle';
      this.reducedMotion = false;
      this.hostEl = null;
      this.layer = null;
      this.sprite = null;
      this.ro = null;
      this.rafId = 0;
      this.mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      this._onMedia = () => this._syncAnimation();
      this._onVis = () => this._syncAnimation();
      this._onScroll = () => this._schedulePosition();
    }

    start() {
      if (!this.enabled) return false;
      const candidate = document.querySelector(this.selector);
      // Fail-closed: unknown/missing DOM node -> leave native star untouched!
      if (!candidate || !candidate.querySelector('svg, canvas')) return false;
      this.hostEl = candidate;
      ensureMaskStyle();
      this.hostEl.setAttribute(HOST_ATTR, '1');

      const layer = document.createElement('div');
      layer.id = LAYER_ID;
      layer.setAttribute('aria-hidden', 'true');
      layer.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:2147483000;';
      const shadow = layer.attachShadow({ mode: 'open' });

      const sheet = document.createElement('style');
      const steps = this.frameCount;
      sheet.textContent =
        `:host{display:block;pointer-events:none;}` +
        `.kg-av{width:100%;height:100%;background-repeat:no-repeat;background-size:${steps * 100}% 100%;background-position:0 0;` +
        `image-rendering:${this.pixelArt ? 'pixelated' : 'auto'};}` +
        `.kg-av[data-tone="dark"]{filter:drop-shadow(0 0 3px rgba(255,255,255,0.22));}` +
        `.kg-av[data-tone="light"]{filter:drop-shadow(0 1px 2px rgba(24,18,42,0.18));}` +
        `.kg-av[data-anim="on"]{animation:kg-av-step 0.85s steps(${steps}) infinite;}` +
        `@keyframes kg-av-step{from{background-position:0 0;}to{background-position:-${steps * 100}% 0;}}`;
      const sprite = document.createElement('div');
      sprite.className = 'kg-av';
      shadow.appendChild(sheet);
      shadow.appendChild(sprite);
      (document.body || document.documentElement).appendChild(layer);

      this.layer = layer;
      this.sprite = sprite;
      this.setState(this.state);
      this._syncPosition();

      if (typeof ResizeObserver === 'function') {
        this.ro = new ResizeObserver(() => this._schedulePosition());
        this.ro.observe(this.hostEl);
      }
      this.mq?.addEventListener?.('change', this._onMedia);
      document.addEventListener('visibilitychange', this._onVis);
      window.addEventListener('scroll', this._onScroll, { passive: true, capture: true });
      window.addEventListener('resize', this._onScroll, { passive: true });
      return true;
    }

    setState(next) {
      this.state = KNOWN_STATES.has(next) ? next : 'idle';
      if (!this.sprite) return;
      this.sprite.dataset.state = this.state;
      this.sprite.dataset.tone = detectDarkTone();
      const url = this.spriteUrls?.[this.state] || this.spriteUrls?.idle || '';
      if (url) this.sprite.style.backgroundImage = `url("${url}")`;
      this._syncAnimation();
    }

    setReducedMotion(flag) {
      this.reducedMotion = Boolean(flag);
      this._syncAnimation();
    }

    _syncAnimation() {
      if (!this.sprite) return;
      const pause = document.hidden || this.reducedMotion || Boolean(this.mq?.matches);
      this.sprite.dataset.anim = pause ? 'off' : 'on';
      this.sprite.style.animationPlayState = pause ? 'paused' : 'running';
    }

    _schedulePosition() {
      if (this.rafId || !this.layer || !this.hostEl) return;
      this.rafId = requestAnimationFrame(() => {
        this.rafId = 0;
        this._syncPosition();
      });
    }

    _syncPosition() {
      if (!this.layer || !this.hostEl) return;
      if (!this.hostEl.isConnected) {
        this.destroy();
        return;
      }
      const rect = this.hostEl.getBoundingClientRect();
      this.layer.style.transform = `translate3d(${Math.round(rect.left)}px, ${Math.round(rect.top)}px, 0)`;
      this.layer.style.width = `${Math.max(16, Math.round(rect.width))}px`;
      this.layer.style.height = `${Math.max(16, Math.round(rect.height))}px`;
      if (this.sprite) this.sprite.dataset.tone = detectDarkTone();
    }

    destroy() {
      if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = 0; }
      this.ro?.disconnect();
      this.ro = null;
      this.mq?.removeEventListener?.('change', this._onMedia);
      document.removeEventListener('visibilitychange', this._onVis);
      window.removeEventListener('scroll', this._onScroll, { capture: true });
      window.removeEventListener('resize', this._onScroll);
      if (this.hostEl) {
        this.hostEl.removeAttribute(HOST_ATTR);
        this.hostEl = null;
      }
      this.layer?.remove();
      this.layer = null;
      this.sprite = null;
      document.getElementById(MASK_STYLE_ID)?.remove();
    }
  }

  window.KiminoAgentAvatar = { AgentAvatarController };
})();
