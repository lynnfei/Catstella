'use strict';
// Verifies atomic cross-surface eventId arbitration including:
// 1) Dual-tab race (hidden tab MUST NOT steal/mute foreground tab's notice),
// 2) Bridge communication failure / null response MUST fail closed (no popup) and recover on next sync,
// 3) Global mute (owner=none) consumed by Bridge -> unmuting NEVER replays,
// 4) Pet -> Mini Dock -> Web -> Pet single-delivery, reconnect non-replay, and same-step new eventId.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const source = path.join(root, process.argv.includes('--built') ? 'dist/chromium/content' : 'content');

async function main() {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge',
    args: ['--js-flags=--max-old-space-size=128']
  });
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });

  // Shared Bridge + Background notice-receiver arbiter across both tabs in the same browser context.
  const arbiter = {
    claims: new Map(),
    owner: 'desktop',
    receiverTabId: 2,
    simulateNullClaim: false,
    claimCalls: [],
    claim(tabId, eventId, surface, muted) {
      this.claimCalls.push({ tabId, eventId, surface, muted });
      if (surface === 'web' && this.simulateNullClaim) return null;
      if (surface === 'web' && tabId !== this.receiverTabId) {
        return { ok: true, granted: false, consumed: false, notNoticeReceiver: true };
      }
      if (this.claims.has(eventId)) {
        return { ok: true, granted: false, alreadyClaimed: true, consumed: true, claimedBy: this.claims.get(eventId), owner: this.owner };
      }
      if (this.owner === 'none') {
        this.claims.set(eventId, 'muted');
        return { ok: true, granted: false, alreadyClaimed: false, consumed: true, claimedBy: 'muted', owner: this.owner };
      }
      const owns = (this.owner === 'desktop' && surface === 'desktop') || (this.owner === 'web' && surface === 'web');
      if (!owns) return { ok: true, granted: false, alreadyClaimed: false, consumed: false, wrongOwner: true, owner: this.owner };
      if (muted) {
        this.claims.set(eventId, 'muted');
        return { ok: true, granted: false, alreadyClaimed: false, consumed: true, claimedBy: 'muted', owner: this.owner };
      }
      this.claims.set(eventId, surface);
      return { ok: true, granted: true, alreadyClaimed: false, consumed: true, claimedBy: surface, owner: this.owner };
    }
  };

  async function createTab(tabId, hidden) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('https://dedup.test/**', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><body><main>fixture</main></body></html>'
    }));
    await page.exposeFunction('__hostSendMessage', (msg) => {
      if (msg?.type === 'KG_TAB_HEARTBEAT') {
        return { ok: true, quotaReader: tabId === arbiter.receiverTabId, noticeReceiver: tabId === arbiter.receiverTabId };
      }
      if (msg?.type === 'KG_CLAIM_NOTICE') {
        return arbiter.claim(tabId, msg.eventId, 'web', !!msg.muted);
      }
      return null;
    });
    await page.goto(`https://dedup.test/app/tab-${tabId}`);
    await page.evaluate((isHidden) => {
      window.__simHidden = isHidden;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__simHidden });
      const snapshot = { status: 'idle', turns: 1, totalTokensEst: 100, fatiguePercent: 10, realQuota: {} };
      window.__KIMINO_TRACKER__ = {
        currentScope: '0',
        sessionData: snapshot,
        setQuotaReader: () => {},
        subscribe: cb => { window.emitTracker = (patch = {}) => cb({ ...snapshot, ...patch }); window.emitTracker(); },
        refreshUsageLedger: async () => false
      };
      window.state = {
        enabled: true,
        bubbleVisible: true,
        ambientChatter: false,
        soundEnabled: false,
        syncCharacter: false,
        syncWallpaper: false,
        petDisplayMode: 'both',
        agyBridgeState: null
      };
      window.KIMINO_API = {
        getURL: () => 'data:image/svg+xml,' + encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#7c3aed"/></svg>'
        ),
        storageGet: async () => window.state,
        storageSet: async value => { Object.assign(window.state, value); return true; },
        onChanged: listener => { window.notifyStorage = listener; },
        sendMessage: msg => window.__hostSendMessage(msg)
      };
      window.pushBridge = bridge => {
        window.state.agyBridgeState = bridge;
        window.notifyStorage({ agyBridgeState: { newValue: bridge } }, 'local');
      };
    }, hidden);
    for (const f of ['ambient.js', 'pet-behavior.js', 'interaction-audio.js', 'usage-viewer.js', 'widget.js']) {
      await page.addScriptTag({ path: path.join(source, f) });
    }
    await page.waitForFunction(() =>
      document.getElementById('kimino-companion-root')?.shadowRoot?.querySelector('.kimino-wrapper')?.dataset.ready === 'true'
    );
    return { page, errors };
  }

  const readDialogue = page => page.evaluate(() =>
    document.getElementById('kimino-companion-root')?.shadowRoot?.querySelector('.kimino-dialogue')?.textContent || ''
  );

  try {
    // Tab 1 = hidden background tab; Tab 2 = visible foreground noticeReceiver tab.
    const hiddenTab = await createTab(1, true);
    const fgTab = await createTab(2, false);
    // Allow initial heartbeat (400ms timer) to elect Tab 2 as sole noticeReceiver.
    await fgTab.page.waitForTimeout(550);

    const fgInit = await readDialogue(fgTab.page);
    const hiddenInit = await readDialogue(hiddenTab.page);
    const futureExp = Date.now() + 120_000;

    const pushBoth = async (bridge) => {
      if (bridge?.desktop?.agyNoticeOwner) arbiter.owner = bridge.desktop.agyNoticeOwner;
      // Mirror Rust Bridge central mute consumption when owner === 'none'.
      if (arbiter.owner === 'none' && bridge?.desktop?.modelActivity?.eventId) {
        arbiter.claims.set(`wait:${bridge.desktop.modelActivity.eventId}`, 'muted');
      }
      const snapshot = bridge?.desktop
        ? { ...bridge, desktop: { ...bridge.desktop, claimedNoticeIds: [...arbiter.claims.keys()] } }
        : bridge;
      // Intentionally notify HIDDEN tab FIRST to prove it cannot steal/mute foreground tab's event!
      await hiddenTab.page.evaluate(b => window.pushBridge(b), snapshot);
      await fgTab.page.waitForTimeout(40);
      await fgTab.page.evaluate(b => window.pushBridge(b), snapshot);
    };

    // Assertion 1: Dual-tab race (hidden tab receives event FIRST -> MUST NOT send claim or mute; foreground tab alerts ONCE!)
    await pushBoth({
      online: true,
      desktop: {
        agyNoticeOwner: 'web',
        modelActivity: { kind: 'model-waiting', stepIndex: 5, eventId: 'dual1111', expiresAt: futureExp }
      }
    });
    await fgTab.page.waitForFunction(prev => {
      const t = document.getElementById('kimino-companion-root')?.shadowRoot?.querySelector('.kimino-dialogue')?.textContent || '';
      return t && t !== prev;
    }, fgInit, { timeout: 3000 });
    assert.equal(await readDialogue(hiddenTab.page), hiddenInit, 'Hidden tab must stay silent');
    assert.equal(arbiter.claimCalls.filter(c => c.tabId === 1 && c.eventId === 'wait:dual1111').length, 0, 'Hidden tab must never send KG_CLAIM_NOTICE');
    assert.equal(arbiter.claims.get('wait:dual1111'), 'web', 'Foreground tab wins wait:dual1111');
    const afterDual = await readDialogue(fgTab.page);

    // Assertion 2: Bridge communication failure (sendMessage -> null) MUST fail closed (no popup!),
    //              and once Bridge recovers, next sync claims and shows ONCE!
    await pushBoth({ online: false, desktop: null });
    await fgTab.page.waitForTimeout(60);
    const idleAfterDisconnect = await readDialogue(fgTab.page);

    arbiter.simulateNullClaim = true;
    await pushBoth({
      online: true,
      desktop: {
        agyNoticeOwner: 'web',
        modelActivity: { kind: 'model-waiting', stepIndex: 6, eventId: 'null2222', expiresAt: futureExp }
      }
    });
    await fgTab.page.waitForTimeout(120);
    assert.equal(await readDialogue(fgTab.page), idleAfterDisconnect, 'null Bridge reply MUST fail closed and NOT pop up');
    assert.equal(arbiter.claims.has('wait:null2222'), false, 'Failed null claim must not consume event');

    // Recover Bridge -> next sync grants wait:null2222 cleanly!
    arbiter.simulateNullClaim = false;
    await pushBoth({
      online: true,
      desktop: {
        agyNoticeOwner: 'web',
        modelActivity: { kind: 'model-waiting', stepIndex: 6, eventId: 'null2222', expiresAt: futureExp }
      }
    });
    await fgTab.page.waitForFunction(prev => {
      const t = document.getElementById('kimino-companion-root')?.shadowRoot?.querySelector('.kimino-dialogue')?.textContent || '';
      return t && t !== prev;
    }, idleAfterDisconnect, { timeout: 3000 });
    const afterRecovered = await readDialogue(fgTab.page);
    assert.notEqual(afterRecovered, idleAfterDisconnect);

    // Assertion 3: Global mute (owner=none) consumed centrally by Bridge -> unmuting to web MUST NOT replay!
    await pushBoth({ online: false, desktop: null });
    await fgTab.page.waitForTimeout(60);
    const beforeMute = await readDialogue(fgTab.page);
    await pushBoth({
      online: true,
      desktop: {
        agyNoticeOwner: 'none',
        modelActivity: { kind: 'model-waiting', stepIndex: 7, eventId: 'mute3333', expiresAt: futureExp }
      }
    });
    await fgTab.page.waitForTimeout(80);
    await pushBoth({
      online: true,
      desktop: {
        agyNoticeOwner: 'web',
        modelActivity: { kind: 'model-waiting', stepIndex: 7, eventId: 'mute3333', expiresAt: futureExp }
      }
    });
    await fgTab.page.waitForTimeout(120);
    assert.equal(await readDialogue(fgTab.page), beforeMute, 'Muted event must NEVER replay after unmute');

    // Assertion 4: Pet claims event -> handoff to Web -> Web silent; same step NEW eventId -> Web alerts!
    arbiter.owner = 'desktop';
    assert.equal(arbiter.claim(0, 'wait:pet4444', 'desktop', false).granted, true);
    await pushBoth({
      online: true,
      desktop: {
        agyNoticeOwner: 'web',
        modelActivity: { kind: 'model-waiting', stepIndex: 7, eventId: 'pet4444', expiresAt: futureExp }
      }
    });
    await fgTab.page.waitForTimeout(100);
    assert.equal(await readDialogue(fgTab.page), beforeMute, 'Web must not replay event claimed by Pet');

    await pushBoth({
      online: true,
      desktop: {
        agyNoticeOwner: 'web',
        modelActivity: { kind: 'model-running', waitingUser: true, stepIndex: 7, eventId: 'new5555', expiresAt: futureExp }
      }
    });
    await fgTab.page.waitForFunction(prev => {
      const t = document.getElementById('kimino-companion-root')?.shadowRoot?.querySelector('.kimino-dialogue')?.textContent || '';
      return t && t !== prev;
    }, beforeMute, { timeout: 3000 });

    assert.deepEqual(hiddenTab.errors, []);
    assert.deepEqual(fgTab.errors, []);
    console.log('PASS notice-dedup: dual-tab-hidden-no-steal, null-bridge-fail-closed-and-recover, mute-recovery-no-replay, pet-handoff-same-step-new');
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; });
