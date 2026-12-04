'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { CONFIG, openWorkspace } = require('./model.cjs');
const { HOST, createServer } = require('./server.cjs');
const { fixture, SOURCE_ROOT } = require('./test-fixture.cjs');

async function main() {
  const project = fixture();
  const workspace = openWorkspace(project.root, {
    now: () => Date.parse('2026-12-04T00:00:00Z'),
    fetchMetadata: async source => ({
      tag: (source.prefix || 'v') + '8.0.0', kind: 'tag', publishedAt: null
    })
  });
  const current = workspace.state();
  const sourceLine = current.dialogue.lines.find(line => line.group.endsWith('#talkGroups.tsundere') && line.text.includes('{user}'));
  const target = current.dialogue.groups.find(group => group.id.endsWith('#talkGroups.cheer'));
  const file = path.join(project.root, CONFIG);
  const server = createServer(workspace);
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, HOST, resolve);
    });
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, timezoneId: 'Asia/Hong_Kong' });
    page.setDefaultTimeout(6000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const origin = 'http://' + HOST + ':' + server.address().port;
    await page.goto(origin);
    await page.locator('#upstream-list button').first().waitFor();

    await page.locator('#refresh').click();
    await page.locator('#upstream-list').getByText('tauri-v8.0.0').waitFor();
    await page.locator('#plan-scope').fill('核对 Windows 窗口层级');
    await page.locator('#plan-reason').fill('只评估前台切换和宿主退出后的表现。');

    await page.locator('#tab-upstreams').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#tab-dialogue').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#tab-dialogue').evaluate(button => button === document.activeElement), true);
    await page.locator('#dialogue-search').fill(sourceLine.text);
    await page.locator('#dialogue-list button').first().click();
    assert.equal(await page.locator('#line-text').inputValue(), sourceLine.text);
    await page.locator('#line-text').fill('{user}，先伸个懒腰，再去追下一颗星。');
    await page.locator('#line-group').selectOption(target.id);

    await page.locator('#tab-dialogue').focus();
    await page.keyboard.press('End');
    assert.equal(await page.locator('#tab-store').getAttribute('aria-selected'), 'true');
    await page.locator('#store-kind').selectOption('wallpaper');
    const preview = page.locator('#asset-preview img');
    await preview.waitFor();
    await page.waitForFunction(() => document.querySelector('#asset-preview img')?.naturalWidth > 0);
    await page.locator('#store-list button[data-id="stella-halloween"]').click();
    await page.locator('#feature').focus();
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#feature').getAttribute('aria-pressed'), 'true');
    await page.locator('#asset-up').click();
    assert.equal(await page.locator('#store-list button').first().getAttribute('data-id'), 'stella-halloween');

    await page.keyboard.press('Control+s');
    await page.getByText('计划已保存', { exact: true }).waitFor();
    const disk = fs.readFileSync(file, 'utf8');
    let config = JSON.parse(disk);
    assert.equal(config.schemaVersion, 1);
    assert.equal(config.upstream.plans.tauri.scope, '核对 Windows 窗口层级');
    assert.equal(config.changes.dialogue[sourceLine.id].group, target.id);
    assert.deepEqual(config.changes.store.featured, ['stella-halloween']);
    assert.deepEqual(config.changes.store.moves, [{ id: 'stella-halloween', before: 'gemini-character-sheet-v1' }]);

    await page.reload();
    await page.locator('#upstream-list button').first().waitFor();
    assert.equal(await page.locator('#plan-scope').inputValue(), '核对 Windows 窗口层级');
    await page.locator('#plan-scope').fill('临时改动');
    await page.locator('#discard').click();
    await page.getByText('已重新载入保存内容', { exact: true }).waitFor();
    assert.equal(await page.locator('#plan-scope').inputValue(), '核对 Windows 窗口层级');
    assert.equal(fs.readFileSync(file, 'utf8'), disk);

    const screenshots = process.argv.includes('--screenshots') ? path.join(SOURCE_ROOT, 'evidence', 'workbench') : null;
    if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
    await page.locator('#tab-dialogue').click();
    await page.locator('#dialogue-group').selectOption(target.id);
    await page.locator('#dialogue-search').fill('下一颗星');
    await page.locator('#dialogue-list button').first().click();
    assert.equal(await page.locator('#line-text').inputValue(), '{user}，先伸个懒腰，再去追下一颗星。');
    assert.equal(await page.locator('#line-group').inputValue(), target.id);
    await page.locator('#dialogue-search').fill('');
    await page.locator('#dialogue-list button').filter({ hasText: '下一颗星' }).click();
    await page.locator('#dialogue-list').evaluate(div => { div.scrollTop = 0; });
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'dialogue.png'), animations: 'disabled' });

    await page.locator('#tab-store').click();
    await page.locator('#store-kind').selectOption('wallpaper');
    assert.equal(await page.locator('#store-list button').first().getAttribute('data-id'), 'stella-halloween');
    await page.locator('#store-list button').first().click();
    await page.waitForFunction(() => document.querySelector('#asset-preview img')?.naturalWidth > 0);
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'catalog.png'), animations: 'disabled' });
    await page.locator('#recommended-only').check();
    assert.equal(await page.locator('#store-list button').count(), 1);
    await page.locator('#feature').click();
    await page.locator('#save').click();
    await page.getByText('计划已保存', { exact: true }).waitFor();
    config = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(config.changes.store.featured, undefined);
    assert.equal(config.changes.store.moves.length, 1);

    await page.setViewportSize({ width: 390, height: 840 });
    await page.locator('#theme').click();
    assert.equal(await page.locator('html').getAttribute('data-mode'), 'light');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

    fs.writeFileSync(file, 'broken fixture', 'utf8');
    await page.reload();
    await page.getByText('只读 · 计划文件无效', { exact: true }).waitFor();
    assert.equal(await page.locator('#save').isDisabled(), true);
    assert.equal(fs.readFileSync(file, 'utf8'), 'broken fixture');
    assert.deepEqual(pageErrors, []);
    console.log('PASS: real catalog and dialogue, local HTTP UI, keyboard, save/reload/discard, recommendation removal, corrupt config, small viewport.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    project.remove();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

