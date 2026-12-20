const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const { chromium } = require('playwright');
const source = path.join(__dirname, '..', 'content');

// A computed filter alone does not prove glass is visible. Fine stripes should
// disappear but broad changes of the wallpaper must still show through.
async function checkPixels(page, gecko) {
  await page.evaluate(enabled => {
    const root = document.documentElement;
    if (enabled) root.dataset.kgEngine = 'gecko';
    else delete root.dataset.kgEngine;
  }, gecko);
  const filter = selector => page.locator(selector).evaluate(el => getComputedStyle(el).backdropFilter);
  assert.match(await filter('input-area-v2'), /blur/);
  assert.equal(await filter('.quote-container'), 'none');
  assert.equal(await filter('.input-area'), 'none');
  const card = await filter('model-response');
  if (gecko || await page.locator('html').getAttribute('data-kg-glass-mode')) assert.equal(card, 'none');
  else assert.match(card, /blur/);
  const {data, info} = await sharp(await page.screenshot()).greyscale().raw().toBuffer({resolveWithObject:true});
  function sample(x, y) {
    const index = y * info.width + x;
    const pixels = data.subarray(index, index + 40);
    return {
      range: Math.max(...pixels) - Math.min(...pixels),
      mean: pixels.reduce((sum, value) => sum + value, 0) / pixels.length
    };
  }
  assert.ok(sample(20, 100).range > 80, 'wallpaper outside the column stays sharp');
  for (const y of [100, 280]) {
    const dark = sample(360, y);
    const bright = sample(600, y);
    assert.ok(dark.range < 8 && bright.range < 8, 'fine detail must be diffused at y=' + y);
    assert.ok(bright.mean - dark.mean > 15, 'glass is not opaque at y=' + y);
  }
}

async function main() {
  const browser = await chromium.launch({channel:process.env.SKIN_BROWSER_CHANNEL || 'msedge'});
  try {
    const page = await browser.newPage({viewport:{width:1000,height:480}});
    await page.setContent(`<!doctype html><html class="kimino-dream-active"><style>
      body { margin:0 }
      #kimino-dream-wallpaper {
        inset:0; opacity:.88; --kg-column-width:500px;
        background-image:linear-gradient(to right, #0007 50%, #fff7 50%),
          repeating-linear-gradient(to right, black 0 5px, white 5px 10px);
      }
      model-response {height:200px; max-width:500px!important}
      input-area-v2 {display:block; width:500px; margin:auto}
      .input-area {background:white; backdrop-filter:blur(30px); height:100px}
    </style><body>
    <div id="kimino-dream-wallpaper"></div>
    <model-response class="has-thoughts"><message-content></message-content></model-response>
    <input-area-v2><div class="input-area"><rich-textarea></rich-textarea><div class="quote-container"></div></div></input-area-v2>
    </body></html>`);
    await page.addStyleTag({path:path.join(source,'skin.css')});
    await checkPixels(page, false);
    // Even a visually neutral mask or filter isolates a descendant's backdrop.
    // The computed blur can be correct while the stripes stay perfectly sharp.
    await page.evaluate(() => {
      const chat = document.createElement('chat-window');
      chat.style.cssText = 'display:block;mask-image:linear-gradient(black,black)';
      const scroller = document.createElement('infinite-scroller');
      scroller.className = 'chat-history';
      scroller.style.cssText = 'display:block;filter:brightness(1)';
      const container = document.createElement('input-container');
      container.style.cssText = 'display:block;backdrop-filter:blur(0px)';
      scroller.append(document.querySelector('model-response'));
      container.append(document.querySelector('input-area-v2'));
      chat.append(scroller, container);
      document.body.append(chat);
    });
    await checkPixels(page, false);
    await checkPixels(page, true);
    await page.evaluate(() => { document.documentElement.dataset.kgGlassMode = 'shared'; });
    await checkPixels(page, false);
    for (const mode of ['solid', 'native']) {
      const state = await page.evaluate(mode => {
        const root = document.documentElement;
        root.dataset.kiminoStyle = mode;
        root.classList.toggle('kimino-dream-active', mode !== 'native');
        return [getComputedStyle(document.querySelector('#kimino-dream-wallpaper'), '::before').content, getComputedStyle(document.querySelector('#kimino-dream-wallpaper'), '::after').content,
          getComputedStyle(document.querySelector('input-area-v2')).backdropFilter];
      }, mode);
      assert.deepEqual(state, ['none','none','none']);
    }
    console.log('PASS: wallpaper detail, transmission, thought-answer glass, single input filter and mode cleanup');
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
