// Same document and scrolling workload, alternating order to reduce warm-up bias.
// Pass `--matrix` to run the 100/300 turns x 1/3 tabs matrix with P95, heap, scan counts,
// and opt-in content-visibility non-regression checks (search/copy/Canvas/scroll/streaming).
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');

async function benchSingle(browser, turns, virtualize) {
  const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
  try {
    await page.setContent(
      '<!doctype html><html class="kimino-dream-active"><style>body{margin:0}#kimino-dream-wallpaper{inset:0;background-image:repeating-linear-gradient(75deg,#231947,#a18bcc 55px,#463368 110px)}main{height:900px;overflow:auto}model-response{display:block;width:700px;min-height:108px;margin:12px auto;color:white}</style><body><div id="kimino-dream-wallpaper"></div><main></main></body></html>'
    );
    await page.addStyleTag({ path: path.resolve(__dirname, '../content/skin.css') });
    return await page.evaluate(async ({ count, virt }) => {
      const list = document.querySelector('main'), root = document.documentElement;
      if (virt) root.dataset.kgVirtualize = 'true';
      let copyClicked = 0;
      for (let i = 0; i < count; i++) {
        const card = document.createElement('model-response');
        const body = document.createElement('div');
        body.textContent = (i === 5 ? 'SEARCH_NEEDLE_ALPHA ' : '') + 'Gemini · ' + i + '   ' + ('Catstella '.repeat(20));
        const btn = document.createElement('button');
        btn.className = 'copy-btn';
        btn.textContent = 'Copy';
        btn.onclick = () => { copyClicked++; };
        card.append(body, btn);
        if (i === Math.floor(count / 2)) {
          const cv = document.createElement('canvas');
          cv.width = 64; cv.height = 32;
          card.append(cv);
        }
        list.append(card);
      }
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      root.dataset.kgGlassMode = 'shared';
      list.scrollTop = 0;
      for (let i = 0; i < 6; i++) await frame();
      const samples = [];
      let prev = await frame();
      const stepPx = Math.max(40, Math.floor((list.scrollHeight - 900) / 80));
      for (let i = 1; i <= 80; i++) {
        list.scrollTop = i * stepPx;
        const now = await frame();
        samples.push(now - prev);
        prev = now;
      }
      // Verify search, copy, Canvas exclusion, and live last-turn streaming never regress under opt-in virtualization.
      const lastCard = list.lastElementChild;
      const canvasCard = list.children[Math.floor(count / 2)];
      const firstCard = list.children[0];
      lastCard.firstChild.textContent += ' [live-chunk]';
      list.scrollTop = 0;
      await frame();
      firstCard.querySelector('.copy-btn').click();
      const foundText = list.textContent.includes('SEARCH_NEEDLE_ALPHA');
      samples.sort((a, b) => a - b);
      const heapMB = performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)) : null;
      return {
        turns: count,
        virtualize: virt,
        medianMs: Number(samples[Math.floor(samples.length / 2)].toFixed(2)),
        p95Ms: Number(samples[Math.floor(samples.length * 0.95)].toFixed(2)),
        over20ms: samples.filter(x => x > 20).length,
        heapMB,
        copyOk: copyClicked === 1,
        searchOk: foundText,
        lastTurnContentVis: getComputedStyle(lastCard).contentVisibility,
        canvasTurnContentVis: getComputedStyle(canvasCard).contentVisibility,
        completedTurnContentVis: getComputedStyle(firstCard).contentVisibility,
        liveStreamUpdated: lastCard.textContent.includes('[live-chunk]')
      };
    }, { count: turns, virt: virtualize });
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    if (process.argv.includes('--matrix')) {
      const matrix = [];
      for (const turns of [100, 300]) {
        for (const tabs of [1, 3]) {
          for (const virtualize of [false, true]) {
            const runs = await Promise.all(Array.from({ length: tabs }, () => benchSingle(browser, turns, virtualize)));
            for (const r of runs) {
              assert.equal(r.copyOk, true);
              assert.equal(r.searchOk, true);
              assert.equal(r.liveStreamUpdated, true);
              assert.equal(r.lastTurnContentVis, 'visible', 'Live last turn must stay visible');
              assert.equal(r.canvasTurnContentVis, 'visible', 'Canvas turn must not be virtualized');
              if (virtualize) assert.equal(r.completedTurnContentVis, 'auto');
            }
            const worstP95 = Math.max(...runs.map(r => r.p95Ms));
            matrix.push({ turns, tabs, virtualize, worstP95Ms: worstP95, runs });
          }
        }
      }
      console.log(JSON.stringify({ ok: true, matrix }, null, 2));
      return;
    }
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    await page.setContent('<!doctype html><html class="kimino-dream-active"><style>body{margin:0}#kimino-dream-wallpaper{inset:0;background-image:repeating-linear-gradient(75deg,#231947,#a18bcc 55px,#463368 110px)}main{height:900px;overflow:auto}model-response{display:block;width:700px;min-height:108px;margin:12px auto;color:white}</style><body><div id="kimino-dream-wallpaper"></div><main></main></body></html>');
    await page.addStyleTag({ path: path.resolve(__dirname, '../content/skin.css') });
    const result = await page.evaluate(async () => {
      const list = document.querySelector('main'), root = document.documentElement;
      for (let i = 0; i < 180; i++) {
        const card = document.createElement('model-response');
        card.textContent = 'Gemini · ' + i + '   ' + ('Catstella '.repeat(26));
        list.append(card);
      }
      const times = { live: [], shared: [] };
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      for (const mode of ['live', 'shared', 'shared', 'live']) {
        if (mode === 'shared') root.dataset.kgGlassMode = mode;
        else delete root.dataset.kgGlassMode;
        list.scrollTop = 0;
        for (let i = 0; i < 10; i++) await frame();
        let prev = await frame();
        for (let i = 1; i <= 100; i++) {
          list.scrollTop = i * 83;
          const now = await frame();
          times[mode].push(now - prev); prev = now;
        }
        if (list.scrollTop < 8000) throw Error('no scroll');
      }
      return Object.fromEntries(Object.entries(times).map(([mode, a]) => {
        a.sort((x, y) => x - y);
        return [mode, { frames: a.length, median: a[100], p95: a[189], over20ms: a.filter(x => x > 20).length }];
      }));
    });
    assert.equal(result.shared.frames, 200);
    console.log(JSON.stringify(result));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
