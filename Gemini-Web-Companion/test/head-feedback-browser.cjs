const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const source = process.env.CATSTELLA_TEST_ROOT || root;

// Real decoded WAVs and browser animation clock. The output latency is an
// estimate, not a loopback recording of the user's physical audio device.
(async () => {
  const browser = await chromium.launch({ channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: {width: 1000, height: 800} });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://pet.test/**', route => {
      const file = new URL(route.request().url()).pathname;
      if (/^\/assets\/audio\/interaction-(press|release)\.wav$/.test(file))
        return route.fulfill({path: path.join(source, file), contentType: 'audio/wav'});
      return route.fulfill({body: '<!doctype html><main>fixture</main>', contentType: 'text/html'});
    });
    await page.goto('https://pet.test/app');
    for (const name of ['ambient', 'pet-behavior', 'interaction-audio', 'usage-viewer'])
      await page.addScriptTag({path: path.join(source, 'content', name + '.js')});
    await page.evaluate(() => {
      window.KIMINO_API = {
        getURL: file => file.startsWith('assets/audio/') ? '/' + file :
          'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="240"/>'),
        storageGet: async () => ({enabled:true, bubbleVisible:true, soundEnabled:true, ambientChatter:false}),
        onChanged: callback => { window.change = callback; },
        storageSet: async () => true, sendMessage: async () => null
      };
      const snapshot = {status:'idle', turns:1, totalTokensEst:100, fatiguePercent:10, realQuota:{}};
      window.__KIMINO_TRACKER__ = {sessionData:snapshot, subscribe: f => f(snapshot)};
      window.CatstellaInteractionAudio = class extends window.CatstellaInteractionAudio {
        constructor(url) { super(url); window.engine = this; }
      };
      window.starts = [];
      const start = AudioBufferSourceNode.prototype.start;
      const stop = AudioBufferSourceNode.prototype.stop;
      AudioBufferSourceNode.prototype.start = function(when, offset = 0) {
        starts.push({source:this, time:performance.now(), offset, when});
        return start.apply(this, arguments);
      };
      AudioBufferSourceNode.prototype.stop = function() {
        starts.find(s => s.source === this).stopped = true;
        return stop.apply(this, arguments);
      };
    });
    await page.addScriptTag({path: path.join(source, 'content/widget.js')});
    const target = page.locator('.kimino-character-box');
    await target.waitFor();
    await page.waitForFunction(() => window.engine?.buffers.size === 2 && window.change);
    const box = await target.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 3;
    await page.mouse.move(x, y);
    await target.evaluate(el => {
      window.layer = el.querySelector('.kimino-press-layer');
      window.events = [];
      window.counts = [];
      for (const type of ['pointerdown', 'pointerup']) el.addEventListener(type, () => counts.push(starts.length));
      for (const type of ['pointerdown', 'pointerup']) el.addEventListener(type, () => {
        events.push(performance.now());
      }, true);
    });
    await page.mouse.down();
    await page.waitForTimeout(210);
    const held = await page.evaluate(() => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(layer).transform);
      return [matrix.m11, matrix.m22];
    });
    assert.deepEqual(held, [1.08, .86]);
    await page.mouse.up();
    const result = await page.evaluate(async () => {
      const motion = layer.getAnimations().find(a => a.id === 'catstella-head-tap');
      const frames = motion.effect.getKeyframes();
      const heights = frames.map(f => new DOMMatrixReadOnly(f.transform).m22);
      const peak = frames[heights.indexOf(Math.max(...heights))].computedOffset * motion.effect.getTiming().duration;
      const sample = starts[1].source.buffer;
      const pcm = sample.getChannelData(0);
      let loudest = 0;
      for (let i = 0; i < pcm.length; i++) if (Math.abs(pcm[i]) > Math.abs(pcm[loudest])) loudest = i;
      const soundPeak = 1000 * (loudest / sample.sampleRate + Math.min(.04, engine.context.outputLatency || 0));
      await motion.finished;
      return {peak, soundPeak, heights, dispatch:starts.map((s, i) => s.time - events[i]),
        settled: getComputedStyle(layer).transform};
    });
    assert.ok(Math.abs(result.peak - result.soundPeak) < 8, JSON.stringify(result));
    assert.ok(Math.max(...result.heights) > 1.05 && result.heights.at(-3) < .995);
    assert.equal(result.settled, 'none');
    assert.deepEqual(await page.evaluate(() => counts), [1, 2], 'sounds start inside the pointer handlers');
    // Same-frame tap followed by a second tap mid-rebound. No timers or
    // animation waits are allowed between the pointer and audio commands.
    await page.mouse.click(x, y);
    const quick = await page.evaluate(() => {
      const motion = layer.getAnimations()[0];
      window.original = motion;
      return {heights: motion.effect.getKeyframes().map(f => new DOMMatrixReadOnly(f.transform).m22),
        audible: starts.slice(-2).every(s => !s.stopped && s.when === 0),
        press: starts.at(-2).source.buffer === engine.buffers.get('press'),
        release: starts.at(-1).source.buffer === engine.buffers.get('release')};
    });
    assert.ok(quick.audible && quick.press && quick.release);
    assert.ok(Math.min(...quick.heights) < .93);
    await page.waitForTimeout(75);
    await page.mouse.down();
    assert.ok(await page.evaluate(() => layer.getAnimations()[0] === original));
    await page.mouse.up();
    assert.ok(await page.evaluate(() => {
      change({soundEnabled:{newValue:false}}, 'local');
      return engine.contacts.size === 0 && starts.slice(-2).every(s => s.stopped);
    }));
    await page.mouse.click(x, y);
    assert.equal(await page.evaluate(() => starts.length), 6);
    await page.mouse.down();
    await page.waitForTimeout(840);
    assert.equal(await page.evaluate(() => getComputedStyle(layer).transform), 'none');
    await page.mouse.up();
    assert.deepEqual(errors, []);
    console.log('PASS: desktop hold, spring, decoded contact pair, retrigger, mute, hold expiry', result);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
