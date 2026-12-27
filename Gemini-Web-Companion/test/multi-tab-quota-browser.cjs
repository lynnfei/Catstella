'use strict';
// Same-context 3-synthetic-tab measurement of actual /usage request counts under real background.js election:
// covers foreground switch, hide/handoff, account switch lease revocation, retry abort on demotion/hide,
// and independent 5h/weekly expiry.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');

function loadRealBackgroundArbiter() {
  const src = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
  // Anchor simulated server resets to this run so they never begin already expired in Chromium.
  let now = Date.now();
  const store = {};
  const noop = () => {};
  let onMessage = null;
  let onRemoved = null;
  const chromeMock = {
    runtime: {
      id: 'catstella-multi-tab',
      getURL: p => `chrome-extension://catstella-multi-tab/${p}`,
      getManifest: () => ({ version: '1.6.0' }),
      onInstalled: { addListener: noop },
      onStartup: { addListener: noop },
      onMessage: { addListener: fn => { onMessage = fn; } },
      lastError: null
    },
    storage: {
      local: {
        get: (keys, cb) => cb?.(store),
        set: (patch, cb) => { Object.assign(store, patch); cb?.(); }
      },
      onChanged: { addListener: noop }
    },
    tabs: {
      onRemoved: { addListener: fn => { onRemoved = fn; } },
      query: (_q, cb) => cb?.([]),
      sendMessage: noop
    },
    alarms: { create: noop, onAlarm: { addListener: noop } },
    notifications: { create: noop },
    action: { setBadgeText: noop }
  };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const ctx = vm.createContext({
    chrome: chromeMock,
    console: { log: noop, warn: noop, error: noop },
    Date: FakeDate,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop,
    URL,
    AbortController,
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) })
  });
  vm.runInContext(src, ctx);
  return {
    getNow: () => now,
    advance: ms => { now += ms; },
    heartbeat: (tabId, msg) => ctx.recordHeartbeat(tabId, { sentAt: now, ...msg }),
    desktopQuota: () => ctx.desktopQuota(),
    closeTab: tabId => onRemoved?.(tabId)
  };
}

function makeUsageHtml(fivePct, fiveIso, weekPct, weekIso) {
  const pools = [
    { poolType: 'GXU_FIVE_HOURLY', percentageUsed: fivePct / 100, windowRefreshesAt: fiveIso },
    { poolType: 'GXU_WEEKLY', percentageUsed: weekPct / 100, windowRefreshesAt: weekIso }
  ];
  const chunk = JSON.stringify({ pools });
  const payload = JSON.stringify({ events: [{ id: 'usage:0', kind: 'chunk', chunk }] });
  return `<!doctype html><html><body><script type="application/json">${payload}</script></body></html>`;
}

