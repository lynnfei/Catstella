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
    const sources = await pet.evaluate(() => ['browser','other','host','desktop','unknown','browser']
      .map((effectiveForeground, i) => window.CatstellaSideQuota.resolveSideQuotaMetrics({
        settings: { sideQuotaSource:'auto', bubblePage:'webQuota' },
        visibility: { effectiveForeground },
        quotaWindows: { gemini:{ fiveHour:91 }, stale:i === 2 },
        webCompanion: { online:true, active:true, quota:{ fiveHourRemainingPct:76 } }
      }).source));
    assert.deepEqual(sources,['web','agy','agy','agy','agy','web']);
    console.log('PASS: embedded gauge ignores background Web during AGY gaps and focus changes.');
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
    assert.equal(windows('usage').length,0,'no resident usage window');
    const trigger = pet.locator('#side-widget-trigger');
    const tip = pet.locator('#side-widget-tooltip');
    const hover = async () => {
      // WebView2's emulated mouse cannot move the Windows cursor. Dispatch the
      // same boundary events without stealing the user's real desktop pointer.
      await trigger.dispatchEvent('pointerenter',{pointerType:'mouse'});
      await pet.locator('#side-widget-tooltip[data-open=true]').waitFor();
      await tip.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    };
    const leave = async () => {
      await trigger.dispatchEvent('pointerleave',{pointerType:'mouse'});
      await tip.dispatchEvent('pointerleave',{pointerType:'mouse'});
      await pet.locator('#side-widget-tooltip[hidden]').waitFor({state:'attached'});
      assert.equal(await pet.locator('.usage-detail').count(),0);
    };
    const readSessions = page => page.evaluate(async () => {
      try { await window.__TAURI__.core.invoke('widget_usage_sessions'); return true; }
      catch { return false; }
    });
    const checkCard = async (page, label) => {
      const info = await page.locator('#side-widget-tooltip').evaluate(el => {
        const r = el.getBoundingClientRect();
        const trigger = document.getElementById('side-widget-trigger')?.getBoundingClientRect();
        return { x:r.x,y:r.y, width:r.width,height:r.height,viewport:[innerWidth,innerHeight],
          clipped:el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 ||
            r.top<0 || r.left<0 || r.right>innerWidth+1 || r.bottom>innerHeight+1,
          covers:!!trigger && r.bottom>trigger.top && r.top<trigger.bottom && r.left<trigger.right && r.right>trigger.left };
      });
      assert.ok(!info.clipped && !info.covers,label + ' geometry: ' + JSON.stringify(info));
      console.log('PASS: ' + label + ' fits ' + JSON.stringify(info));
    };
    const shot = name => previous ? 'pink-' + name : name;
    assert.equal(await readSessions(pet),false,'compact mode rejects session requests');
    assert.equal(await readSessions(hud),false);
    await hud.locator('#hudPetView:not([inert])').waitFor();
    await click(hud,'[data-popup=compact]');
    await hud.locator('#popupPreview #sq-tip-pct-5h').waitFor();
    assert.equal(await hud.locator('#sq-tip-pct-5h').textContent(),'84%');
    await capture(hud,shot('settings-compact'));
    await hover();
    assert.equal(await pet.locator('.usage-detail').count(),0);
    await capture(pet,shot('compact'));
    await leave();
    await click(hud,'[data-popup=detail]');
    await until('preference saved locally',() => JSON.parse(fs.readFileSync(settings,'utf8')).usagePopup === 'detail');
    await hud.locator('#popupPreview .usage-chart button').last().waitFor();
    assert.equal(await pet.locator('.usage-record').count(),0,'preview does not open the desktop card');
    await checkCard(hud,'inline preview');
    await capture(hud,shot('settings'));
    await hover();
    await pet.locator('.usage-chart button').last().waitFor();
    for (const page of [pet,hud]) {
      assert.equal(await page.locator('.usage-total b').textContent(),'3.6k');
      assert.equal(await page.locator('.usage-chart button').count(),24);
      assert.match(await page.locator('#sq-tip-model-text').textContent(),/Gemini 4 Neon/);
      assert.equal(await page.locator('#sq-tip-pct-5h').textContent(),'84%');
      assert.equal(await page.locator('#sq-tip-pct-1w').textContent(),'91%');
      assert.doesNotMatch(await page.locator('#side-widget-tooltip').innerHTML(),/synthetic-session|Applies to/);
    }
    await checkCard(pet,'hover');
    await capture(pet,shot('hover'));
    fs.appendFileSync(file,line(24));
    for (const page of [pet,hud]) {
      await page.waitForFunction(() => document.querySelector('.usage-count')?.textContent === '25 步');
      assert.equal(await page.locator('.usage-total b').textContent(),'3.75k');
      assert.equal(await page.locator('.usage-chart button').count(),24);
      assert.match(await page.locator('.usage-step strong').textContent(),/^步骤 #24 /);
      assert.equal(await page.locator('.usage-today span').textContent(),'25 步');
    }
    await trigger.dispatchEvent('pointerleave',{pointerType:'mouse'});
    await tip.dispatchEvent('pointerenter',{pointerType:'mouse'});
    await pet.locator('.usage-chart button').first().dispatchEvent('mouseenter');
    await pause(240);
    assert.match(await pet.locator('.usage-step strong').textContent(),/^步骤 #1 /);
    await click(hud,'#mode');
    await pet.waitForFunction(mode => document.querySelector('#side-widget-tooltip').dataset.mode === mode,
      await hud.locator('html').getAttribute('data-mode'));
    await capture(pet,shot('hover-dark'));
    await pet.keyboard.press('Escape');
    await pet.locator('#side-widget-tooltip[data-open=false]').waitFor({state:'attached'});
    await leave();
    await hover();
    await pet.locator('.usage-record').waitFor();
    await trigger.click();
    await pet.locator('#bubble[data-open=true]').waitFor();
    await pause(240);
    assert.equal(await tip.isVisible(),false);
    assert.equal(await pet.locator('.usage-detail').count(),0);
    assert.equal(await pet.locator('#percent').textContent(),'84%');
    assert.equal(await pet.locator('#percent-week').textContent(),'91%');
    assert.equal(windows('usage').length,0);
    await capture(pet,shot('click'));
    await pet.mouse.move(0,0);
    await click(pet,'#close');
    await hover();
    await pet.locator('.usage-record').waitFor();
    await click(hud,'[data-popup=compact]');
    await until('compact saved',() => JSON.parse(fs.readFileSync(settings,'utf8')).usagePopup === 'compact');
    for (const page of [pet,hud]) {
      await page.locator('.usage-detail').waitFor({state:'detached'});
      assert.equal(await readSessions(page),false);
    }
    await leave();
    await trigger.click();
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
  console.log('PASS: isolated Tauri inline preview and hover, live ledger 24 → 25, no session IDs, dual quotas, theme, step hover, Esc, both modes click the compact bubble.');
}
main().catch(error => {console.error(error); process.exitCode=1;});
