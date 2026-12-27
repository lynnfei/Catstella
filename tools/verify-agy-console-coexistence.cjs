"use strict";

// Isolated Playwright verification of Catstella coexistence with AGY Console (agy-monitor).
// Uses real production expressions from host_orchestrator.rs, theme.cjs, localize.cjs, and renderer.cjs
// without installing third-party plugins into the user's real ~/.gemini/config/plugins directory.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");

function extractRustConst(src, name) {
  const m = src.match(new RegExp(`const ${name}: &str = r#"([\\s\\S]*?)"#;`));
  assert.ok(m, `Missing Rust const ${name}`);
  return m[1];
}

async function main() {
  const rustHost = fs.readFileSync(path.join(root, "src-tauri/src/host_orchestrator.rs"), "utf8");
  const inspectExpr = extractRustConst(rustHost, "INSPECT_SKIN_JS");
  const cleanupExpr = extractRustConst(rustHost, "REMOVE_OWN_SKIN");

  const themeSrc = fs.readFileSync(path.join(root, "Antigravity-Dream-Skin/src/host/theme.cjs"), "utf8")
    .replace(/module\.exports\s*=\s*\{[\s\S]*?\};\s*$/, "");
  const localizeSrc = fs.readFileSync(path.join(root, "Antigravity-Dream-Skin/src/host/localize.cjs"), "utf8")
    .replace(/module\.exports\s*=\s*\{[\s\S]*?\};\s*$/, "");

  const image = "data:image/svg+xml," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#6b4ee6"/></svg>'
  );

  const browser = await chromium.launch({
    headless: true,
    channel: process.env.SKIN_BROWSER_CHANNEL || "msedge"
  });

  try {
    // 1. Console owns appearance, Catstella stops own skin & keeps optional localization with exclusions.
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    const consoleFixtureHtml = (body) => `<!doctype html>
        <html class="dark">
        <head>
          <style id="agy-monitor-cdp-theme">
            body { background: #14121d; color: #f3f0fa; }
            .console-wallpaper { position: fixed; inset: 0; pointer-events: none; z-index: 0; }
          </style>
          <style id="agy-monitor-composer-style">
            .surface-composer-card[data-agy-composer-card="1"] { border: 1px solid rgba(167,139,250,.4); border-radius: 14px; }
          </style>
        </head>
        <body data-agy-theme="dark">
          <div class="console-wallpaper" data-owner="agy-monitor"></div>
          <main id="root">
            <div class="agy-sheet" style="width:1280px;height:800px">
              <div class="surface-composer-card" data-agy-composer-card="1">
                <textarea id="draft">keep user draft intact</textarea>
                <div data-testid="model-selector-panel" role="listbox">Model Picker</div>
              </div>
            </div>
            <div id="agy-monitor-cdp-hud">Settings · Quota 84% · Context 18%</div>
            <div id="agy-monitor-cdp-hud-popover" title="Settings">Settings</div>
            <div id="agy-monitor-cdp-hud-guide" aria-label="Settings">Settings</div>
            <div id="agy-monitor-native-hud" style="width:240px;height:600px;background:#1c1b24"><span>Settings</span></div>
            <div id="agy-monitor-ambient-pill"><span>Settings</span></div>
            <div id="agy-monitor-overview-card" style="width:320px;height:200px;background:#1c1b24"><span>Settings</span></div>
            <section data-agy-management-page="true" data-agy-powertools-root="panel" style="width:280px;height:680px;background:#191922">Settings</section>
            <button id="host-btn">Settings</button>
          </main>
        </body>
        </html>`;
    page.route("https://console.fixture/**", (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: consoleFixtureHtml(page) })
    );
    const installConsoleFixture = async () => {
      await page.goto("https://console.fixture/", { waitUntil: "domcontentloaded" });
      await page.addScriptTag({ content: themeSrc });
      await page.addScriptTag({ content: localizeSrc });
    };

    // Order A: Catstella skin on -> #useHostAppearance cleanup -> optional localization
    await installConsoleFixture();
    await page.evaluate((img) => {
      window.installTheme({ owner: "catstella-tauri-host", image: img, outputMode: "glass", opacity: 0.4, scrim: 0.1 });
    }, image);
    const inspected = await page.evaluate(inspectExpr);
    assert.equal(inspected.owner, "catstella-tauri-host");
    assert.equal(inspected.externalVisual?.agyMonitorWallpaper, true, "INSPECT_SKIN_JS must detect live AGY Console wallpaper");
    assert.equal(inspected.externalVisual?.agyMonitorHud, true, "INSPECT_SKIN_JS must detect live AGY Console HUD");
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains("agy-dream-active-v2")), "Catstella skin class should mount");
    const foreignMarked = await page.evaluate(() => {
      const els = document.querySelectorAll('[data-agy-management-page], [data-agy-powertools-root], [id^="agy-monitor-"]');
      return [...els].filter((el) => [...el.attributes].some((a) => a.name.startsWith("data-agy-dream-"))).map((el) => el.id || el.tagName);
    });
    assert.deepEqual(foreignMarked, [], "Catstella skin must not stamp data-agy-dream-* onto Console or Powertools containers");

    // Native /theme preset detection + title-bar wallpaper extension.
    await page.evaluate((imgSrc) => {
      const img = document.createElement('img');
      img.setAttribute('data-testid', 'plugin-theme-chat-wallpaper');
      img.src = imgSrc;
      img.alt = '';
      const spacer = document.createElement('div');
      spacer.id = 'agy-console-titlebar-spacer';
      spacer.style.cssText = 'height:46px;width:104px;background:rgb(15,19,32)';
      const sheet = document.querySelector('.agy-sheet');
      sheet.prepend(img);
      sheet.prepend(spacer);
      try {
        localStorage.setItem('theme-preset-dark', 'Winter Hachimi');
        localStorage.setItem('jetski.pluginThemePresetCache.v1', JSON.stringify({ dark: { name: 'Winter Hachimi' } }));
      } catch (e) {}
    }, image);
    await page.waitForTimeout(240);
    const nativeSeen = await page.evaluate(inspectExpr);
    assert.equal(nativeSeen.nativePreset?.active, true, "INSPECT_SKIN_JS must detect an active native plugin theme");
    assert.equal(nativeSeen.nativePreset?.name, 'Winter Hachimi', "INSPECT_SKIN_JS must report the native preset name");
    const spacerCleared = await page.evaluate(() => {
      const el = document.getElementById('agy-console-titlebar-spacer');
      return { marked: el.hasAttribute('data-agy-dream-clear'), bg: getComputedStyle(el).backgroundColor };
    });
    assert.ok(spacerCleared.marked, "skin must clear the opaque title-bar spacer");
    assert.equal(spacerCleared.bg, 'rgba(0, 0, 0, 0)', "title-bar spacer must become transparent so the wallpaper reaches the title bar");

    await page.evaluate(cleanupExpr);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("agy-dream-active-v2")), false, "Catstella skin class should be removed");
    assert.equal(await page.evaluate(() => Boolean(window.__agyDreamSkinV2)), false, "Catstella skin instance should be destroyed");
    assert.equal(await page.locator(".agy-sheet").count(), 1, "Host workbench sheet must remain");
    assert.equal(await page.locator("#agy-monitor-cdp-theme").count(), 1, "Console theme style must remain");
    assert.equal(await page.locator("#agy-monitor-composer-style").count(), 1, "Console composer style must remain");
    assert.equal(await page.locator("#agy-monitor-cdp-hud").count(), 1, "Console HUD must remain");
    assert.equal(await page.locator("#draft").inputValue(), "keep user draft intact");

    // Verify optional localization translates normal host text while leaving Console HUD & management page untouched.
    await page.evaluate(() => {
      window.installLocalization({
        dict: { "Settings": "设置" },
        preserveManagementPage: true
      });
    });
    await page.waitForTimeout(80);
    assert.equal(await page.locator("#host-btn").textContent(), "设置", "Normal host button should localize");
    assert.equal(await page.locator("[data-agy-management-page]").textContent(), "Settings", "Powertools page preserved");
    assert.equal(await page.locator("#agy-monitor-cdp-hud").textContent(), "Settings · Quota 84% · Context 18%", "Console HUD preserved");
    assert.equal(await page.locator("#agy-monitor-cdp-hud-popover").textContent(), "Settings", "Console popover text preserved");
    assert.equal(await page.locator("#agy-monitor-cdp-hud-popover").getAttribute("title"), "Settings", "Console popover title preserved");
    assert.equal(await page.locator("#agy-monitor-cdp-hud-guide").getAttribute("aria-label"), "Settings", "Console guide aria-label preserved");
    assert.equal(await page.locator("#agy-monitor-native-hud").textContent(), "Settings", "Console v1.6.5 native HUD preserved");
    assert.equal(await page.locator("#agy-monitor-ambient-pill").textContent(), "Settings", "Console v1.6.5 ambient pill preserved");
    assert.equal(await page.locator("#agy-monitor-overview-card").textContent(), "Settings", "Console v1.6.5 overview card preserved");

    // Order B: Console present with foreign skin owner -> Catstella cleanup must NOT call foreign destroy()
    await installConsoleFixture();
    await page.evaluate(() => {
      window.__agyDreamSkinV2 = {
        owner: "agy-monitor-foreign",
        status() { throw new Error("foreign status invoked"); },
        destroy() { throw new Error("foreign destroy invoked"); }
      };
    });
    assert.equal((await page.evaluate(inspectExpr)).owner, "agy-monitor-foreign");
    await page.evaluate(cleanupExpr);
    assert.equal(await page.locator("#agy-monitor-cdp-theme").count(), 1);
    assert.equal(await page.locator("#draft").inputValue(), "keep user draft intact");
    assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);

    // 2. Console owns pet -> Catstella in Mini Dock mode stays quiet (no bubble, alert via data-alert & title)
    const petPage = await browser.newPage({ viewport: { width: 360, height: 604 } });
    const petErrors = [];
    petPage.on("pageerror", (e) => petErrors.push(e.message));
    await petPage.route("**/tauri-widget-api.js", (route) =>
      route.fulfill({ contentType: "application/javascript", body: "" })
    );
    const snap = {
      settings: {
        characterPack: "gemini-star-v1",
        scale: 220,
        bubbleOn: true,
        desktopPresentation: "mini-dock",
        sideQuotaStyle: "arc",
        sideQuotaSource: "agy",
        sideQuotaMetric: "remaining",
        reducedMotion: true,
        sound: false,
        easterEggs: false,
        ambientChatter: false,
        dialogueLocale: "zh-CN"
      },
      visibility: { visible: true },
      state: "idle",
      persistentState: "idle",
      dockSide: "right",
      facing: "left",
      artVersion: "1",
      characterPacks: [{ id: "gemini-star-v1", frames: {} }],
      dialogue: { "model-waiting": ["等待你确认"] },
      quotaWindows: {
        online: true,
        fiveHour: 64,
        weekly: 52,
        fiveHourReset: "3h",
        weeklyReset: "4d",
        modelInfo: { modelName: "Gemini 3.1 Pro", thinking: "High" }
      },
      webCompanion: {
        online: false,
        quota: { fiveHourRemainingPct: 10, weeklyRemainingPct: 20, fiveSampleAt: Date.now() - 120000 }
      },
      modelActivity: {
        kind: "model-waiting",
        waitingUser: true,
        stepIndex: 42,
        expiresAt: Date.now() + 60000
      },
      ledger: { todaySteps: 5, todayTokens: { total: 1000, prompt: 600, cache: 200, output: 200 } },
      source: { coverage: "test" }
    };
    await petPage.addInitScript((initialSnap) => {
      let current = initialSnap;
      const listeners = [];
      window.widgetApi = {
        get: async () => structuredClone(current),
        save: async (patch) => {
          current = { ...current, settings: { ...current.settings, ...patch } };
          listeners.forEach((fn) => fn(structuredClone(current)));
          return structuredClone(current);
        },
        subscribe: (cb) => { listeners.push(cb); return () => {}; },
        rememberBubble: () => {},
        ready: () => {},
        hit: () => {},
        setHitRects: () => {},
        pointer: async () => ({}),
        drag: () => {},
        onStep: () => {},
        onReaction: () => {},
        audio: async () => ({}),
        canChatter: async () => false,
        command: async () => ({ ok: true })
      };
      window.__pushSnap = (next) => { current = next; listeners.forEach((fn) => fn(structuredClone(current))); };
    }, snap);
    await petPage.goto(pathToFileURL(path.join(root, "Antigravity-Cat-Widget/src/renderer/index.html")).href);
    await petPage.waitForFunction(() => document.querySelector("#mini-dock")?.hidden === false, null, { timeout: 5000 });

    const miniState = await petPage.evaluate(() => ({
      presentation: document.querySelector("#mascot")?.dataset.presentation,
      alert: document.querySelector("#mini-dock")?.dataset.alert,
      title: document.querySelector("#mini-dock-quota")?.title,
      val: document.querySelector("#mini-dock-val")?.textContent,
      bubbleHidden: document.querySelector("#bubble")?.hidden
    }));
    assert.equal(miniState.presentation, "mini-dock");
    assert.equal(miniState.alert, "waiting", "Mini Dock must quietly indicate waiting state");
    assert.match(miniState.title, /等待确认/, "Mini Dock title must surface waiting state");
    assert.equal(miniState.val, "64%");

    // Also verify offline host quota shows "—" instead of stale numbers
    await petPage.evaluate((s) => {
      window.__pushSnap({
        ...s,
        quotaWindows: { online: false, stale: true, fiveHour: 77, weekly: 55 }
      });
    }, snap);
    await petPage.waitForFunction(() => document.querySelector("#mini-dock-val")?.textContent === "—", null, { timeout: 3000 });
    assert.equal(petErrors.length, 0, `Unexpected pet errors: ${petErrors.join("; ")}`);

    console.log(JSON.stringify({
      ok: true,
      consoleThemePreserved: true,
      consoleHudLocalizationExcluded: true,
      foreignSkinOwnerProtected: true,
      miniDockQuietWaitingAlert: true,
      offlineHostQuotaBlanked: true
    }));
  } finally {
    await browser.close();
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
