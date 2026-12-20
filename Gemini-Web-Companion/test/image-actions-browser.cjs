const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

async function checkImageActions(page) {
  await page.setContent(`<style>
    button, mat-icon, span { color:#191919 }
    button { background:#eee }
    button:focus-visible { outline:2px solid white }
  </style>
  <generated-image>
    <button id="preview"><img alt="preview"></button>
    <button id="edit"><span>Edit</span></button>
    <button id="more" style="background-color:#222">...</button>
    <button id="download">Download</button>
  </generated-image>
  <div class="cdk-overlay-pane image-expansion-dialog"></div>
  <div class="cdk-overlay-pane"><div role="menu">
    <button role="menuitem"><mat-icon>copy</mat-icon><span>Copy</span></button>
    <button role="menuitem" disabled>Save</button>
  </div></div>`);
  await page.addStyleTag({path:path.join(root,'content/skin.css')});
  const style = (selector, key) => page.locator(selector).evaluate((el, prop) => getComputedStyle(el)[prop], key);
  const label = '[role=menuitem] span';
  const nativeColor = await style(label, 'color');
  const preview = await style('#preview', 'backgroundColor');
  await page.locator('html').evaluate(el => el.classList.add('kimino-dream-active'));
  await page.keyboard.press('Tab');
  await page.locator('[role=menuitem]:enabled').focus();
  for (const palette of ['default', 'pink', 'ocean', 'onyx']) {
    await page.locator('html').evaluate((el, value) => el.dataset.kiminoPalette = value, palette);
    for (const selector of [label, 'mat-icon', '#edit span']) {
      assert.equal(await style(selector, 'color'), 'rgb(241, 237, 250)');
    }
    assert.equal(await style('button:disabled', 'color'), 'rgb(176, 169, 191)');
    assert.equal(await style('button:focus-visible', 'outlineStyle'), 'solid');
    assert.notEqual(await style('button:focus-visible', 'backgroundColor'), 'rgba(0, 0, 0, 0)');
    const chip = await style('#edit', 'backgroundColor');
    assert.equal(await style('#more', 'backgroundColor'), chip);
    assert.equal(await style('#download', 'backgroundColor'), chip);
    assert.equal(await style('#preview', 'backgroundColor'), preview);
  }
  await page.locator('html').evaluate(el => el.classList.remove('kimino-dream-active'));
  assert.equal(await style(label, 'color'), nativeColor);
  assert.equal(await style('#more', 'backgroundColor'), 'rgb(34, 34, 34)');
}

async function main() {
  const browser = await chromium.launch({channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge'});
  try {
    await checkImageActions(await browser.newPage());
    console.log('PASS: image controls and menu colors across palettes');
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
