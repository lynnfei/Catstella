#!/usr/bin/env node
'use strict';
// Isolated Playwright verification for 0.9.0-B (Mini Dock + 3-step OOBE) and 0.9.0-C (AGY /theme HUD wiring).
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function visibleCjk(locator) {
  return locator.evaluate(root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const hits = new Set();
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const el = node.parentElement;
      if (/[㐀-鿿]/.test(node.data) && el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
        hits.add(node.data.trim());
    }
    for (const el of root.querySelectorAll('[title],[aria-label],[placeholder]')) {
      if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue;
      for (const key of ['title','aria-label','placeholder']) {
        const val = el.getAttribute(key);
        if (val && /[㐀-鿿]/.test(val)) hits.add(val);
      }
    }
    return [...hits];
  });
}

const repoRoot = path.resolve(__dirname, '..');
const petRoot = path.join(repoRoot, 'src-tauri', 'frontend-dist');
const hudRoot = path.join(repoRoot, 'src-tauri', 'settings-hud');

function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.css') return 'text/css; charset=utf-8';
  if (ext === '.js' || ext === '.cjs') return 'text/javascript; charset=utf-8';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.png') return 'image/png';
  return 'application/octet-stream';
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge',
    headless: true,
  });
  try {
    // 1. Verify Pet Window Mini Dock mode
    const petPage = await browser.newPage({ viewport: { width: 420, height: 520 } });
    const petErrors = [];
    petPage.on('pageerror', (e) => petErrors.push(e.message));
    await petPage.route('https://pet.test/**', (route) => {
      const rel = new URL(route.request().url()).pathname.replace(/^\/+/, '');
      if (path.basename(rel) === 'tauri-widget-api.js') {
        return route.fulfill({ contentType: 'text/javascript', body: '' });
      }
      const file = path.join(petRoot, rel);
      return route.fulfill({ path: file, contentType: mimeFor(file) });
    });
    await petPage.addInitScript(() => {
      window.__commands = [];
      window.__saves = [];
      let sub = null;
      const baseSnap = {
        state: 'idle',
        facing: 'right',
        dockSide: 'right',
        artVersion: '1',
        displayScale: 220,
        visibility: { visible: true, effectiveForeground: 'host' },
        settings: {
          characterPack: 'gemini-star-v1',
          scale: 220,
          bubbleOn: true,
          bubblePage: 'quota',
          sideQuotaEnabled: true,
          sideQuotaMode: 'remaining',
          sideQuotaSource: 'agy',
          desktopPresentation: 'pet',
          ambientChatter: false,
          reducedMotion: true,
          sound: false,
          volume: 0.35,
          easterEggs: true,
        },
        dreamSkin: { themePreset: 'violet', enabled: false },
        quotaWindows: {
          fiveHour: 76,
          weekly: 64,
          modelInfo: { name: 'Gemini 4 Neon', thinking: 'High', orchestrator: false },
        },
        ledger: { today: { steps: 3, tokens: { total: 1000, input: 600, output: 400 } } },
        dialogue: { idle: ['喵~'], 'update-notice': ['新版本 {version}'] },
        characterPacks: [{ id: 'gemini-star-v1', frames: { idle: '../../assets/ui/effects/sparkle.svg' } }],
      };
      window.__petLocale = effectiveLocale => sub(structuredClone({ ...baseSnap, effectiveLocale,
        dialogue: { idle: [effectiveLocale === 'en-US' ? 'Meow!' : '喵~'] } }));
      window.__pushSnap = (patch) => {
        Object.assign(baseSnap.settings, patch);
        if (sub) sub(structuredClone(baseSnap));
      };
      window.widgetApi = {
        get: async () => structuredClone(baseSnap),
        subscribe: (fn) => { sub = fn; return () => {}; },
        save: async (patch) => {
          window.__saves.push(patch);
          Object.assign(baseSnap.settings, patch);
          if (sub) sub(structuredClone(baseSnap));
          return structuredClone(baseSnap);
        },
        rememberBubble: () => {},
        ready: () => {},
        hit: () => {},
        pointer: async () => ({}),
        drag: () => {},
        command: (action) => { window.__commands.push(action); },
        onStep: () => {},
        onReaction: () => {},
        canChatter: async () => false,
      };
    });

    await petPage.goto('https://pet.test/src/renderer/index.html');
    await petPage.waitForSelector('#mascot[data-presentation="pet"]');
    assert.equal(await petPage.locator('#mini-dock').isHidden(), true);

    // Verify gauge hides smoothly during drag
    await petPage.evaluate(() => {
      document.querySelector('#side-widget-slot')?.setAttribute('data-dragging', 'true');
    });
    assert.equal(
      await petPage.locator('#side-widget-slot .side-widget-shell').evaluate((el) => getComputedStyle(el).opacity),
      '0'
    );
    await petPage.evaluate(() => {
      document.querySelector('#side-widget-slot')?.setAttribute('data-dragging', 'false');
    });

    // Switch to Mini Dock mode
    await petPage.evaluate(() => window.__pushSnap({ desktopPresentation: 'mini-dock' }));
    await petPage.waitForSelector('#mascot[data-presentation="mini-dock"]');
    assert.equal(await petPage.locator('#mini-dock').isVisible(), true);
    assert.equal(await petPage.locator('.agy-sleep-shell').isVisible(), false);
    assert.equal(await petPage.locator('#mini-dock-val').textContent(), '76%');

    // Hovering Mini Dock quota pill opens quota tooltip; clicking toggles tooltip instead of legacy Pet bubble
    await petPage.locator('#mini-dock-quota').hover();
    await petPage.waitForSelector('#side-widget-tooltip[data-open="true"]');
    assert.equal(await petPage.locator('#bubble').isVisible(), false);
    await petPage.locator('#mini-dock-quota').click();
    assert.equal(await petPage.locator('#bubble').isVisible(), false);

    // Click settings button & return-to-pet button
    await petPage.locator('#mini-dock-settings').click();
    assert.deepEqual(await petPage.evaluate(() => window.__commands), ['settings']);
    await petPage.locator('#mini-dock-pet').click();
    await petPage.waitForSelector('#mascot[data-presentation="pet"]');
    assert.equal(await petPage.evaluate(() => window.__saves.at(-1)?.desktopPresentation), 'pet');
    await petPage.evaluate(() => window.__petLocale('en-US'));
    await petPage.locator('#next').evaluate(el => el.click());
    await petPage.waitForFunction(() => document.querySelector('#title').textContent === 'Meow Talk', null, {timeout:3000});
    assert.equal(await petPage.locator('#meta').textContent(), 'Click me for another line');
    assert.equal(await petPage.locator('#bubble').isVisible(), true);
    assert.deepEqual(await visibleCjk(petPage.locator('body')), []);
    await petPage.evaluate(() => window.__petLocale('zh-CN'));
    assert.equal(await petPage.locator('#title').textContent(), '喵言喵语');
    assert.equal(await petPage.locator('#meta').textContent(), '点点本喵，再聊一句');
    assert.deepEqual(petErrors, []);
    await petPage.close();

    // 2. Verify Bento HUD OOBE (fresh install) + Antigravity native /theme sync
    const hudPage = await browser.newPage({ viewport: { width: 1180, height: 820 } });
    const hudErrors = [];
    hudPage.on('pageerror', (e) => hudErrors.push(e.message));
    await hudPage.route('https://hud.test/**', (route) => {
      const file = path.basename(new URL(route.request().url()).pathname);
      if (file === 'mock-wall.png') return route.fulfill({
        path: path.join(repoRoot, 'Antigravity-Dream-Skin/assets/wallpapers/gemini-character-sheet-v1/wallpaper.png'),
        contentType: 'image/png'
      });
      if (file === 'side-quota.js' || file === 'side-quota.css') {
        return route.fulfill({
          path: path.join(repoRoot, 'Antigravity-Cat-Widget', 'src', 'renderer', file),
          contentType: mimeFor(file),
        });
      }
      if (file === 'tauri-widget-api.js') {
        return route.fulfill({ contentType: 'text/javascript', body: '' });
      }
      const p = path.join(hudRoot, file);
      return route.fulfill({ path: p, contentType: mimeFor(p) });
    });
    await hudPage.addInitScript(() => {
      window.__hudSaves = [];
      let update;
      window.__hostCalls = [];
      let mockManagedThemes = [];
      const snap = {
        version: '0.9.0',
        settings: {
          oobeCompleted: false,
          desktopPresentation: 'pet',
          pieMenuEnabled: false,
          syncWallpaper: true,
          syncCharacter: true,
          sideQuotaEnabled: true,
        },
        dreamSkin: { enabled: false, themePreset: 'violet', wallpaperId: 'star-wall', opacity: 55 },
        wallpapers: [{ id: 'star-wall', title: '星语星空', preview: (() => {
          const c = document.createElement('canvas'), g = c.getContext('2d');
          const sky = g.createLinearGradient(0,0,280,120);
          sky.addColorStop(0,'#88a1d5'); sky.addColorStop(.5,'#fff1d5'); sky.addColorStop(1,'#eda6ad');
          g.fillStyle=sky; g.fillRect(0,0,300,150);
          g.beginPath(); g.arc(220,58,31,0,Math.PI*2); g.fillStyle='#fffceb'; g.fill();
          for (let i=0;i<3;i++) {
            g.beginPath(); g.moveTo(0,76+i*21); g.lineTo(90,28+i*42); g.lineTo(210,116);
            g.lineTo(300,18+i*38); g.lineTo(300,150); g.lineTo(0,150);
            g.fillStyle='#5254a744'; g.fill();
          }
          return c.toDataURL();
        })() }],
        characterPacks: [{ id: 'gemini-star-v1', name: '星语', preview: '' }],
        ledger: {},
      };
      window.widgetApi = {
        get: async () => structuredClone(snap),
        save: async (patch) => {
          window.__hudSaves.push(patch);
          const { dreamSkin, ...rest } = patch;
          Object.assign(snap.settings, rest);
          if (dreamSkin) Object.assign(snap.dreamSkin, dreamSkin);
          return structuredClone(snap);
        },
        subscribe: fn => { update = fn; window.__pushSnap = patch => update(structuredClone(Object.assign(snap, patch))); },
        onNavigate: () => {},
        command: async () => {},
        online: async () => ({ items: [] }),
        releaseNotes: async () => ({ version: '0.9.0', items: ['test'] }),
        host: async (action, payload) => {
          window.__hostCalls.push({ action, payload });
          if (action === 'themes-disable') { snap.thirdPartyActive = ''; return { ok: true }; }
        if (action === 'themes-list') return { items: [] };
        if (action === 'agy-theme-preview') {
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
            const grad = ctx.createLinearGradient(0,0,300,130);
            grad.addColorStop(0,'#506db8'); grad.addColorStop(.6,'#964775'); grad.addColorStop(1,'#f2a36f');
            ctx.fillStyle = grad; ctx.fillRect(0,0,300,150);
            for (let i = 0; i < 3; i++) {
              ctx.beginPath(); ctx.moveTo(0,100+i*15); ctx.bezierCurveTo(90,25+i*12,180,180,300,30+i*30);
              ctx.lineTo(300,150); ctx.lineTo(0,150); ctx.fillStyle='#0f1d4590'; ctx.fill();
            }
          return { preview: canvas.toDataURL() };
        }
          if (action === 'pack-preview') {
            return {
              name: '小屋 <b>示例</b>', author: { name: 'Demo' },
              character: true, wallpaper: true, palette: true, preset: 'ocean',
              characterId: 'cat', wallpaperId: 'pack-demo', frameCount: 1,
              wallpaperConflict: true
            };
          }
          if (action === 'agy-theme-status') {
            return {
              managedThemes: structuredClone(mockManagedThemes),
            otherThemePlugins: [{ dir:'other', name:'Other Theme', themes:[
                { id:'x', mode:'dark', file:'x.json', primary:'#e68139', background:'#1c2135', foreground:'#fbf7ff',
                  surfaces:['home','chat'], home:90,chat:63,column:0,copyId:'cat-edit-temp',revision:'test' },
                { id:'y', mode:'light', file:'y.json', primary:'#7b3655', surfaces:[], home:0,chat:0,column:0,copyId:'cat-edit-test',revision:'light' }
            ] }, { dir:'ocean', name:'Ocean', themes:[{ id:'tide', primary:'#31b2bc' }] },
              { dir:'rain', name:'Rain', themes:[{id:'sky', primary:'#6486d9'}] }],
              ffmpegAvailable: true,
            };
          }
          if (action === 'agy-theme-apply') return window.rejectPreset ? {ok:false,message:'未连接反重力'} : {ok:true,label:payload?.label || 'x',mode:'dark'};
          if (action === 'agy-theme-sync') {
            mockManagedThemes = [{ id: payload.id, label: payload.label, mode: 'dark', surfaces: ['home', 'chat'] }];
            return {
              ok: true,
              written: [{ id: payload.id, label: payload.label, mode: payload.mode }],
              notes: [],
              status: {
                managedThemes: structuredClone(mockManagedThemes),
                otherThemePlugins: [{ dir: 'other', name: 'Other Theme', themes: [{ id: 'x' }] }],
              },
            };
          }
          return { ok: true };
        },
      };
    });

    await hudPage.goto('https://hud.test/settings.html');
    await hudPage.waitForSelector('#oobeDlg[open]');
    // Release notes must NOT steal focus when OOBE opens on fresh install.
    assert.equal(await hudPage.locator('#releaseNotesDlg').evaluate((d) => d.open), false);

    // Step 1 -> select mini-dock -> Next
    await hudPage.locator('[data-oobe-pres="mini-dock"]').click();
    await hudPage.locator('#oobeNext').click();
    // Step 2 -> verify no localization/official-plugin wording -> keep native /theme -> Next
    const oobeStep2Text = await hudPage.locator('[data-oobe-step="2"]').textContent();
    assert.ok(!oobeStep2Text.includes('中文汉化'), 'OOBE must not mention removed localization');
    assert.ok(!oobeStep2Text.includes('官方插件'), 'OOBE must not use misleading 官方插件 wording');
    await hudPage.locator('[data-oobe-skin="native"]').click();
    await hudPage.locator('#oobeNext').click();
    // Step 3 -> enable pie menu -> Done
    await hudPage.locator('#oobePieMenu').click();
    await hudPage.locator('#oobeDone').click();
    await hudPage.waitForFunction(() => !document.querySelector('#oobeDlg').open);

    const oobePatch = await hudPage.evaluate(() => window.__hudSaves.at(-1));
    assert.equal(oobePatch.desktopPresentation, 'mini-dock');
    assert.equal(oobePatch.oobeCompleted, true);
    assert.equal(oobePatch.pieMenuEnabled, true);
    assert.equal(oobePatch.dreamSkin.enabled, false);

    // Selecting native /theme navigates to skin page and renders native sync card + read-only other plugin notice.
    await hudPage.waitForSelector('.page[data-p="skin"].on');
    await hudPage.waitForFunction(() => document.querySelector('#agyOtherPlugins')?.textContent.includes('Other Theme'));
    assert.equal(await hudPage.locator('#themeGallery .theme-tile').count(), 3);
    assert.equal(await hudPage.locator('#themeGallery .theme-tile:nth-child(2) .theme-art').getAttribute('data-source'), '配色示意');
    assert.equal(await hudPage.locator('#themesList .agy-readonly-theme-row').count(), 0);
    await hudPage.waitForSelector('#themeGallery .theme-tile:first-child img:not([hidden])');
    await hudPage.locator('#themeGallery .theme-tile').first().click();
    assert.equal(await hudPage.locator('#themeVariants button').count(), 2);
    await hudPage.locator('#themeVariants button').first().click();
    const opacity = () => hudPage.locator('#themePreviewArt').evaluate(el=>el.style.getPropertyValue('--scene-wall'));
    assert.equal(await opacity(),'0.63');
    await hudPage.locator('#viewHome').click();
    assert.equal(await opacity(),'0.9');
    await hudPage.locator('#viewChat').click();
    await hudPage.locator('#pinTheme').click();
    assert.equal(await hudPage.locator('#pinTheme').textContent(),'取消置顶');
    await hudPage.evaluate(()=>{window.rejectPreset=true;});
    await hudPage.locator('#applyTheme').click();
    await hudPage.waitForFunction(()=>document.querySelector('#editResult').textContent.includes('未连接'));
    await hudPage.evaluate(()=>{window.rejectPreset=false;});
    await hudPage.locator('#applyTheme').click();
    await hudPage.waitForFunction(()=>document.querySelector('#editResult').textContent.includes('已选中'));
    assert.deepEqual(await hudPage.evaluate(()=>window.__hostCalls.find(c=>c.action==='agy-theme-apply').payload),
      {plugin:'other',file:'x.json',revision:'test',keepMode:true,desiredThemeMode:'system'});
    assert.equal(await hudPage.evaluate(()=>window.__hostCalls.some(c=>['agy-theme-customize','agy-theme-follow'].includes(c.action))),false);
    // Verify 3-state Auto -> Light -> Dark -> Auto toggle & dual-slot preset controls
    assert.equal(await hudPage.locator('#mode').getAttribute('data-mode-pref'), 'auto');
    assert.equal(await hudPage.locator('#agySlotLight option').count() >= 1, true);
    assert.equal(await hudPage.locator('#agySlotDark option').count() >= 1, true);
    await hudPage.keyboard.press('Escape');
    await hudPage.locator('#mode').click();
    assert.equal(await hudPage.locator('#mode').getAttribute('data-mode-pref'), 'light');
    await hudPage.locator('#mode').click();
    assert.equal(await hudPage.locator('#mode').getAttribute('data-mode-pref'), 'dark');
    await hudPage.locator('#mode').click();
    assert.equal(await hudPage.locator('#mode').getAttribute('data-mode-pref'), 'auto');
    await hudPage.locator('#themeGallery .theme-tile').first().click();
    await hudPage.locator('#themeVariants button').last().click();
    await hudPage.waitForFunction(() => document.querySelector('#themePreviewHint').textContent.includes('「y」'));
    await hudPage.keyboard.press('Escape');
    assert.equal(await hudPage.evaluate(() => window.__hostCalls.some(c => c.action === 'agy-theme-sync')), false);
    // Exercise the original host renderer in a synthetic page, with no desktop connection.
    const surface = await browser.newPage();
    await surface.setContent('<main id="root" style="height:600px"></main>');
    await surface.addScriptTag({path:path.join(hudRoot,'wallpaper-light.js')});
    const renderer = require('node:fs').readFileSync(path.join(repoRoot,'Antigravity-Dream-Skin/src/host/theme.cjs'),'utf8');
    await surface.addScriptTag({content:renderer.slice(0, renderer.lastIndexOf('module.exports'))});
    const measured = await surface.evaluate(async () => {
      const light = createWallpaperLight();
      const test = async (wall,bg) => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = wall;
        ctx.fillRect(0,0,300,150);
        document.querySelector('#root').style.backgroundColor = bg;
        const result = await light.install(installTheme, {owner:'fixture',opacity:.82,scrim:.12,image:canvas.toDataURL(),
          wallpaperId:'scene',themePreset:'violet',outputMode:'transparent',fit:'cover',transition:'none',zoom:1});
        const skin = window.__agyDreamSkinV2;
        const dim = skin.catstellaDim;
        const layer = document.querySelector('#agy-dream-wallpaper-v2');
        const initial = Number(layer.style.opacity);
        skin.updateAppearance({opacity:dim(.4)});
        const ok = result.applied && dim(0)===0 && Number(layer.style.opacity)<initial && Math.abs(dim(.82)-initial)<.00001;
        skin.destroy();
        return ok ? initial : -1;
      };
      return [await test('white','black'),await test('black','black'),await test('white','white'),await test('black','white')];
    });
    await surface.close();
    assert.ok(measured.every(x=>x>0) && measured[0]<measured[1] && measured[2]>measured[3], JSON.stringify(measured));
    for (const width of [900,1180]) {
      await hudPage.setViewportSize({ width, height: 820 });
      assert.ok(await hudPage.evaluate(() => {
        const main = document.querySelector('#main-scroll');
        return main.scrollWidth <= main.clientWidth + 1;
      }), 'unexpected appearance overflow at ' + width);
    }
    await hudPage.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await hudPage.locator('#themeGallery .wall').first().evaluate(el => getComputedStyle(el).transitionDuration), '0s');
    await hudPage.emulateMedia({ reducedMotion: 'no-preference' });

    // Verify agySlots buttons are interactive, agyMode selector is removed (always both), and dual-slot bar is merged into .skin-mode-master
    assert.equal(await hudPage.locator('[data-group="agyMode"]').count(), 0);
    assert.equal(await hudPage.locator('.skin-mode-master #agySlotBar').count(), 1);
    await hudPage.locator('[data-group="agySlots"] [data-val="home"]').click();
    assert.equal(await hudPage.locator('[data-group="agySlots"] [data-val="home"]').evaluate((el) => el.classList.contains('on')), true);
    assert.ok(await hudPage.locator('#veilOpacity').isDisabled());
    await hudPage.locator('[data-group="agySlots"] [data-val="none"]').click();
    assert.equal(await hudPage.locator('[data-group="agySlots"] [data-val="none"]').evaluate((el) => el.classList.contains('on')), true);
    await hudPage.locator('[data-group="agySlots"] [data-val="home-chat"]').click();
    assert.equal(await hudPage.locator('[data-group="agySlots"] [data-val="home-chat"]').evaluate((el) => el.classList.contains('on')), true);
    assert.equal(await hudPage.locator('#agyReadVeil').isChecked(), true, 'read veil toggle must default to checked');
    assert.equal(await hudPage.locator('#agyFollowNative').isChecked(), true, 'native preset auto-follow must default to checked');
    assert.ok(await hudPage.locator('#veilOpacity').isEnabled());
    await hudPage.locator('#agyReadVeil').click();
    assert.ok(await hudPage.locator('#veilOpacity').isDisabled());
    assert.equal(await hudPage.locator('#veilValue').textContent(), '0%');
    await hudPage.locator('#agyReadVeil').click();
    assert.equal(await hudPage.locator('#veilValue').textContent(), '68%');
    if (process.env.CATSTELLA_HUD_SHOTS) {
      const shoot = async (selector, name) => {
        await hudPage.waitForTimeout(200);
        await hudPage.locator(selector).screenshot({ path: path.join(process.env.CATSTELLA_HUD_SHOTS, name + '.png') });
      };
      await shoot('#agyOtherPlugins', 'themes');
      await shoot('#agyNativeCard', 'native');
      await hudPage.locator('#mode').click();
      await shoot('.appearance-tools', 'appearance');
      await hudPage.locator('#mode').click();
    }
    assert.equal(await hudPage.locator('[data-group="agySlots"] [data-val="all"]').count(), 0, 'legacy three-slot option must be removed from UI');

    // Sync theme to Antigravity /theme plugin
    const nativeIds = [];
    for (const name of ['星语星空', '星语夜航']) {
      await hudPage.locator('#agyThemeLabel').fill(name);
      await hudPage.locator('#agyThemeSync').click();
      await hudPage.waitForFunction(n => document.querySelector('#agyThemeList')?.textContent.includes(n), name);
      nativeIds.push(await hudPage.evaluate(() => window.__hostCalls.filter(c => c.action === 'agy-theme-sync').at(-1).payload.id));
    }
    assert.notEqual(nativeIds[0], nativeIds[1], 'different Chinese labels must not overwrite the same palette ID');
    await hudPage.locator('#agyThemeLabel').fill('尚未确认');
    await hudPage.locator('#veilOpacity').evaluate(el => el.dispatchEvent(new Event('change')));
    await hudPage.waitForTimeout(420);
    assert.equal(await hudPage.evaluate(() => window.__hostCalls.some(c => c.action === 'agy-theme-sync' && c.payload.label === '尚未确认')), false);
    await hudPage.locator('#agyThemeLabel').fill('Starlight Test');
    await hudPage.locator('#agyThemeSync').click();
    await hudPage.waitForFunction(() => document.querySelector('#agyThemeList')?.textContent.includes('Starlight Test'));
    const syncStatusText = await hudPage.locator('#agyThemeStatus').textContent();
    assert.ok(!syncStatusText.includes('官方插件'), 'Sync status must not say 官方插件: ' + syncStatusText);
    const syncCall = await hudPage.evaluate(() => window.__hostCalls.filter((c) => c.action === 'agy-theme-sync').at(-1));
    assert.equal(syncCall.payload.label, 'Starlight Test');
    assert.equal(syncCall.payload.mode, 'both');
    assert.equal(syncCall.payload.homeWallpaper, 'star-wall');
    assert.equal(syncCall.payload.chatWallpaper, 'star-wall');
    assert.equal(syncCall.payload.disableCdpSkin, true);
    // Unified single smart-lighting toggle & single wallpaper visibility slider (no duplicate controls).
    assert.equal(await hudPage.locator('#nativeSmart').count(), 0);
    assert.equal(await hudPage.locator('#liveThemeLight').count(), 0);
    assert.equal(await hudPage.locator('#nativeWall').count(), 0);
    assert.equal(await hudPage.locator('#dreamEnabled').count(), 0);
    assert.equal(await hudPage.locator('#useHostAppearance').count(), 0);
    await hudPage.locator('#smartLight').click();
    await hudPage.waitForFunction(()=>document.querySelector('#smartHint').textContent.includes('壁纸明度'));
    assert.equal(await hudPage.locator('#smartLight').isChecked(),true);
    assert.equal(await hudPage.evaluate(()=>window.__hudSaves.some(p=>p.dreamSkin?.smartLight === true && p.dreamSkin?.liveThemeLight === true)),true);
    assert.equal(await hudPage.locator('#veilOpacity').isVisible(),false);
    await hudPage.evaluate(() => {
      const op = document.querySelector('#op');
      op.value = '84'; op.dispatchEvent(new Event('input')); op.dispatchEvent(new Event('change'));
    });
    await hudPage.waitForFunction(()=>window.__hostCalls.some(c=>c.action==='agy-theme-sync' && c.payload.chatOpacity===.84 && c.payload.darkVeil>c.payload.lightVeil));
    assert.equal(await hudPage.locator('#op').inputValue(),'84');
    if (process.env.CATSTELLA_HUD_SHOTS) await hudPage.locator('#agyNativeCard').screenshot({path:path.join(process.env.CATSTELLA_HUD_SHOTS,'smart.png')});
    await hudPage.locator('#smartLight').click();
    await hudPage.waitForFunction(()=>!document.querySelector('#smartLight').checked);
    assert.equal(await hudPage.locator('#veilOpacity').inputValue(),'68');

    // Native gradient strength is independent of wallpaper visibility and CDP scrim.
    const syncCountBefore = await hudPage.evaluate(() => window.__hostCalls.filter((c) => c.action === 'agy-theme-sync').length);
    await hudPage.evaluate(() => {
      const op = document.querySelector('#op');
      const veil = document.querySelector('#veilOpacity');
      op.value = '80'; op.dispatchEvent(new Event('change'));
      veil.value = '73'; veil.dispatchEvent(new Event('input')); veil.dispatchEvent(new Event('change'));
    });
    await hudPage.waitForFunction((prev) => window.__hostCalls.filter((c) => c.action === 'agy-theme-sync').length > prev, syncCountBefore);
    const autoSync = await hudPage.evaluate(() => window.__hostCalls.filter((c) => c.action === 'agy-theme-sync').at(-1));
    assert.equal(autoSync.payload.chatOpacity, 0.8, 'Visibility slider must directly control chatOpacity in /theme auto-sync');
    assert.equal(autoSync.payload.homeOpacity, 0.8, 'Visibility slider must directly control homeOpacity in /theme auto-sync');
    assert.equal(autoSync.payload.readVeilEnabled, true, 'Read veil toggle must be synced');
    assert.equal(autoSync.payload.readVeilOpacity, 0.73);
    assert.equal(await hudPage.locator('#veilValue').textContent(), '73%');
    assert.equal(await hudPage.evaluate(() => localStorage.getItem('catstella_native_veil_pct')), '73');
    assert.equal(await hudPage.locator('#scrim').inputValue(), '6');
    const hudWallOp = await hudPage.locator('#hudWallBg').evaluate((el) => Number(getComputedStyle(el).opacity));
    assert.ok(hudWallOp > 0.1, 'HUD preview wallpaper must not snap to 0 in native /theme mode: ' + hudWallOp);

    // Scenario A: CDP enabled, user picks Catstella's own native preset in Antigravity -> auto-linked native sync works!
    const syncCountBeforeAuto = await hudPage.evaluate(() => window.__hostCalls.filter((c) => c.action === 'agy-theme-sync').length);
    await hudPage.evaluate(() => window.__pushSnap({
      dreamSkin: { enabled: true, followNativePreset: true, outputMode: 'glass', themePreset: 'violet', wallpaperId: 'star-wall', opacity: 80, scrim: 50 },
      skinStatus: { connected: true, applied: false, reason: 'native-preset-follow', nativePresetActive: true, nativePreset: 'Starlight Test' },
    }));
    await hudPage.waitForFunction(() => document.querySelector('#agyModeBadge')?.textContent.includes('自动联动原生 /theme'));
    assert.equal(await hudPage.locator('#glassMode').isDisabled(), true, 'glassMode must disable while auto-linked to native /theme');
    await hudPage.evaluate(() => {
      const op = document.querySelector('#op');
      op.value = '64'; op.dispatchEvent(new Event('change'));
    });
    await hudPage.waitForFunction((prev) => window.__hostCalls.filter((c) => c.action === 'agy-theme-sync').length > prev, syncCountBeforeAuto);
    const linkedSync = await hudPage.evaluate(() => window.__hostCalls.filter((c) => c.action === 'agy-theme-sync').at(-1));
    assert.equal(linkedSync.payload.label, 'Starlight Test');
    assert.equal(linkedSync.payload.chatOpacity, 0.64);
    assert.equal(linkedSync.payload.disableCdpSkin, false, 'auto-linked native sync must preserve dreamSkin.enabled so Default resumes CDP');

    // Scenario B: CDP enabled, user switches to third-party native preset -> auto-follows host & scan surfaces third-party /theme plugin
    await hudPage.evaluate(() => window.__pushSnap({
      thirdPartyActive:'local-test',
      dreamSkin: { enabled: true, followNativePreset: true, outputMode: 'glass', themePreset: 'violet', wallpaperId: 'star-wall', opacity: 64, scrim: 50 },
      skinStatus: { connected: true, applied: false, reason: 'native-preset-follow', nativePresetActive: true, nativePreset: 'x' },
    }));
    await hudPage.waitForFunction(() => document.querySelector('#agyModeBadge')?.textContent.includes('已自动跟随'));
    assert.equal(await hudPage.locator('[data-group="skinMode"] [data-val="host"]').evaluate((el) => el.classList.contains('on')), true);
    await hudPage.locator('#themesRefresh').click();
    await hudPage.waitForFunction(() => document.querySelector('#themeGallery .theme-tile.on')?.textContent.includes('Other Theme') &&
      document.querySelector('#themesStatus')?.textContent.includes('第三方'));
    assert.ok((await hudPage.locator('#themesStatus').textContent()).includes('Antigravity 第三方 /theme 插件'));
    // In host/third-party mode, Catstella wallpaper & palette cards dim in place while smartLight stays interactive.
    assert.equal(await hudPage.locator('#palettePreviewCard').getAttribute('data-inactive'), 'true');
    assert.equal(await hudPage.locator('#wallGalleryCard').getAttribute('data-inactive'), 'true');
    assert.equal(await hudPage.locator('#agyNativeCard').getAttribute('data-inactive'), 'true');
    await hudPage.locator('#smartLight').check({force:true});
    await hudPage.waitForFunction(()=>window.__hudSaves.some(p=>p.dreamSkin?.liveThemeLight === true && p.dreamSkin?.smartLight === true));
    assert.equal(await hudPage.evaluate(()=>window.__hostCalls.some(c=>c.action==='agy-theme-follow')),false);

    // Failed Default/managed switches must leave the previously selected local theme intact.
    const previousSelection = () => hudPage.evaluate(()=>[
      window.__hostCalls.filter(c=>c.action==='themes-disable').length,
      window.__hudSaves.length,localStorage.getItem('catstella_skin_mode')]);
    const beforeFailure = await previousSelection();
    await hudPage.evaluate(()=>{window.rejectPreset=true;});
    for (const mode of ['cdp','native']) {
      await hudPage.locator('[data-group="skinMode"] [data-val="'+mode+'"]').click();
      await hudPage.waitForFunction(()=>!document.querySelector('[data-group="skinMode"] :disabled'));
      assert.deepEqual(await previousSelection(),beforeFailure,'failed switch changed local preferences: '+mode);
    }
    await hudPage.evaluate(()=>{window.rejectPreset=false;});

    // Clicking CDP mode card while on third-party native preset + local CDP theme disables local theme & reverts AGY to Default!
    const applyBeforeCdp = await hudPage.evaluate(() => window.__hostCalls.filter(c => c.action === 'agy-theme-apply').length);
    await hudPage.locator('[data-group="skinMode"] [data-val="cdp"]').click();
    await hudPage.waitForFunction((n) => window.__hostCalls.filter(c => c.action === 'agy-theme-apply').length > n, applyBeforeCdp);
    assert.equal(await hudPage.evaluate(() => window.__hostCalls.filter(c => c.action === 'agy-theme-apply').at(-1)?.payload?.target), 'default');
    assert.equal(await hudPage.evaluate(() => window.__hostCalls.some(c => c.action === 'themes-disable')), true);

    // Clicking Native mode card while CDP is connected & managed themes exist applies Catstella's managed preset!
    const applyBeforeNative = await hudPage.evaluate(() => window.__hostCalls.filter(c => c.action === 'agy-theme-apply').length);
    await hudPage.locator('[data-group="skinMode"] [data-val="native"]').click();
    await hudPage.waitForFunction((n) => window.__hostCalls.filter(c => c.action === 'agy-theme-apply').length > n, applyBeforeNative);
    assert.equal(await hudPage.evaluate(() => window.__hostCalls.filter(c => c.action === 'agy-theme-apply').at(-1)?.payload?.target), 'managed');
    await hudPage.locator('#smartLight').uncheck({force:true});

    // Restore clean non-following state for remaining assertions
    await hudPage.evaluate(() => window.__pushSnap({
      thirdPartyActive:'',
      dreamSkin: { enabled: false, themePreset: 'violet', wallpaperId: 'star-wall', opacity: 64, scrim: 50 },
      skinStatus: { connected: true, applied: false, reason: null, nativePresetActive: false, nativePreset: null },
    }));

    // Trigger unified content pack export
    await hudPage.locator('#packExportBtn').click();
    await hudPage.waitForFunction(() => document.querySelector('#agyThemeStatus')?.textContent.includes('已导出统一内容包'));
    assert.ok(await hudPage.evaluate(() => window.__hostCalls.some((c) => c.action === 'pack-export')));

    // Preview through the actual file picker and verify the HUD / host boundary.
    const previewPack = async () => {
      const [chooser] = await Promise.all([
        hudPage.waitForEvent('filechooser'), hudPage.locator('#packImportBtn').click()
      ]);
      await chooser.setFiles({name: 'demo.zip', mimeType: 'application/zip', buffer: Buffer.from('fixture')});
      await hudPage.waitForSelector('#packDlg[open]');
    };
    await previewPack();
    assert.equal(await hudPage.locator('#packName').textContent(), '小屋 <b>示例</b>');
    assert.equal(await hudPage.locator('#packSlots [name=wallpaper]').isChecked(), false);
    await hudPage.keyboard.press('Escape');
    await hudPage.waitForSelector('#packImportBtn:enabled');
    assert.equal(await hudPage.evaluate(() => window.__hostCalls.filter(c => c.action === 'pack-import').length), 0);
    await previewPack();
    await hudPage.locator('#packSlots [name=character]').uncheck();
    await hudPage.locator('#packSlots [name=palette]').uncheck();
    assert.equal(await hudPage.locator('#packApply').isDisabled(), true);
    await hudPage.locator('#packSlots [name=wallpaper]').check();
    await hudPage.locator('#packApply').click();
    await hudPage.waitForFunction(() => window.__hostCalls.some(c => c.action === 'pack-import'));
    const imported = await hudPage.evaluate(() => window.__hostCalls.find(c => c.action === 'pack-import').payload);
    assert.deepEqual(imported.slots, {wallpaper: true, character: false, palette: false});
    assert.equal(imported.copyWallpaper, true);
    assert.equal(imported.copyCharacter, false);

    await hudPage.evaluate(() => window.__pushSnap({
      thirdPartyActive:'local-test', dreamSkin: {enabled:true, themePreset:'violet'},
      quotaWindows:{online:true, fiveHour:0, weekly:72, observedAt:Date.now(),weeklyReset:'3 天后重置',claudeGpt:{fiveHour:64,weekly:87}},
      webCompanion:{online:true, quota:{fiveHourRemainingPct:88, weeklyUsedPct:30, displaySource:'official',fiveSampleAt:Date.now(),weekSampleAt:Date.now(),resetHint:'2 小时后重置'}}
    }));
    await hudPage.locator('[data-group="skinMode"] [data-val="host"]').click();
    await hudPage.waitForFunction(() => window.__hostCalls.some(c => c.action === 'themes-disable'));
    assert.deepEqual(await hudPage.evaluate(() => window.__hudSaves.at(-1)), {dreamSkin:{enabled:false}});
    await hudPage.locator('#side-nav .tab[data-p="quota"]').click();
    await hudPage.waitForFunction(() => document.querySelector('#q-web-5h').textContent.includes('88%'));
    assert.equal(await hudPage.locator('#q-gem-5h').textContent(), '0%');
    assert.equal(await hudPage.locator('#q-web-1w').textContent(), '70%');
    if (process.env.CATSTELLA_TEST_SCREENSHOTS) await hudPage.locator('.quota-sources').screenshot({
      path: path.join(process.env.CATSTELLA_TEST_SCREENSHOTS, 'desktop-quota.png')
    });
    await hudPage.evaluate(() => window.__pushSnap({
      quotaWindows:{online:false,stale:true,fiveHour:0}, webCompanion:{online:false,quota:{weeklyUsedPct:100}}
    }));
    await hudPage.waitForFunction(() => document.querySelector('#q-gem-5h').textContent === '—');
    assert.equal(await hudPage.locator('#q-web-1w').textContent(), '—');
    assert.equal(await hudPage.locator('.quota-tools .quota-forecast').count(), 1);
    if (process.env.CATSTELLA_HUD_SHOTS) await hudPage.locator('.quota-appearance').screenshot({
      path: path.join(process.env.CATSTELLA_HUD_SHOTS, 'quota.png')
    });

    // 3. Verify 0.9.0-D Quick Wheel 12-preset seed, search filter, and reorder on link page
    await hudPage.locator('#side-nav .tab[data-p="skin"]').click();
    await hudPage.waitForSelector('.page[data-p="skin"].on');
    assert.equal(await hudPage.locator('[data-group="theme"] button').count(), 8);

    await hudPage.locator('#side-nav .tab[data-p="link"]').click();
    await hudPage.waitForSelector('.page[data-p="link"].on');
    // Antigravity UI language toggle removed now that official Chinese is available.
    assert.equal(await hudPage.locator('[data-group="lang"]').count(), 0);
    // Antigravity host channel & Web bridge cards must appear ABOVE Quick Wheel (Pie Menu).
    const linkOrder = await hudPage.evaluate(() => {
      const hostTop = document.querySelector('#host-status-txt').getBoundingClientRect().top;
      const webTop = document.querySelector('#web-bridge-status').getBoundingClientRect().top;
      const pieTop = document.querySelector('#pieTitle').getBoundingClientRect().top;
      return { hostTop, webTop, pieTop };
    });
    assert.ok(linkOrder.hostTop < linkOrder.pieTop && linkOrder.webTop < linkOrder.pieTop, 'Host & Web bridge cards must sit above Pie Menu: ' + JSON.stringify(linkOrder));

    const host = await browser.newPage();
    await host.setContent('<main><button id="native">Settings</button><section data-agy-management-page><button title="Settings">Settings</button></section></main>');
    const {installLocalization} = require('../Antigravity-Dream-Skin/src/host/localize.cjs');
    const dict = require('../Antigravity-Dream-Skin/assets/localization/zh-CN.json');
    await host.evaluate(installLocalization, {owner:'catstella-tauri-zh',dict,preserveManagementPage:true});
    assert.equal(await host.locator('#native').textContent(), '设置');
    await host.evaluate(()=>{
      document.querySelector('section').insertAdjacentHTML('beforeend','<small aria-label="Settings">Settings</small>');
      document.querySelector('#native').firstChild.nodeValue='其他翻译';
    });
    assert.equal(await host.locator('section button').textContent(),'Settings');
    assert.equal(await host.locator('section button').getAttribute('title'),'Settings');
    assert.equal(await host.locator('section small').textContent(),'Settings');
    assert.equal(await host.locator('section small').getAttribute('aria-label'),'Settings');
    await host.evaluate(()=>window.__agyZhV1.destroy());
    assert.equal(await host.locator('#native').textContent(), '其他翻译');
    await host.close();

    await hudPage.locator('#side-nav [data-p="pet"]').click();
    const originalLabels = await hudPage.locator('#side-nav .tab span').allTextContents();
    await hudPage.locator('[data-group="uiLocale"] [data-val="en-US"]').click();
    await hudPage.waitForFunction(() => document.documentElement.lang === 'en-US', null, {timeout:3000});
    const hits = new Set();
    for (const tab of ['pet','skin','quota','link','store','pet']) {
      await hudPage.locator('#side-nav .tab[data-p="'+tab+'"]').click();
      await hudPage.waitForTimeout(120);
      for (const text of await visibleCjk(hudPage.locator('body'))) hits.add(text);
      if (tab === 'skin') {
        await hudPage.locator('#themesRefresh').click();
        const preview = hudPage.locator('#themeGallery .theme-tile').first();
        await preview.click();
        await hudPage.locator('#themeVariants button').first().click();
        assert.doesNotMatch(await hudPage.locator('#themePreviewHint').innerText(), /[㐀-鿿]/);
        await hudPage.locator('#applyTheme').click();
        await hudPage.waitForFunction(()=>/preset|selected/.test(document.querySelector('#editResult').textContent),null,{timeout:3000});
        assert.deepEqual(await visibleCjk(hudPage.locator('#themePreview')),[]);
        await hudPage.keyboard.press('Escape');
        await hudPage.locator('#agySlotDark').selectOption('ext::other::x.json',{timeout:3000});
        await hudPage.waitForFunction(()=>document.querySelector('#agyThemeStatus').textContent.includes('dark preset'),null,{timeout:3000});
        assert.doesNotMatch(await hudPage.locator('#agyThemeStatus').textContent(),/[㐀-鿿]/);
      }
    }
    await hudPage.locator('[data-group="uiLocale"] [data-val="zh-CN"]').click();
    await hudPage.waitForFunction(() => document.documentElement.lang === 'zh-CN', null, {timeout:3000});
    assert.deepEqual(await hudPage.locator('#side-nav .tab span').allTextContents(), originalLabels);
    assert.deepEqual([...hits], []);
    console.log('PASS: English pet bubble and five HUD tabs, no visible CJK, Chinese restored.');
    await hudPage.locator('#side-nav .tab[data-p="link"]').click();
    await hudPage.locator('#piePresetSeed12').click();
    await hudPage.waitForFunction(() => document.querySelectorAll('#piePresetList article').length === 12);
    assert.equal(await hudPage.locator('#piePresetCount').textContent(), '12/24');

    const secondTitleBefore = await hudPage.locator('#piePresetList article b').nth(1).textContent();
    await hudPage.locator('#piePresetList article').nth(1).locator('.pie-order-btn').first().click();
    await hudPage.waitForFunction((expected) => document.querySelector('#piePresetList article b')?.textContent === expected, secondTitleBefore);

    await hudPage.locator('#piePresetSearch').fill('Rust');
    await hudPage.waitForFunction(() => document.querySelectorAll('#piePresetList article').length === 1);
    assert.equal(await hudPage.locator('#piePresetList article b').textContent(), 'Rust 实现');
    await hudPage.locator('#piePresetSearch').fill('');
    await hudPage.waitForFunction(() => document.querySelectorAll('#piePresetList article').length === 12);

    assert.deepEqual(hudErrors, []);
    console.log('PASS: 0.9.0 Mini Dock, 3-step OOBE, Antigravity native /theme HUD, and pie presets verification passed.');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
