#!/usr/bin/env node
'use strict';
// Isolated Playwright verification for 0.9.0-B (Mini Dock + 3-step OOBE) and 0.9.0-C (AGY /theme HUD wiring).
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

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

    // Switch to Mini Dock mode
    await petPage.evaluate(() => window.__pushSnap({ desktopPresentation: 'mini-dock' }));
    await petPage.waitForSelector('#mascot[data-presentation="mini-dock"]');
    assert.equal(await petPage.locator('#mini-dock').isVisible(), true);
    assert.equal(await petPage.locator('.agy-sleep-shell').isVisible(), false);
    assert.equal(await petPage.locator('#mini-dock-val').textContent(), '76%');

    // Click settings button & return-to-pet button
    await petPage.locator('#mini-dock-settings').click();
    assert.deepEqual(await petPage.evaluate(() => window.__commands), ['settings']);
    await petPage.locator('#mini-dock-pet').click();
    await petPage.waitForSelector('#mascot[data-presentation="pet"]');
    assert.equal(await petPage.evaluate(() => window.__saves.at(-1)?.desktopPresentation), 'pet');
    assert.deepEqual(petErrors, []);
    await petPage.close();

    // 2. Verify Bento HUD OOBE (fresh install) + Antigravity native /theme sync
    const hudPage = await browser.newPage({ viewport: { width: 1180, height: 820 } });
    const hudErrors = [];
    hudPage.on('pageerror', (e) => hudErrors.push(e.message));
    await hudPage.route('https://hud.test/**', (route) => {
      const file = path.basename(new URL(route.request().url()).pathname);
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
      window.__hostCalls = [];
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
        wallpapers: [{ id: 'star-wall', title: '星语星空', preview: '' }],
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
        subscribe: () => {},
        onNavigate: () => {},
        command: async () => {},
        online: async () => ({ items: [] }),
        releaseNotes: async () => ({ version: '0.9.0', items: ['test'] }),
        host: async (action, payload) => {
          window.__hostCalls.push({ action, payload });
          if (action === 'agy-theme-status') {
            return {
              managedThemes: [],
              otherThemePlugins: [{ dir: 'other', name: 'Other Theme', themes: [{ id: 'x' }] }],
              ffmpegAvailable: true,
            };
          }
          if (action === 'agy-theme-sync') {
            return {
              ok: true,
              written: [{ id: payload.id, label: payload.label, mode: payload.mode }],
              notes: [],
              status: {
                managedThemes: [{ id: payload.id, label: payload.label, mode: 'dark', surfaces: ['home', 'chat'] }],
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
    // Step 2 -> keep native /theme -> Next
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

    // Sync theme to Antigravity /theme plugin
    await hudPage.locator('#agyThemeLabel').fill('Starlight Test');
    await hudPage.locator('#agyThemeSync').click();
    await hudPage.waitForFunction(() => document.querySelector('#agyThemeList')?.textContent.includes('Starlight Test'));
    const syncCall = await hudPage.evaluate(() => window.__hostCalls.find((c) => c.action === 'agy-theme-sync'));
    assert.equal(syncCall.payload.label, 'Starlight Test');
    assert.equal(syncCall.payload.homeWallpaper, 'star-wall');
    assert.equal(syncCall.payload.chatWallpaper, 'star-wall');
    assert.equal(syncCall.payload.disableCdpSkin, true);

    // Trigger unified content pack export
    await hudPage.locator('#packExportBtn').click();
    await hudPage.waitForFunction(() => document.querySelector('#agyThemeStatus')?.textContent.includes('已导出统一内容包'));
    assert.ok(await hudPage.evaluate(() => window.__hostCalls.some((c) => c.action === 'pack-export')));

    // 3. Verify 0.9.0-D Quick Wheel 12-preset seed, search filter, and reorder on link page
    await hudPage.locator('#side-nav .tab[data-p="link"]').click();
    await hudPage.waitForSelector('.page[data-p="link"].on');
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
