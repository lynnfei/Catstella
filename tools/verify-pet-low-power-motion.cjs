"use strict";

// Focused Playwright verification for Pet low-power software-compositing motion gating.
// Verifies: startup active -> calm idle settle -> hover wake -> task-running wake ->
// critical quota alert keeps breathing in calm -> hidden/mini-dock pause ->
// resume without DOM node recreation -> hardware GPU stays active.

const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");

async function main() {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.SKIN_BROWSER_CHANNEL || "msedge",
  });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 604 } });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/tauri-widget-api.js", (route) =>
      route.fulfill({ contentType: "application/javascript", body: "" })
    );

    const idleSvg = "data:image/svg+xml," + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="64" cy="64" r="48" fill="#bda2f2"/></svg>'
    );

    const baseSnap = {
      settings: {
        characterPack: "gemini-star-v1",
        scale: 220,
        bubbleOn: true,
        desktopPresentation: "pet",
        sideQuotaEnabled: true,
        sideQuotaVariant: "arc",
        sideQuotaStyle: "glass",
        sideQuotaSource: "agy",
        sideQuotaMode: "remaining",
        reducedMotion: false,
        sound: false,
        easterEggs: true,
        ambientChatter: false,
        dialogueLocale: "zh-CN",
      },
      dreamSkin: { themePreset: "violet" },
      visibility: { visible: true },
      runtime: { gpuMode: "low-mem", softwareCompositing: true },
      state: "idle",
      persistentState: "idle",
      dockSide: "right",
      facing: "left",
      artVersion: "1",
      characterPacks: [{ id: "gemini-star-v1", frames: { idle: idleSvg, blink: idleSvg } }],
      dialogue: { idle: ["你好"], thinking: ["思考中"], warning: ["额度偏低注意休息"], "model-waiting": ["等待确认"] },
      quotaWindows: {
        online: true,
        fiveHour: 82,
        weekly: 70,
        fiveHourReset: "3小时后重置",
        weeklyReset: "4天后重置",
        modelInfo: { modelName: "Gemini 3.1 Pro", thinking: "High" },
      },
      modelActivity: { kind: "idle", waitingUser: false },
      ledger: { todaySteps: 3, todayTokens: { total: 500, prompt: 300, cache: 100, output: 100 } },
      source: { coverage: "test" },
    };

    await page.addInitScript((initialSnap) => {
      window.__catstellaMotionSettleMs = 450;
      window.__catstellaLongTaskMs = 120;
      let current = initialSnap;
      const listeners = [];
      let mouseEnterCb = null;
      let mouseLeaveCb = null;
      let reactionCb = null;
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
        onReaction: (cb) => { reactionCb = cb; },
        onMouseEntered: (cb) => { mouseEnterCb = cb; },
        onMouseLeft: (cb) => { mouseLeaveCb = cb; },
        audio: async () => ({}),
        canChatter: async () => false,
        command: async () => ({ ok: true }),
      };
      window.__pushSnap = (patch) => {
        current = {
          ...current,
          ...patch,
          settings: { ...current.settings, ...(patch.settings || {}) },
          visibility: { ...current.visibility, ...(patch.visibility || {}) },
          runtime: { ...current.runtime, ...(patch.runtime || {}) },
          quotaWindows: { ...current.quotaWindows, ...(patch.quotaWindows || {}) },
          modelActivity: { ...current.modelActivity, ...(patch.modelActivity || {}) },
          dreamSkin: { ...current.dreamSkin, ...(patch.dreamSkin || {}) },
        };
        listeners.forEach((fn) => fn(structuredClone(current)));
      };
      window.__simEnter = (x, y) => mouseEnterCb?.({ x, y });
      window.__simLeave = () => mouseLeaveCb?.();
      window.__simReaction = (payload) => reactionCb?.(payload);
    }, baseSnap);

    await page.goto(pathToFileURL(path.join(root, "Antigravity-Cat-Widget/src/renderer/index.html")).href);
    await page.waitForFunction(() => document.getElementById("mascot")?.dataset.artReady === "true", null, { timeout: 5000 });

    // Capture DOM node identities to ensure zero rebuild across transitions
    await page.evaluate(() => {
      window.__origMotion = document.getElementById("motion");
      window.__origGauge = document.querySelector(".gauge-root");
    });

    // 1. Startup active window under software compositing: running + stepped sheen
    const atStart = await page.evaluate(() => {
      const m = document.getElementById("motion");
      const arc = document.querySelector(".gauge-arc-fill");
      return {
        sw: document.body.dataset.swCompositing,
        power: document.body.dataset.motionPower,
        motionPlay: getComputedStyle(m).animationPlayState,
        arcAnimName: arc ? getComputedStyle(arc).animationName : "",
      };
    });
    assert.equal(atStart.sw, "true");
    assert.equal(atStart.power, "active");
    assert.equal(atStart.motionPlay, "running");
    assert.equal(atStart.arcAnimName, "sq-gauge-sheen-sw", "Software compositing must avoid drop-shadow sheen");

    // 2. After settle timeout -> calm (idle breathing & decorative sheen paused)
    await page.waitForFunction(() => document.body.dataset.motionPower === "calm", null, { timeout: 2000 });
    const atCalm = await page.evaluate(() => {
      const m = document.getElementById("motion");
      const gem = document.querySelector(".gauge-star-gem");
      const arc = document.querySelector(".gauge-arc-fill");
      return {
        power: document.body.dataset.motionPower,
        pausedAttr: document.getElementById("mascot").dataset.paused,
        motionPlay: getComputedStyle(m).animationPlayState,
        gemPlay: gem ? getComputedStyle(gem).animationPlayState : "",
        arcPlay: arc ? getComputedStyle(arc).animationPlayState : "",
      };
    });
    assert.equal(atCalm.power, "calm");
    assert.equal(atCalm.pausedAttr, "false");
    assert.equal(atCalm.motionPlay, "paused");
    assert.equal(atCalm.gemPlay, "paused");
    assert.equal(atCalm.arcPlay, "paused");

    // 3. Mouse hover wakes animations immediately, leaving settles back to calm
    const box = await page.locator("#motion").boundingBox();
    assert.ok(box && box.width > 10);
    await page.evaluate(({ x, y }) => window.__simEnter(x, y), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    assert.equal(await page.evaluate(() => document.body.dataset.motionPower), "active");
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById("motion")).animationPlayState), "running");
    await page.evaluate(() => window.__simLeave());
    await page.waitForFunction(() => document.body.dataset.motionPower === "calm", null, { timeout: 2000 });

    // 4. Task running wakes animations, populates live run-status pill, and pings on background long-task completion
    await page.evaluate(() => window.__pushSnap({
      state: "thinking",
      visibility: { visible: true, effectiveForeground: "other" },
      modelActivity: { kind: "model-running", waitingUser: false, stepIndex: 1, tools: ["run_command"] },
    }));
    assert.equal(await page.evaluate(() => document.body.dataset.motionPower), "active");
    const runStatus = await page.evaluate(() => {
      const el = document.getElementById("run-status");
      return { hidden: el?.hidden, phase: el?.dataset.phase, text: el?.textContent || "" };
    });
    assert.equal(runStatus.hidden, false);
    assert.equal(runStatus.phase, "running");
    assert.match(runStatus.text, /运行命令/);
    await page.waitForTimeout(320);
    assert.equal(await page.evaluate(() => document.body.dataset.motionPower), "active", "Must stay active while task is running");

    // Finish long background task -> gentle completion ping appears
    await page.evaluate(() => window.__pushSnap({
      state: "idle",
      visibility: { visible: true, effectiveForeground: "other" },
      modelActivity: { kind: "model-done", waitingUser: false, stepIndex: 1 },
    }));
    assert.equal(await page.evaluate(() => document.getElementById("title").textContent), "任务跑完啦喵");
    await page.locator("#close").click();
    await page.waitForFunction(() => document.getElementById("bubble").hidden, null, { timeout: 1000 });
    assert.equal(await page.evaluate(() => document.getElementById("run-status").hidden), true);

    // Return to idle with critical quota -> warning bubble keeps it active until closed, then settles to calm while critical halo STILL pulses!
    await page.evaluate(() => window.__pushSnap({
      state: "idle",
      modelActivity: { kind: "idle", waitingUser: false },
      quotaWindows: { online: true, fiveHour: 10, weekly: 50 },
    }));
    const closeBtn = page.locator("#close");
    if (await page.evaluate(() => !document.getElementById("bubble").hidden)) {
      await closeBtn.click();
      await page.mouse.move(2, 2);
      await page.evaluate(() => window.__simLeave());
    }
    await page.waitForFunction(() => document.body.dataset.motionPower === "calm", null, { timeout: 2500 });
    const critHaloPlay = await page.evaluate(() => {
      const halo = document.querySelector(".gauge-critical-halo");
      return halo ? getComputedStyle(halo).animationPlayState : "";
    });
    assert.equal(critHaloPlay, "running", "Critical quota halo must keep pulsing in calm mode");

    // 4b. Sleeping on a visible Pet window keeps critical halo pulsing while pausing character motion
    await page.evaluate(() => window.__simReaction({ source: "preview", expression: "nap" }));
    await page.waitForFunction(() => document.getElementById("mascot")?.dataset.rest === "sleeping", null, { timeout: 2000 });
    const atSleeping = await page.evaluate(() => ({
      power: document.body.dataset.motionPower,
      pausedAttr: document.getElementById("mascot").dataset.paused,
      motionAnim: getComputedStyle(document.getElementById("motion")).animationName,
      haloPlay: getComputedStyle(document.querySelector(".gauge-critical-halo")).animationPlayState,
    }));
    assert.equal(atSleeping.power, "calm", "Visible sleeping pet must stay in calm so critical halo stays alive");
    assert.equal(atSleeping.pausedAttr, "true");
    assert.equal(atSleeping.motionAnim, "none");
    assert.equal(atSleeping.haloPlay, "running", "Critical quota halo must keep pulsing while pet naps visibly");

    // Wake pet from preview nap via tap (wakes without opening bubble) before alert & restore checks
    await page.locator("#motion").click();
    await page.waitForFunction(() => document.getElementById("mascot")?.dataset.rest === "awake", null, { timeout: 2500 });
    await page.mouse.move(2, 2);
    await page.evaluate(() => window.__simLeave());

    // 4c. Stale/offline cached quota must NOT fire false warning; low -> critical escalation is never swallowed
    await page.evaluate(() => window.__pushSnap({ quotaWindows: { online: true, stale: false, cached: false, fiveHour: 80, weekly: 80 } }));
    await page.evaluate(() => window.__pushSnap({ quotaWindows: { online: false, stale: true, cached: true, fiveHour: 8, weekly: 80 } }));
    assert.equal(await page.evaluate(() => document.getElementById("bubble").hidden), true, "Stale/offline quota must not trigger alert bubble");
    await page.evaluate(() => window.__pushSnap({ quotaWindows: { online: true, stale: false, cached: false, fiveHour: 24, weekly: 80 } }));
    assert.equal(await page.evaluate(() => document.getElementById("title").textContent), "额度提醒");
    // Drop into critical while low-tier alert bubble is still open -> must NOT swallow critical tier
    await page.evaluate(() => window.__pushSnap({ quotaWindows: { online: true, stale: false, cached: false, fiveHour: 10, weekly: 80 } }));
    await closeBtn.click();
    await page.waitForFunction(() => document.getElementById("bubble").hidden, null, { timeout: 1000 });
    await page.evaluate(() => window.__pushSnap({ quotaWindows: { online: true, stale: false, cached: false, fiveHour: 10, weekly: 80 } }));
    assert.equal(await page.evaluate(() => document.getElementById("title").textContent), "额度告急喵！");
    await closeBtn.click();
    await page.mouse.move(2, 2);
    await page.evaluate(() => window.__simLeave());

    // 5. Window hidden -> paused (including critical halo & character)
    await page.evaluate(() => window.__pushSnap({ visibility: { visible: false } }));
    const atHidden = await page.evaluate(() => ({
      power: document.body.dataset.motionPower,
      pausedAttr: document.getElementById("mascot").dataset.paused,
      haloPlay: getComputedStyle(document.querySelector(".gauge-critical-halo")).animationPlayState,
    }));
    assert.equal(atHidden.power, "paused");
    assert.equal(atHidden.pausedAttr, "true");
    assert.equal(atHidden.haloPlay, "paused");

    // 6. Window restored + theme change -> active, ZERO DOM node rebuild!
    await page.evaluate(() => window.__pushSnap({ visibility: { visible: true }, dreamSkin: { themePreset: "pink" } }));
    assert.equal(await page.evaluate(() => document.body.dataset.motionPower), "active");
    const sameNodes = await page.evaluate(() => ({
      sameMotion: document.getElementById("motion") === window.__origMotion,
      sameGauge: document.querySelector(".gauge-root") === window.__origGauge,
      theme: document.body.dataset.theme,
    }));
    assert.equal(sameNodes.sameMotion, true, "Motion node must not be rebuilt on restore");
    assert.equal(sameNodes.sameGauge, true, "Gauge node must not be rebuilt on restore");
    assert.equal(sameNodes.theme, "pink");

    // 7. Hardware GPU mode stays active even past settle duration
    await page.evaluate(() => window.__pushSnap({ runtime: { gpuMode: "default", softwareCompositing: false } }));
    await page.waitForTimeout(320);
    assert.equal(await page.evaluate(() => document.body.dataset.swCompositing), "false");
    assert.equal(await page.evaluate(() => document.body.dataset.motionPower), "active");

    assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);
    console.log(JSON.stringify({
      ok: true,
      swSteppedSheen: true,
      calmIdlePaused: true,
      hoverAndTaskWake: true,
      liveRunStatusAndLongTaskPing: true,
      criticalAlertPreservedInCalm: true,
      criticalAlertPreservedWhileSleeping: true,
      staleSilentAndEscalationNotSwallowed: true,
      hiddenPaused: true,
      noDomRebuildOnRestore: true,
      hardwareGpuUnthrottled: true,
    }));
  } finally {
    await browser.close();
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
