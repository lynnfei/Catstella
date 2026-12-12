// WebView2 integration on the actual Windows binary with a disposable ledger.
// No host discovery, global hotkeys, existing browser profiles or production IPC.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const base = path.resolve(__dirname, '..');
const exe = path.join(base, 'target/release/catstella-tauri.exe');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(label, check, timeout = 16000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await pause(100);
  }
  throw new Error('Timed out waiting for ' + label);
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function main() {
  assert.equal(process.platform,'win32');
  assert.ok(fs.existsSync(exe),'Build the Tauri release binary first');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'catstella-usage-test-'));
  const settings = path.join(temp,'settings.json');
  const transcripts = path.join(temp,'transcripts');
  const file = path.join(transcripts,'brain','synthetic-session','.system_generated','logs','transcript_full.jsonl');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const notes = require('../../Antigravity-Cat-Widget/assets/release-notes.json');
  const previous = process.argv.find(arg => arg.startsWith('--old-pink='))?.slice('--old-pink='.length);
  fs.writeFileSync(settings,JSON.stringify({
    sideQuotaEnabled:true, sideQuotaSource:'agy', bubbleOn:false, autoUpdateCheck:false,
    characterPack:previous ? 'lin-cat' : 'gemini-star-v1',
    sound:false, seenReleaseNotes:[notes.version], hostWindowOnly:false
  }));
  if (previous) {
    fs.copyFileSync(previous,path.join(temp,'catstella-legacy-pink.dat'));
    execFileSync(exe,['--preserve-legacy-pink','--isolated','--data-dir='+temp],
      {cwd:temp,windowsHide:true,timeout:10000,env:{...process.env,USERPROFILE:temp,HOME:temp}});
  }
  const now = Date.now();
  const start = Math.max(new Date(now).setHours(0,0,0,0), now - 24 * 60000);
  const line = i => JSON.stringify({
    step_index:i,source:'MODEL',type:'PLANNER_RESPONSE',status:'DONE',
    created_at:new Date(i === 24 ? Date.now() : start + (now - start) * i / 24).toISOString(),
    input_tokens:100,cache_read_tokens:20,output_tokens:30
  }) + '\n';
  fs.writeFileSync(file,Array.from({length:24},(_,i)=>line(i)).join(''));
  const [bridge, port] = await Promise.all([freePort(),freePort()]);
  const url = 'http://127.0.0.1:' + port;
  const app = spawn(exe,[
    '--isolated','--no-host','--no-hotkeys','--demo-quota','--settings','--exit-after-ms=65000',
    '--bridge-port=' + bridge,'--data-dir=' + temp,'--transcripts-dir=' + transcripts,'--transcript-poll-ms=250'
  ],{
    cwd:base, windowsHide:true, stdio:'inherit',
    env:{...process.env,MEMOSYNE_URL:'',WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + port}
  });
  const exited = () => app.exitCode !== null || app.signalCode !== null;
  const faults = [];
  let browser, pet;
  try {
    await until('isolated WebView2', async () => {
      if (exited()) throw new Error('Isolated instance exited with code ' + app.exitCode);
      try { return (await fetch(url + '/json/version',{signal:AbortSignal.timeout(500)})).ok; }
      catch { return false; }
    });
    browser = await chromium.connectOverCDP(url);
    const ctx = browser.contexts()[0];
    ctx.setDefaultTimeout(9000);
    const windows = name => ctx.pages().filter(p => p.url().split('#')[0].endsWith('/' + name + '.html'));
    const wait = name => until(name + ' webview', () => windows(name)[0]);
    const click = (page, selector) => page.locator(selector).evaluate(el => el.click());
    const capture = async (page, name) => {
      if (process.env.CATSTELLA_TEST_SCREENSHOTS) {
        await page.screenshot({path:path.join(process.env.CATSTELLA_TEST_SCREENSHOTS, 'native-' + name + '.png')});
      }
    };
    const track = p => p.on('pageerror', e => faults.push(e.message));
    ctx.on('page',track);
    ctx.pages().forEach(track);
    pet = await wait('index');
    const hud = await wait('settings');
    await pet.locator('#mascot[data-art-ready=true]').waitFor();
    await click(hud,'#side-nav [data-p=quota]');
    await hud.locator('[data-popup=compact][aria-pressed=true]').waitFor();
    if (previous) {
      await hud.locator('#hud-char-switcher [data-c=genai-pink][aria-pressed=true]').waitFor();
      assert.match(await hud.locator('[data-c=genai-pink] small').innerText(), /本地/);
      assert.ok(await hud.locator('#hud-char-switcher').evaluate(el => {
        const list = el.querySelector('.char-list');
        return el.scrollWidth <= el.clientWidth && list.scrollWidth <= list.clientWidth;
      }), 'both presets and the local import button fit together');
      await hud.waitForFunction(() => {
        const img = document.querySelector('#hud-pet-img');
        return img.naturalWidth > 0 && new URL(img.src).searchParams.get('pack') === 'genai-pink';
      });
      assert.equal(await pet.locator('#mascot').getAttribute('data-character-pack'),'genai-pink');
      await capture(hud,'local-pink');
      await click(hud,'#hud-char-switcher [data-c=gemini-star-v1]');
      await pet.locator('#mascot[data-character-pack=gemini-star-v1]').waitFor();
      await click(hud,'#hud-char-switcher [data-c=genai-pink]');
      await pet.locator('#mascot[data-character-pack=genai-pink][data-art-ready=true]').waitFor();
      console.log('PASS: old lin-cat selection, decoded local genai-pink HUD preview and both pet switch directions.');
    } else {
      assert.deepEqual(await hud.locator('#hud-char-switcher [data-c]').evaluateAll(rows => rows.map(row => row.dataset.c)),['gemini-star-v1']);
    }
    assert.equal(windows('usage').length,0,'no resident monitor before first click');
    assert.equal(await pet.evaluate(async () => {
      try { await window.__TAURI__.core.invoke('usage_panel',{action:'sessions'}); return true; }
      catch { return false; }
    }),false,'monitor data command is scoped to the monitor');
    await click(hud,'[data-popup=detail]');
    await until('preference saved locally',() => JSON.parse(fs.readFileSync(settings,'utf8')).usagePopup === 'detail');
    await capture(hud,previous ? 'pink-settings' : 'settings');
    await click(hud,'#openUsage');
    const popup = await wait('usage');
    await popup.waitForFunction(() => document.querySelectorAll('#chart button').length === 24);
    assert.equal(await popup.locator('#total').textContent(),'3.6k');
    assert.match(await popup.locator('#modelName').textContent(),/Gemini 4 Neon/);
    assert.doesNotMatch(await popup.locator('#sessions').textContent(),/synthetic-session/);
    await capture(popup,previous ? 'pink-session' : 'session');
    await click(hud,'#openUsage');
    await click(pet,'#side-widget-trigger');
    await pause(350);
    assert.equal(windows('usage').length,1);
    assert.equal(windows('usage')[0],popup);
    fs.appendFileSync(file,line(24));
    await popup.waitForFunction(() => document.querySelector('#stepTotal').textContent === '共 25 步');
    assert.equal(await popup.locator('#total').textContent(),'3.75k');
    assert.equal(await popup.locator('#chart button').count(),24);
    assert.match(await popup.locator('#stepName').textContent(),/^步骤 #24 /);
    await click(popup,'[data-tab=quota]');
    assert.equal(await popup.locator('#five b').textContent(),'84%');
    assert.equal(await popup.locator('#week b').textContent(),'91%');
    assert.equal(await popup.locator('#todaySteps').textContent(),'25 步');
    await click(popup,'#pin');
    await popup.locator('#pin[aria-pressed=false]').waitFor();
    await click(popup,'[data-action=left]');
    await click(popup,'[data-action=right]');
    await click(hud,'#mode');
    await popup.waitForFunction(mode => document.documentElement.dataset.mode === mode,
      await hud.locator('html').getAttribute('data-mode'));
    await capture(popup,previous ? 'pink-quota' : 'quota');
    await popup.keyboard.press('Escape');
    await until('Escape destroys the monitor',() => popup.isClosed());
    await click(pet,'#side-widget-trigger');
    const reopened = await wait('usage');
    await reopened.locator('#chart button').last().waitFor();
    await click(hud,'[data-popup=compact]');
    await until('compact destroys the monitor',() => reopened.isClosed());
    await until('compact saved',() => JSON.parse(fs.readFileSync(settings,'utf8')).usagePopup === 'compact');
    await click(pet,'#side-widget-trigger');
    await pet.locator('#bubble[data-open=true]').waitFor();
    assert.equal(windows('usage').length,0);
    assert.deepEqual(faults,[]);
  } finally {
    if (pet && !exited()) await pet.evaluate(() => { void widgetApi.command('quit'); }).catch(() => {});
    if (browser) await browser.close().catch(() => {});
    // The binary also has its own bounded exit timer if WebView2 failed before initialization.
    await until('isolated instance exits',exited,70000);
    assert.equal(app.exitCode,0);
    // The WebView2 profile can still be flushing its caches after the app exits.
    await pause(1200);
    await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:300});
  }
  console.log('PASS: isolated Tauri settings → usage, live ledger 24 → 25, singleton, no session IDs, quota, pin, mode, Esc, pet reopen and compact fallback.');
}
main().catch(error => {console.error(error); process.exitCode=1;});