async function main() {
  const bg = loadRealBackgroundArbiter();
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge',
    args: ['--js-flags=--max-old-space-size=128']
  });
  const context = await browser.newContext({ viewport: { width: 960, height: 700 } });

  const usageLog = []; // { tabId, url, status }
  let failUsageForTab = null;

  async function createSyntheticTab(tabId, pathname, initialHidden) {
    const page = await context.newPage();
    await page.route('https://multi.test/**', async route => {
      const u = new URL(route.request().url());
      if (u.pathname === '/usage') {
        const shouldFail = failUsageForTab === tabId;
        usageLog.push({ tabId, url: u.pathname + u.search, status: shouldFail ? 500 : 200 });
        if (shouldFail) {
          return route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' });
        }
        const scope = u.searchParams.get('authuser') || '0';
        const base = bg.getNow();
        const fiveIso = new Date(base + 3 * 3600_000).toISOString();
        const weekIso = new Date(base + 5 * 86400_000).toISOString();
        const pct = scope === '0' ? 25 : scope === '1' ? 60 : 12;
        return route.fulfill({ status: 200, contentType: 'text/html', body: makeUsageHtml(pct, fiveIso, 0, weekIso) });
      }
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body><main>chat</main></body></html>' });
    });

    await page.goto(`https://multi.test${pathname}`);
    await page.evaluate((hidden) => {
      window.__simHidden = hidden;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__simHidden });
      window.KIMINO_API = {
        storageGet: async () => ({}),
        storageSet: async () => true,
        onChanged: () => {},
        sendMessage: async () => null,
        raw: { runtime: { onMessage: { addListener: () => {} }, sendMessage: () => {} } }
      };
    }, initialHidden);
    await page.addScriptTag({ path: path.join(root, 'content/tracker.js') });
    return page;
  }

  async function beat(tabId, page, active, visible) {
    const info = await page.evaluate((vis) => {
      window.__simHidden = !vis;
      const t = window.__KIMINO_TRACKER__;
      const rq = t.sessionData.realQuota || {};
      return {
        scope: t.currentScope,
        fivePct: rq.currentUsagePercent ?? null,
        weekPct: rq.weeklyUsagePercent ?? null,
        fiveAt: rq.fiveFetchedAt ?? null,
        weekAt: rq.weeklyFetchedAt ?? null
      };
    }, visible);
    const reader = bg.heartbeat(tabId, {
      scope: info.scope,
      active,
      visible,
      quotaAt: info.fiveAt,
      weekQuotaAt: info.weekAt,
      webQuota: {
        displaySource: info.fivePct != null ? 'official' : 'pending',
        fiveHourUsedPct: info.fivePct,
        weeklyUsedPct: info.weekPct
      }
    });
    await page.evaluate((allowed) => window.__KIMINO_TRACKER__.setQuotaReader(allowed), reader);
    return reader;
  }

  try {
    // Open 3 synthetic tabs in the SAME browser context:
    // Tab 1 (scope '0', focused), Tab 2 (scope '0', visible background), Tab 3 (scope '1', visible background).
    const tab1 = await createSyntheticTab(1, '/u/0/app/chat-a', false);
    const tab2 = await createSyntheticTab(2, '/u/0/app/chat-b', false);
    const tab3 = await createSyntheticTab(3, '/u/1/app/chat-c', false);

    // Before background election, ALL 3 tabs are fail-closed non-readers -> ZERO /usage fetches on cold load!
    await tab1.waitForTimeout(120);
    assert.equal(usageLog.length, 0, 'Zero /usage requests before background election');

    // Step 1: Elect readers across the 3 tabs.
    assert.equal(await beat(1, tab1, true, true), true, 'Tab 1 (focused scope 0) elected');
    assert.equal(await beat(2, tab2, false, true), false, 'Tab 2 (background scope 0) denied');
    assert.equal(await beat(3, tab3, false, true), true, 'Tab 3 (sole visible scope 1) elected');
    await tab1.waitForTimeout(200);

    const s1Tab1 = usageLog.filter(r => r.tabId === 1).length;
    const s1Tab2 = usageLog.filter(r => r.tabId === 2).length;
    const s1Tab3 = usageLog.filter(r => r.tabId === 3).length;
    assert.equal(s1Tab1, 1, 'Tab 1 fetches /usage exactly once for scope 0');
    assert.equal(s1Tab2, 0, 'Tab 2 makes 0 /usage requests while Tab 1 is scope 0 reader');
    assert.equal(s1Tab3, 1, 'Tab 3 fetches /usage exactly once for scope 1');
    assert.equal(await tab1.evaluate(() => window.__KIMINO_TRACKER__.sessionData.realQuota.currentUsagePercent), 25);
    assert.equal(await tab3.evaluate(() => window.__KIMINO_TRACKER__.sessionData.realQuota.currentUsagePercent), 60);

    // Step 2: Foreground switch Tab 1 -> Tab 2, then hide Tab 1 -> Tab 2 takes over cleanly.
    bg.advance(1000);
    assert.equal(await beat(1, tab1, false, false), false, 'Hidden Tab 1 loses reader lease');
    assert.equal(await beat(2, tab2, true, true), true, 'Visible Tab 2 promoted to scope 0 reader');
    await tab2.waitForTimeout(200);
    assert.equal(usageLog.filter(r => r.tabId === 1).length, 1, 'Hidden Tab 1 makes 0 further requests');
    assert.equal(usageLog.filter(r => r.tabId === 2).length, 1, 'Promoted Tab 2 fetches initial /usage once');

    // Step 3: Account switch on Tab 2 (/u/0 -> /u/2) MUST revoke old lease BEFORE re-election!
    const preSwitchCount = usageLog.length;
    const revokedLease = await tab2.evaluate(() => {
      history.pushState({}, '', '/u/2/app/chat-new');
      window.__KIMINO_TRACKER__.checkRoute();
      return {
        scope: window.__KIMINO_TRACKER__.currentScope,
        reader: window.__KIMINO_TRACKER__._isQuotaReader
      };
    });
    assert.equal(revokedLease.scope, '2');
    assert.equal(revokedLease.reader, false, 'Account switch must immediately revoke previous reader lease');
    await tab2.waitForTimeout(120);
    assert.equal(usageLog.length, preSwitchCount, 'Zero /usage fetches before new scope is elected');

    bg.advance(1000);
    assert.equal(await beat(2, tab2, true, true), true, 'Tab 2 re-elected for new scope 2');
    await tab2.waitForTimeout(200);
    const scope2Fetches = usageLog.filter(r => r.tabId === 2 && r.url.includes('authuser=2'));
    assert.equal(scope2Fetches.length, 1, 'Re-elected Tab 2 fetches /usage?authuser=2 once');
    assert.equal(await tab2.evaluate(() => window.__KIMINO_TRACKER__.sessionData.realQuota.currentUsagePercent), 12);

    // Step 4: Failure retry MUST abort immediately if tab hides/demotes during the 800ms retry sleep!
    bg.advance(1000);
    assert.equal(await beat(1, tab1, true, true), true, 'Tab 1 restored as scope 0 reader');
    await tab1.waitForTimeout(100);
    const beforeFailCount = usageLog.filter(r => r.tabId === 1).length;
    failUsageForTab = 1;
    // Trigger failing refresh, then immediately hide & demote Tab 1 after attempt 0 fails (inside 800ms sleep)
    const refreshPromise = tab1.evaluate(() => {
      window.__KIMINO_TRACKER__.refreshUsageLedger('after-turn', true);
    });
    await tab1.waitForTimeout(150);
    await beat(1, tab1, false, false);
    await refreshPromise;
    await tab1.waitForTimeout(1100); // Wait past the 800ms retry backoff
    const afterFailCount = usageLog.filter(r => r.tabId === 1).length;
    assert.equal(afterFailCount - beforeFailCount, 1, 'Demoted/hidden tab must abort retry loop after attempt 0 (0 extra retries)');
    failUsageForTab = null;

    // Step 5: Independent 5h and weekly expiry in background desktopQuota (preserving real 0%).
    const tFresh = bg.getNow();
    bg.heartbeat(3, {
      scope: '1', active: true, visible: true,
      quotaAt: tFresh - 5 * 60_000, // 5h expired
      weekQuotaAt: tFresh,          // weekly fresh (real 0%)
      webQuota: { displaySource: 'official', fiveHourUsedPct: 60, weeklyUsedPct: 0 }
    });
    const qExpFive = bg.desktopQuota();
    assert.equal(qExpFive.fiveHourUsedPct, null, 'Expired 5h window cleared');
    assert.equal(qExpFive.weeklyUsedPct, 0, 'Fresh weekly 0% preserved independently');

    bg.heartbeat(3, {
      scope: '1', active: true, visible: true,
      quotaAt: tFresh,               // 5h fresh (real 0%)
      weekQuotaAt: tFresh - 5 * 60_000, // weekly expired
      webQuota: { displaySource: 'official', fiveHourUsedPct: 0, weeklyUsedPct: 44 }
    });
    const qExpWeek = bg.desktopQuota();
    assert.equal(qExpWeek.fiveHourUsedPct, 0, 'Fresh 5h 0% preserved independently');
    assert.equal(qExpWeek.weeklyUsedPct, null, 'Expired weekly window cleared');

    const summary = {
      ok: true,
      tabs: 3,
      totalUsageRequests: usageLog.length,
      perTab: {
        tab1: usageLog.filter(r => r.tabId === 1).length,
        tab2: usageLog.filter(r => r.tabId === 2).length,
        tab3: usageLog.filter(r => r.tabId === 3).length
      },
      retryAbortedOnDemotion: afterFailCount - beforeFailCount === 1,
      independentWindowExpiry: true
    };
    console.log(JSON.stringify(summary));
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; });
