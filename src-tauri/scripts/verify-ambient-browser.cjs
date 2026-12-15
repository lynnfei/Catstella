const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { DEFAULT_SETTINGS } = require('../../Antigravity-Cat-Widget/src/domain/settings.cjs');
const { lines } = require('../../Antigravity-Cat-Widget/assets/dialogue/zh-CN.json');

const root = path.resolve(__dirname, '../frontend-dist');
const origin = 'http://tauri.localhost';
const entry = origin + '/src/renderer/index.html';
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.cjs': 'text/javascript',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const minute = 60_000;
const idle = 12 * minute;

async function openPet(browser, viewport, wallTime, enabled) {
  const page = await browser.newPage({ viewport, timezoneId: 'Asia/Hong_Kong', reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/**', async route => {
    const file = path.resolve(root, '.' + new URL(route.request().url()).pathname);
    const contentType = mime[path.extname(file)];
    if (!file.startsWith(root + path.sep) || !contentType || !fs.existsSync(file)) return route.abort();
    await route.fulfill({ path: file, contentType });
  });
  await page.clock.install({ time: new Date(wallTime - 1000) });
  await page.clock.pauseAt(wallTime);
  await page.addInitScript(({ settings, dialogue }) => {
    Math.random = () => 0;
    let snapshot = {
      state: 'idle', settings, dialogue, dialogueTags: {}, visibility: { visible: true },
      ledger: { todayTokens: { total: 0 }, todayTurns: 0 }, quotaWindows: {}, source: {}
    };
    const listeners = new Map();
    const emit = (name, payload) => listeners.get(name)?.({ payload });
    window.fixture = {
      requests: 0, permission: true, delayPermission: false, started: false,
      patch(patch) {
        snapshot = { ...snapshot, ...patch, settings: { ...snapshot.settings, ...patch.settings } };
        emit('widget://snapshot', snapshot);
      },
      step() { emit('widget://step', { tokens: { total: 320, input: 200, output: 120 } }); },
      visibility(hidden) {
        Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    };
    window.__TAURI__ = {
      core: { async invoke(command) {
        if (command === 'widget_get') return snapshot;
        if (command === 'widget_ready') fixture.started = true;
        if (command === 'widget_can_chatter') {
          fixture.requests++;
          if (fixture.delayPermission) return new Promise(resolve => { fixture.allowPending = resolve; });
          return fixture.permission;
        }
        if (command === 'widget_pointer') return { total: 1, today: 1 };
      } },
      event: { async listen(name, handler) {
        listeners.set(name, handler);
        return () => listeners.delete(name);
      } }
    };
  }, { settings: { ...DEFAULT_SETTINGS, ambientChatter: enabled, bubbleOn: true,
    bubblePage: 'quota', clickCatAction: 'toggle', turnCostOn: true, turnCostDurationMs: 8000, sound: false },
    dialogue: lines });
  await page.goto(entry);
  await page.locator('#mascot[data-art-ready=true]').waitFor();
  await page.clock.runFor(80);
  assert.equal(await page.evaluate(() => fixture.started), true);
  return { page, errors };
}

async function advance(page, ms) {
  await page.clock.fastForward(ms);
  await page.clock.runFor(32);
}

async function expectPhrase(page, period) {
  assert.equal(await page.locator('#bubble').getAttribute('data-open'), 'true');
  assert.equal(await page.locator('#title').textContent(), '喵言喵语');
  const layout = await page.locator('#value').evaluate(value => {
    const body = document.querySelector('#bubble-body');
    return { text: value.textContent, phrase: value.classList.contains('agy-phrase'),
      horizontalOverflow: body.scrollWidth > body.clientWidth + 1,
      verticalOverflow: body.scrollHeight > body.clientHeight + 1 };
  });
  assert.ok(lines.ambient[period].includes(layout.text), layout.text);
  assert.deepEqual(layout, { text: layout.text, phrase: true, horizontalOverflow: false, verticalOverflow: false });
}

async function verifyEnglish(browser, viewport) {
  const pack = require('../../Antigravity-Cat-Widget/assets/dialogue/en-US.json');
  const { page, errors } = await openPet(browser, viewport, Date.parse('2026-12-04T11:20:00+08:00'), true);
  await page.evaluate(pack => fixture.patch({ settings: { dialogueLocale: 'en-US' },
    dialogue: pack.lines, dialogueTags: pack.expressionTags }), pack);
  await advance(page, idle);
  assert.ok(pack.lines.ambient.lunch.includes(await page.locator('#value').textContent()));
  const report = await page.evaluate(lines => {
    const body = document.querySelector('#bubble-body');
    const value = document.querySelector('#value');
    const detail = document.querySelector('#detail');
    const meta = document.querySelector('#meta');
    const fields = { today: 9999, count: 99999, tools: '3 tools', step: 1234, delta: 12, remaining: 42, version: 'v0.8.0' };
    const overflow = [];
    let total = 0;
    function measure(pool, group) {
      if (!Array.isArray(pool)) {
        for (const [key, list] of Object.entries(pool)) measure(list.lines || list, group + '.' + key);
        return;
      }
      const caption = { warning: '5h 剩余 12%', 'model-waiting': 'Antigravity 正在等你审批或回复',
        'update-notice': '可在设置「连接 → 检查更新」查看详情' }[group];
      detail.hidden = !caption;
      detail.textContent = caption || '';
      meta.hidden = group.startsWith('ambient') || group.startsWith('pet');
      meta.textContent = '本机 Antigravity 日志';
      pool.forEach((item, i) => {
        const text = item.text || item;
        total++;
        for (const name of text.includes('{user}') ? ['Alex', 'W'.repeat(16), '星'.repeat(16)] : ['Alex']) {
          value.textContent = CatstellaDialogue.formatLine(text, { locale: 'en-US', mode: 'custom', name }, fields);
          if (body.scrollWidth > body.clientWidth + 1 || body.scrollHeight > body.clientHeight + 1) {
            overflow.push(group + '#' + (i+1) + '/' + name[0]);
          }
        }
      });
    }
    for (const [key, pool] of Object.entries(lines)) measure(pool, key);
    return { total, overflow, width: body.clientWidth };
  }, pack.lines);
  console.log('English dialogue layout', report);
  assert.ok(report.width > 0);
  assert.deepEqual(report.overflow, []);
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  assert.ok(fs.existsSync(path.join(root, 'src/renderer/index.html')), 'Run prepare-frontend.cjs first');
  const browser = await chromium.launch({ headless: true, channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge' });
  try {
    await verifyEnglish(browser, {width: 360, height: 604});
    await verifyEnglish(browser, {width: 272, height: 580});
    const { page, errors } = await openPet(browser, { width: 360, height: 604 },
      Date.parse('2026-12-04T10:40:00+08:00'), undefined);
    await advance(page, idle);
    assert.equal(await page.evaluate(() => fixture.requests), 0, 'missing legacy setting stays off');

    await page.evaluate(() => fixture.patch({ settings: { ambientChatter: true } }));
    await advance(page, 5 * minute);
    await page.evaluate(() => fixture.visibility(true));
    await advance(page, 5 * minute);
    await page.evaluate(() => fixture.visibility(false));
    assert.equal(await page.evaluate(() => fixture.requests), 0, 'resume does not speak');
    await advance(page, 2 * minute);
    await expectPhrase(page, 'lunch');

    await page.evaluate(() => fixture.step());
    assert.equal(await page.locator('#title').textContent(), '模型步骤完成');
    await advance(page, 4600);
    assert.equal(await page.locator('#title').textContent(), '模型步骤完成', 'ambient cleanup preserves a newer notice');
    await advance(page, 10_000);
    await page.evaluate(() => fixture.patch({ modelActivity: { kind: 'model-waiting', waitingUser: true } }));
    await advance(page, idle - 15_000);
    assert.equal(await page.evaluate(() => fixture.requests), 1, 'waiting activity gates ambient locally');
    await page.evaluate(() => {
      fixture.patch({ modelActivity: null });
      fixture.delayPermission = true;
    });
    await advance(page, minute);
    assert.equal(await page.evaluate(() => fixture.requests), 2);
    await page.locator('#side-widget-trigger').dispatchEvent('click');
    assert.equal(await page.locator('#title').textContent(), 'Gemini Models');
    await page.locator('#next').dispatchEvent('click');
    assert.equal(await page.locator('#title').textContent(), '喵言喵语');
    const requestedLine = await page.locator('#value').textContent();
    await page.evaluate(() => fixture.allowPending(true));
    assert.equal(await page.locator('#value').textContent(), requestedLine, 'late permission preserves the requested line');
    assert.deepEqual(errors, []);
    await page.close();

    const quip = await openPet(browser, { width: 272, height: 580 },
      Date.parse('2026-12-04T11:20:00+08:00'), true);
    await quip.page.evaluate(() => fixture.patch({ settings: {
      headPatDay: '2026-12-4', headPatToday: 12, headPatTotal: 37,
      userHonorificMode: 'custom', customHonorific: '船长'
    } }));
    await advance(quip.page, idle);
    const countLine = await quip.page.locator('#value').textContent();
    assert.match(countLine, /12 次/);
    assert.match(countLine, /船长/);
    assert.doesNotMatch(countLine, /[{}]/);
    await advance(quip.page, 4600);
    await advance(quip.page, idle - 4600);
    await expectPhrase(quip.page, 'lunch');
    assert.deepEqual(quip.errors, []);
    await quip.page.close();

    const midnight = await openPet(browser, { width: 272, height: 580 },
      Date.parse('2026-12-04T23:55:00+08:00'), true);
    await midnight.page.evaluate(() => fixture.patch({settings:{headPatDay:'2026-12-4',headPatToday:100,headPatTotal:100}}));
    await advance(midnight.page, idle);
    await expectPhrase(midnight.page, 'lateNight');
    await midnight.page.evaluate(() => fixture.patch({ settings: { ambientChatter: false } }));
    await advance(midnight.page, 100);
    assert.equal(await midnight.page.locator('#bubble').getAttribute('data-open'), 'false');
    await advance(midnight.page, idle);
    assert.equal(await midnight.page.evaluate(() => fixture.requests), 1);
    assert.deepEqual(midnight.errors, []);
    console.log('Staged Tauri pet: local time selection, pause, priority, default-off and two window sizes passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

