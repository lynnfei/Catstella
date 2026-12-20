// Isolated browser regression/performance fixture. No login, network, or model requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const baseline = process.argv.includes('--baseline');
const source = baseline ? path.resolve(root, '../evidence/web-skin-before') :
  path.join(root, process.argv.includes('--built') ? 'dist/chromium/content' : 'content');
const out = path.resolve(root, process.env.SKIN_EVIDENCE_DIR || '../evidence');
fs.mkdirSync(out, { recursive: true });

async function main() {
  const browser = await chromium.launch({ headless: true, channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge' });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://skin.test/**', route => route.fulfill({ contentType: 'text/html', body: '<html><head></head><body></body></html>' }));
    await page.goto('https://skin.test/app/test');
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = `body{margin:0;background:#151515;color:white;font:16px Arial}bard-sidenav{position:fixed;width:240px;height:100vh;left:0;top:0}main{margin-left:240px}infinite-scroller.chat-history{display:block;height:690px;overflow:auto;padding:20px}user-query{display:block;width:720px;max-width:100%;margin:0 auto}.user-query-bubble-with-background{display:block;padding:16px}.query-text{overflow:hidden;height:80px}.luminous-toggle-container{display:flex;justify-content:end}model-response{display:block}input-container{position:fixed;bottom:20px;left:320px;width:720px}input-area-v2{display:block;padding:20px}rich-textarea{display:block;min-height:48px}pre{white-space:pre-wrap}pre::before{content:'code';background:rgb(100,50,70)}.file-preview-container{display:inline-block}img{width:80px;height:80px}.gradient-art{background-image:linear-gradient(red,blue)}`;
      document.head.append(style);
      const nativeToggleStyle = document.createElement('style');
      nativeToggleStyle.textContent = `
        .luminous-toggle-button{display:inline-flex;align-items:center;min-width:52px;height:32px;padding:2px 12px;border:1px solid #444;border-radius:999px;gap:4px;font-size:14px;line-height:20px;background:#222;outline:2px solid transparent}
        .luminous-toggle-button:focus-visible{outline-color:rgb(150,120,220)}
        .luminous-toggle-container::before,.luminous-toggle-button::after{content:'';position:absolute;width:30px;height:16px;background:linear-gradient(to right,#000,transparent);box-shadow:0 0 12px black}
        .luminous-edge-left{background:linear-gradient(to right,#000,transparent)}
        .luminous-edge-right{background:linear-gradient(to left,#000,transparent)}
        .host-text-toggle{padding:6px 18px;border:1px solid #555;border-radius:12px;height:34px;font:14px/20px Arial;display:inline-flex;background:#222}
      `;
      document.head.append(nativeToggleStyle);
      const nav = document.createElement('bard-sidenav');
      nav.innerHTML = '<button class="expand-menu">展开侧栏</button><aside aria-label="Notifications">notice</aside>';
      const main = document.createElement('main');
      const scroller = document.createElement('infinite-scroller');
      scroller.className = 'chat-history';
      const makeTurn = index => {
        const turn = document.createElement('div');
        turn.className = 'conversation-container';
        turn.innerHTML = `<user-query><div class="user-query-container"><user-query-content><span class="user-query-bubble-with-background"><div class="query-text">${'Long query content. '.repeat(120)}</div><div class="luminous-toggle-container"><button class="luminous-toggle-button" aria-label="展开"><mat-icon>expand_more</mat-icon></button></div></span></user-query-content></div></user-query><model-response><response-container><details class="thought-container"><summary>Thinking</summary><div class="thought-content">thought</div></details><message-content>${Array.from({length:20}, (_, j) => `<p>Reply ${index}/${j} ${'content '.repeat(30)}</p>`).join('')}<pre><code>const answer = 42;</code></pre><div class="gradient-art">protected decoration</div></message-content><response-footer><button>Copy</button></response-footer></response-container></model-response>`;
        return turn;
      };
      for (let i = 0; i < 60; i++) scroller.append(makeTurn(i));
      const firstToggle = scroller.querySelector('.luminous-toggle-button');
      firstToggle.classList.add('icon-button'); // Must not be provisionally treated as a copy/edit control.
      firstToggle.insertAdjacentHTML('afterbegin', '<span class="luminous-edge-left"></span>');
      firstToggle.insertAdjacentHTML('beforeend', '<span class="luminous-edge-right"></span>');
      const textToggle = document.createElement('button');
      textToggle.className = 'host-text-toggle';
      textToggle.textContent = 'Show more';
      scroller.querySelector('details summary').append(textToggle);
      scroller.querySelectorAll('model-response')[1].style.maxWidth = '680px';
      main.append(scroller);
      const composer = document.createElement('input-container');
      composer.innerHTML = '<input-area-v2><div class="text-input-field"><rich-textarea><div class="ql-editor" contenteditable="true">composer</div></rich-textarea></div><uploader-file-preview><div class="file-preview-container"><gem-media-attachment><mat-basic-chip><img class="gem-attachment-style-img" src="data:image/svg+xml,%3Csvg xmlns=\"http://www.w3.org/2000/svg\"/%3E"><button aria-label="Remove file">×</button></mat-basic-chip></gem-media-attachment></div></uploader-file-preview></input-area-v2>';
      composer.querySelector('img').src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#dfadf3"/></svg>');
      document.body.append(nav, main, composer);
      const quote = document.createElement('div');
      quote.className = 'quote-container';
      quote.innerHTML = '<span class="quoted-text">selected text</span><button aria-label="Close quote">×</button>';
      composer.querySelector('input-area-v2').append(quote);
      window.settings = { skinEnabled: true };
      window.KIMINO_API = { getURL: () => 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221365%22 height=%22900%22%3E%3Crect width=%221365%22 height=%22900%22 fill=%22%23545387%22/%3E%3C/svg%3E', storageGet: async () => window.settings, onChanged: fn => { window.changeSkin = enabled => { window.settings.skinEnabled = enabled; fn({ skinEnabled: { newValue: enabled } }, 'local'); }; } };
      window.styleReads = 0;
      const getStyle = window.getComputedStyle;
      window.readStyle = getStyle.bind(window);
      window.toggleGeometry = button => {
        const cs = window.readStyle(button);
        return Object.fromEntries(['width', 'height', 'minWidth', 'maxWidth', 'borderRadius', 'padding', 'margin', 'display', 'gap', 'fontSize', 'lineHeight'].map(key => [key, cs[key]]));
      };
      window.nativeToggleGeometry = window.toggleGeometry(firstToggle);
      window.nativeTextToggleGeometry = window.toggleGeometry(textToggle);
      window.getComputedStyle = (...args) => { window.styleReads++; return getStyle(...args); };
      window.makeTurn = makeTurn;
      document.addEventListener('click', e => {
        const button = e.target.closest('.luminous-toggle-button');
        if (!button) return;
        const bubble = button.closest('.user-query-bubble-with-background');
        const copy = bubble.cloneNode(true);
        // Angular recreates the surface; extension-owned metadata is not copied.
        for (const el of [copy, ...copy.querySelectorAll('*')]) { el.removeAttribute('data-kg'); el.removeAttribute('data-kg-expand-btn'); el.removeAttribute('data-kg-icon-only'); el.removeAttribute('style'); }
        bubble.replaceWith(copy);
        const text = copy.querySelector('.query-text');
        const expanded = copy.dataset.expanded !== 'true';
        copy.dataset.expanded = String(expanded);
        text.animate([{height: expanded ? '80px' : '280px'}, {height: expanded ? '280px' : '80px'}], {duration:320, fill:'forwards'});
        const start = performance.now();
        const tick = () => { text.getBoundingClientRect(); if (performance.now() - start < 340) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
    });
    const skinStyle = await page.addStyleTag({ path: path.join(source, 'skin.css') });
    if (!baseline) {
      const styleAudit = await skinStyle.evaluate(node => {
        const rules = [...node.sheet.cssRules];
        const selectors = new Map();
        for (const rule of rules) {
          if (!rule.selectorText) continue;
          let depth = 0, start = 0;
          const value = rule.selectorText + ',';
          for (let i = 0; i < value.length; i++) {
            if (value[i] === '(' || value[i] === '[') depth++;
            else if (value[i] === ')' || value[i] === ']') depth--;
            else if (value[i] === ',' && depth === 0) {
              const selector = value.slice(start, i).trim();
              selectors.set(selector, (selectors.get(selector) || 0) + 1);
              start = i + 1;
            }
          }
        }
        return { parsedRules: rules.length, sourceRules: (node.textContent.replace(/\/\*[\s\S]*?\*\//g, '').match(/\{/g) || []).length, duplicateSelectors: [...selectors].filter(([, count]) => count > 1) };
      });
      fs.writeFileSync(path.join(out, 'skin-style-audit.json'), JSON.stringify(styleAudit, null, 2));
      assert.equal(styleAudit.parsedRules, styleAudit.sourceRules, 'browser must not silently drop invalid CSS rules');
      assert.deepEqual(styleAudit.duplicateSelectors, [], 'each exact skin selector must have one definition');
    }
    await page.evaluate(() => {
      document.documentElement.classList.add('kimino-dream-active');
      window.readSurfaces = () => ['.user-query-bubble-with-background', 'model-response', 'details.thought-container', 'input-area-v2'].map(selector => {
        const cs = window.readStyle(document.querySelector(selector));
        return Object.fromEntries(['backgroundColor', 'backgroundImage', 'borderRadius', 'borderColor', 'padding', 'display', 'backdropFilter', 'boxShadow'].map(key => [key, cs[key]]));
      });
      window.unmarkedSurfaces = window.readSurfaces();
    });
    if (fs.existsSync(path.join(source, 'wallpaper.js'))) await page.addScriptTag({ path: path.join(source, 'wallpaper.js') });
    if (fs.existsSync(path.join(source, 'fade.js'))) await page.addScriptTag({ path: path.join(source, 'fade.js') });
    await page.addScriptTag({ path: path.join(source, 'skin.js') });
    if (!baseline) {
      await page.waitForSelector('html.kimino-dream-active', {state:'attached'});
      const aurora = await page.evaluate(() => {
        const fogStyle = document.createElement('style');
        fogStyle.id = 'kg-fog-fixture-style';
        fogStyle.textContent = `.lm-glow::before{content:'';position:absolute;background:radial-gradient(42% 100% at 66% 81%,rgb(31,59,155),transparent);-webkit-mask-image:url("data:image/svg+xml,%3Csvg/%3E")}.lm-glow::after{content:'';position:absolute;background:rgb(0,0,0);opacity:0.5}`;
        document.head.append(fogStyle);
        const landing = document.createElement('chat-window');
        landing.innerHTML = '<div class="welcome-grow-container"><div class="aurora-outer-container" style="height:100px;filter:blur(12px);background:black"><div class="aurora-bg">native</div></div><div class="nl-blob nl-bg-blob" style="filter:blur(146px)"></div><div class="nl-blob nl-fg-blob" style="filter:blur(116px)"></div><div class="lm-glow"><button class="lm-safe-btn">keep</button></div><div class="blur-bg visible-primary-message" style="background:rgba(15,15,15,0.9);backdrop-filter:blur(10px)"></div></div><input-area-v2></input-area-v2>';
        document.body.append(landing);
        const outer = landing.querySelector('.aurora-outer-container');
        const inner = landing.querySelector('.aurora-bg');
        const composer = landing.querySelector('input-area-v2');
        const before = readStyle(composer).backgroundImage;
        document.documentElement.dataset.kiminoPalette = 'ocean';
        const after = readStyle(composer).backgroundImage;
        const glow = landing.querySelector('.lm-glow');
        const bgBlob = landing.querySelector('.nl-bg-blob');
        const fgBlob = landing.querySelector('.nl-fg-blob');
        const blurBg = landing.querySelector('.blur-bg');
        const safeBtn = landing.querySelector('.lm-safe-btn');
        const result = {
          before,
          after,
          native: readStyle(inner).visibility,
          blur: readStyle(outer).filter,
          outer: readStyle(outer).backgroundImage,
          glowBefore: readStyle(glow, '::before').display,
          glowAfter: readStyle(glow, '::after').display,
          safeBtn: readStyle(safeBtn).visibility,
          bgBlobVis: readStyle(bgBlob).visibility,
          bgBlobFilter: readStyle(bgBlob).filter,
          fgBlobVis: readStyle(fgBlob).visibility,
          fgBlobFilter: readStyle(fgBlob).filter,
          blurBgBf: readStyle(blurBg).backdropFilter,
          blurBgColor: readStyle(blurBg).backgroundColor
        };
        delete document.documentElement.dataset.kiminoPalette;
        landing.remove();
        fogStyle.remove();
        return result;
      });
      assert.match(aurora.before, /radial-gradient.*189, 162, 242/);
      assert.match(aurora.after, /124, 192, 255/);
      assert.equal(aurora.native, 'hidden');
      assert.equal(aurora.blur, 'none');
      assert.equal(aurora.outer, 'none');
      assert.equal(aurora.glowBefore, 'none');
      assert.equal(aurora.glowAfter, 'none');
      assert.equal(aurora.safeBtn, 'visible');
      assert.equal(aurora.bgBlobVis, 'hidden');
      assert.equal(aurora.bgBlobFilter, 'none');
      assert.equal(aurora.fgBlobVis, 'hidden');
      assert.equal(aurora.fgBlobFilter, 'none');
      assert.equal(aurora.blurBgBf, 'none');
      assert.equal(aurora.blurBgColor, 'rgba(0, 0, 0, 0)');

      const atSaved = await page.evaluate(() => {
        const ic = document.querySelector('input-container');
        const area = document.querySelector('input-area-v2');
        const prev = { icStyle: ic.getAttribute('style') || '', areaStyle: area.getAttribute('style') || '' };
        ic.style.cssText = 'position:fixed;left:320px;top:520px;bottom:auto;width:660px';
        area.style.cssText = 'height:280px;box-sizing:border-box';
        const container = document.createElement('div');
        container.className = 'cdk-overlay-container';
        container.style.cssText = 'position:fixed;inset:0;z-index:1000;pointer-events:none';
        const bbox = document.createElement('div');
        bbox.className = 'cdk-overlay-connected-position-bounding-box';
        bbox.style.cssText = 'position:absolute;top:800px;left:52px;width:1200px;height:90px;max-height:90px';
        const pane = document.createElement('div');
        pane.className = 'cdk-overlay-pane at-mentions-menu-redesign-panel';
        pane.style.cssText = 'position:static;max-height:100%';
        const panel = document.createElement('infinite-scroller');
        panel.id = 'at-mentions-v2-panel';
        panel.className = 'at-mentions-v2-panel';
        panel.setAttribute('role', 'menu');
        panel.style.cssText = 'display:block;overflow-y:auto;max-height:90px';
        for (let i = 0; i < 8; i++) {
          const item = document.createElement('button');
          item.className = 'at-mentions-v2-item' + (i === 0 ? ' at-mentions-v2-item--active' : '');
          item.setAttribute('role', 'menuitem');
          item.style.cssText = 'display:block;width:100%;height:38px;border:0;background:transparent;text-align:left';
          item.innerHTML = `<span class="at-mentions-v2-item-title">Item ${i}</span> <span class="at-mentions-v2-item-subtitle">Desc ${i}</span>`;
          panel.append(item);
        }
        pane.append(panel);
        bbox.append(pane);
        container.append(bbox);
        document.body.append(container);
        return prev;
      });
      await page.waitForSelector('.cdk-overlay-pane[data-kg-at-placement="above"]', { state: 'attached' });
      const atAbove = await page.evaluate(() => {
        const pane = document.querySelector('.cdk-overlay-pane.at-mentions-menu-redesign-panel');
        const panel = document.getElementById('at-mentions-v2-panel');
        const comp = document.querySelector('input-area-v2');
        return {
          pane: pane.getBoundingClientRect().toJSON(),
          panel: panel.getBoundingClientRect().toJSON(),
          comp: comp.getBoundingClientRect().toJSON()
        };
      });
      assert.ok(atAbove.pane.bottom <= atAbove.comp.top - 7, 'above placement must clear the tall composer');
      assert.ok(atAbove.panel.height >= 200, 'above placement must un-crush panel height >= 200px');
      assert.ok(atAbove.pane.top >= 10, 'above placement must stay inside top margin');
      assert.ok(Math.abs(atAbove.panel.width - atAbove.comp.width) <= 2, 'panel width must match composer width');

      await page.evaluate(() => {
        document.querySelector('input-container').style.top = '180px';
        document.querySelector('input-area-v2').style.height = '66px';
      });
      await page.waitForSelector('.cdk-overlay-pane[data-kg-at-placement="below"]', { state: 'attached' });
      const atBelow = await page.evaluate(() => {
        const pane = document.querySelector('.cdk-overlay-pane.at-mentions-menu-redesign-panel');
        const panel = document.getElementById('at-mentions-v2-panel');
        const comp = document.querySelector('input-area-v2');
        return {
          placement: pane.getAttribute('data-kg-at-placement'),
          pane: pane.getBoundingClientRect().toJSON(),
          panel: panel.getBoundingClientRect().toJSON(),
          comp: comp.getBoundingClientRect().toJSON()
        };
      });
      assert.equal(atBelow.placement, 'below');
      assert.ok(atBelow.pane.top >= atBelow.comp.bottom + 7, 'below placement must clear short composer');
      assert.ok(atBelow.panel.height >= 200, 'below placement must allow >= 200px height');

      await page.evaluate(() => window.changeSkin(false));
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.cdk-overlay-pane.at-mentions-menu-redesign-panel').getAttribute('data-kg-at-placement'), null);
      await page.evaluate((saved) => {
        window.changeSkin(true);
        document.querySelector('.cdk-overlay-container')?.remove();
        const ic = document.querySelector('input-container');
        const area = document.querySelector('input-area-v2');
        if (saved.icStyle) ic.setAttribute('style', saved.icStyle); else ic.removeAttribute('style');
        if (saved.areaStyle) area.setAttribute('style', saved.areaStyle); else area.removeAttribute('style');
      }, atSaved);
      await page.waitForTimeout(100);
      const solid = await page.evaluate(() => {
        const root = document.documentElement;
        const surface = document.querySelector('model-response');
        const glass = readStyle(surface).backdropFilter;
        root.dataset.kiminoStyle = 'solid';
        root.dataset.kiminoPalette = 'ocean';
        const result = { glass, solid: readStyle(surface).backdropFilter, color: readStyle(surface).backgroundColor };
        delete root.dataset.kiminoStyle;
        delete root.dataset.kiminoPalette;
        return result;
      });
      assert.match(solid.glass, /blur/);
      assert.equal(solid.solid, 'none');
      assert.equal(solid.color, 'rgb(20, 29, 43)');
      await page.evaluate(() => {
        const query = document.querySelector('user-query');
        const copy = document.createElement('button');
        copy.setAttribute('aria-label', '复制提示');
        copy.style.cssText = 'position:fixed;left:420px;top:190px';
        query.append(copy);
        const pending = document.createElement('model-response');
        pending.id = 'pending-thought';
        pending.innerHTML = '<model-thoughts><details class="thought-container"><summary>Reacting to the new image</summary><p>Expanded thought</p></details></model-thoughts>';
        document.querySelector('main').append(pending);
        copy.click();
        const toast = document.createElement('mat-snack-bar-container');
        toast.style.cssText = 'position:fixed;right:8px;top:8px;padding:8px;background:#222';
        toast.innerHTML = '<div role="status">已复制提示<button>发起新对话</button></div>';
        document.body.append(toast);
      });
      await page.waitForSelector('[data-kg-copy-toast]', {state:'attached'});
      await page.waitForSelector('#pending-thought[data-kg-thinking-only]', {state:'attached'});
      const layout = await page.evaluate(() => {
        const toast = document.querySelector('[data-kg-copy-toast]');
        const anchor = document.querySelector('[aria-label="复制提示"]');
        return {
          gap: anchor.getBoundingClientRect().top - toast.getBoundingClientRect().bottom,
          background: readStyle(document.querySelector('#pending-thought')).backgroundColor,
          disclosure: readStyle(document.querySelector('#pending-thought details')).display,
          action: toast.querySelector('button').textContent
        };
      });
      assert.ok(Math.abs(layout.gap - 8) < 2);
      assert.equal(layout.background, 'rgba(0, 0, 0, 0)');
      assert.equal(layout.disclosure, 'block');
      assert.equal(layout.action, '发起新对话');
      await page.evaluate(() => {
        document.querySelector('#pending-thought').insertAdjacentHTML('beforeend', '<message-content><p>Answer arrived</p></message-content>');
      });
      await page.waitForSelector('#pending-thought:not([data-kg-thinking-only])', {state:'attached'});
      assert.notEqual(await page.locator('#pending-thought').evaluate(el => readStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'receiving message-content must clear thinking-only transparency');
      const geckoOffload = await page.evaluate(() => {
        const root = document.documentElement;
        root.dataset.kgEngine = 'gecko';
        const res = {
          shadows: ['.user-query-bubble-with-background','model-response'].map(s => readStyle(document.querySelector(s)).boxShadow),
          cardBlur: readStyle(document.querySelector('model-response')).backdropFilter,
          composerBlur: readStyle(document.querySelector('input-area-v2')).backdropFilter
        };
        delete root.dataset.kgEngine;
        return res;
      });
      assert.equal(geckoOffload.cardBlur, 'none');
      assert.deepEqual(geckoOffload.shadows, ['none', 'none']);
      assert.match(geckoOffload.composerBlur, /blur\(8px\)/);
      const filters = await page.evaluate(() => {
        const banner = document.createElement('div');
        banner.className = 'inline-upgrade-banner-row';
        document.body.append(banner);
        const root = document.documentElement;
        root.dataset.kiminoStyle = 'solid';
        const result = ['chromium', 'gecko'].flatMap(engine => {
          root.dataset.kgEngine = engine;
          return [banner, document.querySelector('[aria-label="复制提示"]'),
            document.querySelector('model-response'), document.querySelector('input-area-v2')]
            .map(node => readStyle(node).backdropFilter);
        });
        delete root.dataset.kgEngine;
        delete root.dataset.kiminoStyle;
        banner.remove();
        return result;
      });
      assert.deepEqual(filters, Array(8).fill('none'), 'solid mode leaves no per-button or pinned backdrop');
      assert.equal(await page.locator('pre').first().evaluate(el => readStyle(el).backdropFilter), 'none');
      await page.evaluate(() => {
        document.querySelector('[data-kg-copy-toast]').remove();
        document.querySelector('#pending-thought').remove();
        document.querySelector('[aria-label="复制提示"]').remove();
      });
    }
    await page.waitForTimeout(1200);
    if (!baseline) assert.deepEqual(await page.evaluate(() => window.readSurfaces()), await page.evaluate(() => window.unmarkedSurfaces), 'annotation must not change native surface appearance');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
    const before = await metric();
    const samples = await page.evaluate(async () => {
      const result = { maxFrameMs: 0, blurChanges: 0, disabledFrames: 0, samples: 0, toggleGeometryChanges: 0, toggleShadowFrames: 0 };
      let last = performance.now();
      window.styleReads = 0;
      const start = last;
      const sample = now => {
        result.maxFrameMs = Math.max(result.maxFrameMs, now - last); last = now;
        const bubble = document.querySelector('.user-query-bubble-with-background');
        const toggle = document.querySelector('.luminous-toggle-button');
        if (JSON.stringify(window.toggleGeometry(toggle)) !== JSON.stringify(window.nativeToggleGeometry)) result.toggleGeometryChanges++;
        const chrome = [toggle.parentElement, toggle, ...toggle.querySelectorAll('.luminous-edge-left, .luminous-edge-right')];
        if (chrome.some(el => [null, '::before', '::after'].some(pseudo => {
          const cs = window.readStyle(el, pseudo);
          return cs.backgroundImage !== 'none' || cs.boxShadow !== 'none';
        }))) result.toggleShadowFrames++;
        if (!window.readStyle(bubble).backdropFilter.includes('blur(18px)') ||
            !window.readStyle(document.querySelector('model-response')).backdropFilter.includes('blur(18px)') ||
            !window.readStyle(document.querySelector('input-area-v2')).backdropFilter.includes('blur(16px)')) result.blurChanges++;
        if ([...document.styleSheets].some(s => s.disabled)) result.disabledFrames++;
        result.samples++;
        if (now - start < 1500) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      document.querySelector('.luminous-toggle-button').click();
      await new Promise(r => setTimeout(r, 1600));
      result.styleReads = window.styleReads;
      return result;
    });
    const after = await metric();
    const report = { baseline, ...samples, recalcMs: (after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000, layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000, errors };
    fs.writeFileSync(path.join(out, baseline ? 'skin-baseline.json' : 'skin-current.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (baseline) return;
    assert.equal(samples.disabledFrames, 0, 'skin sheet must remain enabled during and after toggling');
    assert.equal(samples.blurChanges, 0, 'bubble blur must remain constant');
    assert.equal(samples.toggleGeometryChanges, 0, 'toggle must retain native geometry in every sampled frame, before/after annotation');
    assert.equal(samples.toggleShadowFrames, 0, 'toggle chrome must not contain left/right black gradients or glow');
    assert.ok(samples.styleReads < 150, 'toggle must not scan computed styles across chat history');
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('bard-sidenav [data-kg-expand-btn]').count(), 0);
    assert.equal(await page.locator('input-area-v2').getAttribute('data-kg'), 'composer');
    assert.deepEqual(await page.locator('.host-text-toggle').evaluate(el => window.toggleGeometry(el)),
      await page.evaluate(() => window.nativeTextToggleGeometry));
    await page.locator('.luminous-toggle-button').first().focus();
    assert.equal(await page.locator('.luminous-toggle-button').first().evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
    assert.equal(await page.locator('pre').first().evaluate(el => getComputedStyle(el, '::before').backgroundColor), 'rgb(100, 50, 70)');
    assert.notEqual(await page.locator('.gradient-art').first().evaluate(el => getComputedStyle(el).backgroundImage), 'none');
    assert.equal(await page.locator('img.gem-attachment-style-img').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
    assert.equal(await page.locator('.quoted-text').evaluate(el => getComputedStyle(el).borderTopWidth), '0px');
    assert.equal(await page.locator('.quoted-text').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
    assert.equal(await page.locator('pre code').first().evaluate(el => getComputedStyle(el).backdropFilter), 'none');
    assert.ok(await page.locator('img.gem-attachment-style-img').evaluate(el => el.complete && el.naturalWidth > 0));
    await page.locator('.luminous-toggle-container').first().screenshot({ path: path.join(out, 'skin-toggle.png') });
    // Repeated/keyboard-style clicks, then message edit mode, must retain the composer anchor.
    await page.evaluate(async () => { for (let i = 0; i < 4; i++) { document.querySelector('.luminous-toggle-button').click(); await new Promise(r => setTimeout(r, 45)); } });
    await page.waitForTimeout(900);
    await page.locator('.luminous-toggle-button').first().press('Enter');
    await page.waitForTimeout(650);
    await page.evaluate(() => { const form = document.createElement('div'); form.className = 'edit-form rich-edit-form'; form.innerHTML = '<rich-textarea class="edit-rich-textarea"><div class="ql-editor">editing</div></rich-textarea>'; document.querySelector('user-query-content').replaceChildren(form); });
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.edit-form').getAttribute('data-kg'), 'bubble');
    assert.equal(await page.locator('.edit-rich-textarea').getAttribute('data-kg'), null);
    assert.equal(await page.locator('input-area-v2').getAttribute('data-kg'), 'composer');
    await page.setViewportSize({ width: 900, height: 900 });
    await page.waitForTimeout(250);
    // A third-party dark-mode fallback sheet (Dark Reader / Gloom Dark Mode) is
    // neutralized while the skin is active and restored when the skin is disabled.
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.className = 'dm-m2 dm-fb';
      style.textContent = 'html, body, body :not(iframe):not(div[style^="position:absolute;top:0;left:-"]) { background-color: #181a1b !important; border-color: #776e62 !important; color: #e8e6e3 !important; } html, body { opacity: 1 !important; transition: none !important; }';
      const inactive = style.cloneNode(true);
      inactive.className = 'darkreader--fallback';
      const unrelated = style.cloneNode(true);
      unrelated.className = 'site-fallback';
      unrelated.textContent = 'body :not(iframe) { outline-color: red !important }';
      document.head.append(inactive, unrelated);
      inactive.sheet.disabled = true;
      document.head.append(style);
    });
    await page.waitForTimeout(80);
    assert.equal(await page.locator('style.dm-fb').evaluate(el => el.sheet.disabled), true, 'dark-mode fallback sheet must be disabled while the skin is active');
    assert.notEqual(await page.locator('bard-sidenav').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(24, 26, 27)');
    await page.evaluate(() => {
      const old = document.querySelector('style.dm-fb');
      const replacement = old.cloneNode(true);
      old.remove();
      document.head.append(replacement);
    });
    await page.waitForTimeout(80);
    assert.equal(await page.locator('style.dm-fb').evaluate(el => el.sheet.disabled), true, 'reinserted dark-mode fallback sheet must be disabled too');
    await page.evaluate(() => window.changeSkin(false));
    await page.waitForTimeout(150);
    assert.equal(await page.locator('html').evaluate(el => el.classList.contains('kimino-dream-active')), false);
    assert.equal(await page.locator('style.dm-fb').evaluate(el => el.sheet.disabled), false, 'disabling the skin restores the third-party fallback sheet');
    assert.deepEqual(await page.evaluate(() => {
      const a = document.querySelector('style.darkreader--fallback');
      const b = document.querySelector('style.site-fallback');
      const states = [a.sheet.disabled, b.sheet.disabled];
      a.remove(); b.remove(); document.querySelector('style.dm-fb').remove();
      return states;
    }), [true, false], 'do not enable an already disabled sheet or change site styles');
    assert.equal(await page.locator('model-response').first().getAttribute('style'), null);
    assert.equal(await page.locator('#kimino-static-fade').count(), 0);
    assert.equal(await page.locator('html').evaluate(el => el.style.getPropertyValue('--kg-column-width')), '');
    assert.equal(await page.locator('model-response').nth(1).evaluate(el => el.style.maxWidth), '680px');
    await page.evaluate(() => { document.querySelector('.chat-history').append(window.makeTurn(61)); });
    await page.waitForTimeout(140);
    assert.equal(await page.locator('model-response').last().getAttribute('data-kg'), null, 'native mode does no annotation');
    await page.evaluate(() => window.changeSkin(true));
    await page.setViewportSize({ width: 1365, height: 900 });
    await page.waitForTimeout(250);
    assert.equal(await page.locator('model-response').last().getAttribute('data-kg'), 'card');
    // Editing text inside an existing response must not rescan every surface.
    await page.evaluate(() => { window.styleReads = 0; document.querySelector('message-content p').firstChild.data += ' streamed'; });
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => window.styleReads) < 20);
    // A class-drifted bubble keeps its semantic fallback, without an all-page scan.
    await page.evaluate(() => {
      const turn = window.makeTurn(62);
      const bubble = turn.querySelector('.user-query-bubble-with-background');
      bubble.className = 'host-bubble-variant';
      bubble.style.cssText = 'display:block;height:90px;background-color:rgb(30,30,30)';
      document.querySelector('.chat-history').append(turn);
    });
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.host-bubble-variant').getAttribute('data-kg'), 'bubble');
    await page.evaluate(() => {
      const scroller = document.querySelector('.chat-history');
      const shell = document.createElement('div');
      shell.id = 'host-mask';
      shell.style.maskImage = 'linear-gradient(black, black)';
      scroller.replaceWith(shell);
      shell.append(scroller);
      const turn = document.createElement('model-response');
      turn.id = 'structured-turn';
      turn.innerHTML = '<model-thoughts><div class="markdown">Thinking</div></model-thoughts>';
      scroller.append(turn);
    });
    await page.waitForSelector('#structured-turn[data-kg-thinking-only]', {state:'attached'});
    await page.locator('#structured-turn').evaluate(el => el.insertAdjacentHTML('beforeend',
      '<structured-content>Answer</structured-content>'));
    await page.waitForSelector('#structured-turn:not([data-kg-thinking-only])', {state:'attached'});
    assert.equal(await page.locator('#host-mask').evaluate(el => getComputedStyle(el).maskImage), 'none');
    const oldMask = await page.locator('#kimino-static-fade').evaluate(el => el.style.cssText);
    await page.evaluate(() => {
      window.scrollStyleWrites = 0;
      window.scrollStyleObserver = new MutationObserver(records => { window.scrollStyleWrites += records.length; });
      window.scrollStyleObserver.observe(document.body, { attributes: true, attributeFilter: ['style'], subtree: true });
    });
    await page.locator('.chat-history').evaluate(el => { el.scrollTop += 180; });
    await page.waitForTimeout(150);
    assert.equal(await page.locator('#kimino-static-fade').evaluate(el => el.style.cssText), oldMask, 'fade plane must remain static while content scrolls');
    assert.equal(await page.evaluate(() => { window.scrollStyleObserver.disconnect(); return window.scrollStyleWrites; }), 0, 'scroll must not rewrite any element styles');
    assert.equal(await page.locator('model-response').first().evaluate(el => el.style.getPropertyValue('mask-image')), '');
    // Virtualized chats add controls while scrolling. No whole-column scan, sync layout or
    // style mutation should be necessary, regardless of refresh rate or machine speed.
    const stream = await page.evaluate(async () => {
      const scroller = document.querySelector('.chat-history');
      const cards = [...scroller.querySelectorAll('model-response')];
      const rect = Element.prototype.getBoundingClientRect;
      const all = Document.prototype.querySelectorAll;
      const descendants = Element.prototype.querySelectorAll;
      const editor = document.querySelector('.ql-editor');
      const content = document.querySelector('message-content');
      let reads = 0, scans = 0, writes = 0;
      const watch = new MutationObserver(rows => { writes += rows.length; });
      watch.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style'] });
      const intervals = [];
      try {
        Element.prototype.getBoundingClientRect = function () { reads++; return rect.call(this); };
        Document.prototype.querySelectorAll = function (s) { if (s.includes('model-response')) scans++; return all.call(this, s); };
        Element.prototype.querySelectorAll = function (selector) {
          if (this.localName === 'model-response') scans++;
          return descendants.call(this, selector);
        };
        let last;
        for (let i = 0; i < 100; i++) {
          const now = await new Promise(requestAnimationFrame);
          if (last) intervals.push(now - last);
          last = now;
          scroller.scrollTop += 35;
          if (i % 4 === 0) {
            const button = document.createElement('button');
            button.setAttribute('aria-label', 'Show more');
            cards[i / 4].append(button);
            editor.textContent = 'typing ' + i;
            content.insertAdjacentHTML('beforeend', '<div><button aria-label="Expand">+</button></div>');
          }
        }
        await new Promise(resolve => setTimeout(resolve, 150));
        return { scans, reads, writes, frames: intervals.length, p95: intervals.sort((a, b) => a - b)[94],
          slow: intervals.filter(n => n >= 30).length, marked: cards[24].lastChild.hasAttribute('data-kg-expand-btn') &&
            content.lastChild.firstChild.hasAttribute('data-kg-expand-btn') };
      } finally {
        Element.prototype.getBoundingClientRect = rect;
        Document.prototype.querySelectorAll = all;
        Element.prototype.querySelectorAll = descendants;
        watch.disconnect();
      }
    });
    console.log('scroll + streaming', stream);
    assert.deepEqual([stream.scans, stream.reads, stream.writes, stream.marked], [0, 0, 0, true]);
    await page.locator('user-query').first().evaluate(node => { node.style.width = '646px'; });
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--kg-column-width') === '646px');
    assert.equal(await page.locator('model-response').nth(1).evaluate(el => el.getBoundingClientRect().width), 646);
    assert.equal(await page.locator('model-response').nth(1).evaluate(el => el.style.maxWidth), '680px');
    await page.evaluate(() => {
      document.querySelector('.chat-history').append(window.makeTurn(63));
      document.querySelector('user-query').remove();
    });
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--kg-column-width') === '720px');
    assert.equal(await page.locator('model-response').last().evaluate(el => el.getBoundingClientRect().width), 720);
    await page.locator('bard-sidenav').evaluate(el => { el.style.width = '280px'; });
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#kimino-dream-wallpaper').evaluate(el => el.style.left),
      await page.locator('bard-sidenav').evaluate(el => Math.round(el.getBoundingClientRect().right) + 'px'));
    await page.screenshot({ path: path.join(out, 'skin-browser.png') });
    await page.evaluate(() => {
      history.pushState({}, '', '/usage');
      document.querySelector('main').insertAdjacentHTML('beforeend', '<section id="usage-fixture" style="background:rgba(20,20,20,.6);backdrop-filter:blur(12px)"><h2>用量限额</h2><ul><li>当前用量 已使用 50% 重置时间：12:30</li></ul></section>');
    });
    const shell = page.locator('#usage-fixture');
    await page.locator('#usage-fixture [data-kg="usage-card"]').waitFor();
    assert.equal(await shell.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await shell.evaluate(el => getComputedStyle(el).backdropFilter), 'none');
    assert.notEqual(await shell.locator('li').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    await page.evaluate(() => {
      document.querySelector('input-container').innerHTML =
        '<div class="future-pill" style="background:#111"><rich-textarea></rich-textarea></div>';
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><rich-textarea></rich-textarea></div>');
    });
    await page.waitForSelector('.future-pill[data-kg="composer"]', {state:'attached'});
    assert.match(await page.locator('.future-pill').evaluate(el => getComputedStyle(el).backdropFilter), /blur/);
    assert.equal(await page.locator('[role="dialog"] [data-kg="composer"]').count(), 0);
    assert.deepEqual(errors, [], 'no late errors during edit, toggle, scroll, resize or cleanup');
    console.log('PASS: continuous blur, no stylesheet swap, scoped work, repeated toggle, edit/composer, attachment, code decoration, disable/re-enable, streaming.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
