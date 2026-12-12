const assert = require('node:assert/strict');
const path = require('node:path');

// Reuse the exact frontend files and isolated origin from the settings HUD test.
module.exports = async function verifyUsage(page) {
  const capture = async name => {
    if (process.env.CATSTELLA_TEST_SCREENSHOTS) {
      await page.screenshot({ path: path.join(process.env.CATSTELLA_TEST_SCREENSHOTS, name + '.png'), animations: 'disabled' });
    }
  };
  await page.addInitScript(() => {
    const now = Date.now();
    const handlers = {};
    window.usageActions = [];
    window.current = {
      settings: { reducedMotion: false, characterPack: 'gemini-star-v1' },
      sourceOnline: true,
      ledger: {
        revision: 1, todaySteps: 45, todayTokens: { prompt: 32100, cache: 86000, output: 9760, total: 127860 },
        activityBuckets: Array.from({length: 24}, (_, i) => [now - i * 3600000, i % 7])
      },
      quotaWindows: { online: true, modelInfo: { modelName: 'Gemini 4 Neon Applies to /btw and messages sent after this turn', thinking: 'XHigh' },
        gemini: { fiveHour: 0, weekly: 74 } },
      quotaForecast: { gemini: {
        fiveHour: { remaining: 0, observedAt: now, resetAt: now + 7200000 },
        weekly: { remaining: 74, rate: 0.3, observedAt: now, resetAt: now + 190800000, etaAt: now + 260000000 }
      } },
      webCompanion: { online: false }
    };
    const steps = Array.from({length: 24}, (_, i) => {
      const input = i * 456 + (i % 4) * 1920;
      const cache = 9100 + (i % 5) * 390;
      const output = 400 + (i % 2) * 186;
      return { index: 1 + i, at: now - (23 - i) * 60000, tokens: { input, cache, output, total: input + cache + output } };
    });
    const sum = key => steps.reduce((n,s) => n + s.tokens[key], 0);
    window.entries = [
      { key: 'aabbcc', count: 24, last: now, steps, tokens: {input: sum('input'), cache: sum('cache'), output: sum('output'), total: sum('total')} },
      { key: 'ccddff', count: 1, last: now - 86400000, steps: [{ index: 4, at: now - 86400000,
        tokens: {input: 0, cache: null, output: 123, total: null} }], tokens: {input: 0, cache: null, output: 123, total: null} }
    ];
    window.sendUpdate = (changes = {}) => {
      Object.assign(current, changes);
      handlers['widget://usage']({payload: structuredClone(current)});
    };
    window.__TAURI__ = {
      core: { invoke: async (cmd,{action}) => {
        if (cmd !== 'usage_panel') throw new Error(cmd);
        usageActions.push(action);
        if (action === 'read') return structuredClone(current);
        if (action === 'sessions') return { items: structuredClone(entries), revision: current.ledger.revision };
      } },
      event: { listen: async (key, handler) => { handlers[key] = handler; } }
    };
  });
  await page.setViewportSize({width:388,height:618});
  await page.goto('https://hud.test/usage.html');
  const text = selector => page.locator(selector).innerText();
  const noOverflow = async () => {
    const issues = await page.evaluate(() => [...document.querySelectorAll('body,.monitor,.content,main,.box,.pair,.legend,footer')]
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map(el => [el.className || el.tagName,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(issues, []);
    assert.doesNotMatch(await text('body'), /NaN|undefined|Infinity|Applies to/i);
  };
  await page.locator('#chart button').last().waitFor();
  assert.equal(await page.locator('#chart button').count(), 24);
  assert.match(await text('#modelName'), /Gemini 4 Neon/);
  assert.equal(await page.locator('#sessions').inputValue(), '');
  assert.match(await text('#stepName'), /#24 /);
  await noOverflow();
  assert.ok(await page.locator('main').evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'default window fits the session summary');
  await capture('usage-session');
  await page.locator('#chart button').last().press('ArrowLeft');
  assert.match(await text('#stepName'), /#23 /);
  await page.locator('#chart button').first().click();
  await page.mouse.move(0, 0);
  await page.evaluate(() => { sendUpdate(); sendUpdate({ activity: 'model-running' }); });
  assert.equal(await page.evaluate(() => usageActions.filter(s => s === 'sessions').length),1);
  assert.match(await text('#stepName'), /#1 /);
  await page.locator('#sessions').selectOption('ccddff');
  assert.equal(await text('#total'), '—');
  assert.equal(await text('#hit'), '—');
  assert.equal(await text('#average'), '123');
  assert.equal(await page.locator('#chart button[data-missing]').count(),1);
  await page.evaluate(() => {
    entries[1].count++;
    sendUpdate({ ledger: {...current.ledger, revision: 2} });
  });
  await page.waitForFunction(() => document.querySelector('#stepTotal').textContent === '共 2 步');
  assert.equal(await page.locator('#sessions').inputValue(), 'ccddff');
  await page.locator('#sessions').selectOption('');
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage',{key:'catstella_hud_mode',newValue:'dark'})));
  await capture('usage-dark');
  await page.locator('[data-tab=quota]').click();
  assert.equal(await text('#five b'), '0%');
  assert.match(await text('#five small'), /已耗尽/);
  assert.equal(await text('#week b'), '74%');
  assert.match(await text('#week small'), /预计可撑至重置/);
  assert.equal(await page.locator('#activity span').count(), 24);
  await noOverflow();
  await capture('usage-quota');
  await page.setViewportSize({width:300, height:360});
  await page.locator('[data-tab=session]').click();
  await noOverflow();
  await page.locator('[data-tab=quota]').click();
  await noOverflow();
  await page.evaluate(() => {
    entries.length = 0;
    sendUpdate({settings: {reducedMotion: true, characterPack:'genai-pink'},
      quotaWindows:{ ...current.quotaWindows, stale: true },ledger:{...current.ledger,revision:3}});
  });
  assert.equal(await text('#five b'),'—');
  assert.equal(await text('#week b'),'—');
  assert.equal(await page.evaluate(() => usageActions.filter(s => s === 'sessions').length),2);
  assert.equal(await page.locator('html[data-reduced-motion][data-skin=pink]').count(),1);
  await noOverflow();
  for (const action of ['left','right','refresh','settings']) await page.locator('[data-action=' + action + ']').click();
  await page.locator('#pin').click();
  assert.equal(await page.locator('#pin').getAttribute('aria-pressed'), 'false');
  await page.locator('#pin').click();
  await page.locator('[data-tab=session]').click();
  await page.locator('#empty').waitFor();
  await noOverflow();
  await page.locator('#seeQuota').click();
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => usageActions.filter(s => !['read','sessions'].includes(s))),
    ['left','right','refresh','settings','unpin','pin','close']);
};
