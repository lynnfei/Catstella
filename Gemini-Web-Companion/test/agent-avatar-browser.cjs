'use strict';
// Synthetic-page verification for opt-in Agent Avatar overlay (default OFF, unknown-node fallback,
// 4 states, reduced-motion/hidden pause, native button a11y preservation, and 0ms original-star restore).
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const scriptPath = path.resolve(__dirname, '../content/agent-avatar.js');

async function main() {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge',
  });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setContent(`<!doctype html><html><body class="dark-theme">
      <button id="host-btn" aria-label="Gemini Agent Status">
        <bard-avatar id="av"><svg id="orig-star" width="32" height="32" viewBox="0 0 32 32"><path d="M16 2 L20 12 L30 16 L20 20 L16 30 L12 20 L2 16 L12 12 Z" fill="#8ab4f8"/></svg></button>
      </button>
      <div id="clicks">0</div>
      <script>document.getElementById('host-btn').onclick = () => { const c = document.getElementById('clicks'); c.textContent = String(Number(c.textContent) + 1); };</script>
    </body></html>`);
    await page.addScriptTag({ path: scriptPath });

    // 1. Default OFF must be a complete no-op
    const offRes = await page.evaluate(() => {
      const ctrl = new window.KiminoAgentAvatar.AgentAvatarController({});
      return { started: ctrl.start(), layer: Boolean(document.getElementById('kimino-agent-avatar-layer')) };
    });
    assert.equal(offRes.started, false);
    assert.equal(offRes.layer, false);

    // 2. Unknown DOM node must fail-closed silently without mutating page
    const missingRes = await page.evaluate(() => {
      const ctrl = new window.KiminoAgentAvatar.AgentAvatarController({ enabled: true, selector: 'nonexistent-star' });
      return { started: ctrl.start(), layer: Boolean(document.getElementById('kimino-agent-avatar-layer')) };
    });
    assert.equal(missingRes.started, false);
    assert.equal(missingRes.layer, false);

    // 3. Enabled on matching node -> masks SVG leaf non-destructively, supports 4 states, reduced motion, a11y, and instant restore
    const sprite = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="32"><circle cx="16" cy="16" r="12" fill="#c4a6ff"/></svg>');
    const started = await page.evaluate((url) => {
      window.__origSvg = document.getElementById('orig-star');
      window.__ctrl = new window.KiminoAgentAvatar.AgentAvatarController({
        enabled: true,
        spriteUrls: { idle: url, thinking: url, working: url, failed: url }
      });
      const ok = window.__ctrl.start();
      const layer = document.getElementById('kimino-agent-avatar-layer');
      const sp = layer?.shadowRoot?.querySelector('.kg-av');
      return {
        ok,
        starHidden: getComputedStyle(window.__origSvg).visibility,
        starConnected: window.__origSvg.isConnected,
        anim: sp?.dataset.anim,
        tone: sp?.dataset.tone
      };
    }, sprite);
    assert.equal(started.ok, true);
    assert.equal(started.starHidden, 'hidden');
    assert.equal(started.starConnected, true);
    assert.equal(started.anim, 'on');
    assert.equal(started.tone, 'dark');

    for (const st of ['thinking', 'working', 'failed', 'idle']) {
      const cur = await page.evaluate((s) => {
        window.__ctrl.setState(s);
        return document.getElementById('kimino-agent-avatar-layer').shadowRoot.querySelector('.kg-av').dataset.state;
      }, st);
      assert.equal(cur, st);
    }

    // Reduced motion pauses animation cleanly
    const pausedAnim = await page.evaluate(() => {
      window.__ctrl.setReducedMotion(true);
      return document.getElementById('kimino-agent-avatar-layer').shadowRoot.querySelector('.kg-av').dataset.anim;
    });
    assert.equal(pausedAnim, 'off');

    // Keyboard accessibility preserved on native button
    await page.focus('#host-btn');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#clicks').textContent(), '1');

    // Destroy restores exact original SVG node with 0ms delay
    const restored = await page.evaluate(() => {
      window.__ctrl.destroy();
      const svg = document.getElementById('orig-star');
      return {
        sameNode: svg === window.__origSvg,
        visibility: getComputedStyle(svg).visibility,
        layerGone: !document.getElementById('kimino-agent-avatar-layer'),
        hostAttrGone: !document.getElementById('av').hasAttribute('data-kg-avatar-host')
      };
    });
    assert.equal(restored.sameNode, true);
    assert.equal(restored.visibility, 'visible');
    assert.equal(restored.layerGone, true);
    assert.equal(restored.hostAttrGone, true);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, defaultOff: true, unknownNodeFallback: true, fourStates: true, reducedMotion: true, a11y: true, instantRestore: true }));
  } finally {
    await browser.close();
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
