const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { promisify } = require('node:util');
const { execFile, spawn } = require('node:child_process');
const { chromium } = require('playwright');

const runFile = promisify(execFile);
const base = path.resolve(__dirname, '..');
const exe = path.resolve(process.argv.find(arg => arg.startsWith('--exe='))?.slice(6)
  || path.join(base, 'target/release/catstella-tauri.exe'));
const hostFixture = path.join(__dirname, 'host-visibility-fixture.ps1');
const baseline = process.argv.includes('--baseline');
const complaint = [];
let temp;

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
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
async function until(label, predicate, timeout = 9000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await pause(100);
  }
  throw new Error('Timed out: ' + label);
}
const exited = process => process.exitCode !== null || process.signalCode !== null;
async function startHost() {
  const dir = fs.mkdtempSync(path.join(temp, 'host-'));
  const proc = spawn('powershell.exe', ['-NoProfile', '-File', hostFixture, '-ControlDir', dir],
    { windowsHide: true, stdio: 'inherit' });
  const commandFile = path.join(dir, 'command.txt');
  const classFile = path.join(dir, 'class.txt');
  try {
    await until('fixture window', () => fs.existsSync(classFile));
  } catch (error) {
    if (!exited(proc)) proc.kill();
    throw error;
  }
  return {
    className: fs.readFileSync(classFile, 'utf8'),
    async command(action) {
      fs.writeFileSync(commandFile, action);
      await until('fixture ' + action, () => !fs.existsSync(commandFile));
      if (action === 'close') await until('fixture process exited', () => exited(proc));
    },
    stop() { if (!exited(proc)) proc.kill(); }
  };
}
async function inspectWindow(pid) {
  const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-File', hostFixture, '-ProbePid', String(pid)],
    { windowsHide: true, timeout: 6000 });
  return JSON.parse(stdout);
}
async function openApp(data, className) {
  const [bridge, debug] = await Promise.all([freePort(), freePort()]);
  const url = 'http://127.0.0.1:' + debug;
  const proc = spawn(exe, [
    '--isolated', '--no-host', '--no-hotkeys', '--no-transcripts', '--exit-after-ms=100000',
    '--bridge-port=' + bridge, '--data-dir=' + data
  ], {
    cwd: base, windowsHide: true, stdio: 'ignore',
    env: { ...process.env,
      MEMOSYNE_URL: '',
      CATSTELLA_HOST_CLASS: className,
      CATSTELLA_HOST_PROCESS: 'powershell',
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + debug + ' --remote-debugging-address=127.0.0.1'
    }
  });
  let browser;
  try {
    await until('isolated WebView2 port', async () => {
      try { return (await fetch(url + '/json/version', { signal: AbortSignal.timeout(500) })).ok; }
      catch { return false; }
    });
    browser = await chromium.connectOverCDP(url);
    const context = browser.contexts()[0];
    let pet;
    await until('pet browser entry', () => (pet = context.pages().find(page => page.url().endsWith('/index.html'))));
    await pet.locator('#mascot[data-art-ready=true]').waitFor();
    return {
      proc, browser, context, pet, bridge,
      snapshot: () => pet.evaluate(() => widgetApi.get()),
      save: patch => pet.evaluate(patch => widgetApi.save(patch), patch),
      async close() {
        if (!exited(proc)) {
          await pet.evaluate(() => { void widgetApi.command('quit'); }).catch(() => {});
          await until('explicit quit', () => exited(proc));
          assert.equal(proc.exitCode, 0);
        }
        await browser.close().catch(() => {});
      },
      stop() { if (!exited(proc)) proc.kill(); }
    };
  } catch (error) {
    if (browser) await browser.close().catch(() => {});
    if (!exited(proc)) proc.kill();
    throw error;
  }
}
async function visible(app, value, label) {
  await until(label, async () => (await app.snapshot()).visibility.visible === value);
  assert.equal(exited(app.proc), false, label);
}
async function measure(app, title, visible, topmost) {
  const actual = await inspectWindow(app.proc.pid);
  assert.equal(actual.found, true, title);
  assert.equal(actual.visible, visible, title);
  if (topmost !== undefined && actual.topmost !== topmost) {
    if (!baseline) assert.equal(actual.topmost, topmost, title);
    complaint.push(title + ': native topmost=' + actual.topmost);
  }
}
async function quotaSync(app, quota) {
  const res = await fetch('http://127.0.0.1:' + app.bridge + '/companion/sync', {
    method: 'POST',
    headers: { Origin: 'chrome-extension://quota-fixture', 'X-Catstella-Client': 'gemini-web-companion',
      'Content-Type': 'application/json' },
    body: JSON.stringify({ webQuota: quota, webActive: false, webVisible: true })
  });
  assert.equal(res.status, 200);
}
async function gaugeState(page, selector) {
  return page.locator(selector).evaluate(mount => {
    const gauge = mount.querySelector('.gauge-root');
    const halo = gauge.querySelector('.gauge-critical-halo');
    return {
      variant: gauge.dataset.variant,
      level: gauge.dataset.level,
      mode: gauge.dataset.quotaMode,
      primary: getComputedStyle(gauge.querySelector('.g5-s0')).stopColor,
      weekly: getComputedStyle(gauge.querySelector('.g1-s0')).stopColor,
      halo: getComputedStyle(halo).stroke,
      haloOpacity: Number(getComputedStyle(halo).opacity),
      glyph: gauge.querySelector('.gauge-status-glyph').textContent
    };
  });
}
async function verifyQuota(app) {
  await app.pet.evaluate(() => { void widgetApi.command('settings'); });
  let hud;
  await until('settings preview entry', () => (hud = app.context.pages().find(page => page.url().endsWith('/settings.html'))));
  await hud.locator('button[data-p="quota"]').evaluate(button => button.click());
  await hud.locator('#sqPreview .gauge-root').waitFor();
  const mounts = [[app.pet, '#side-widget-visual'], [hud, '#hudSq'], [hud, '#sqPreview']];
  const expected = [
    { remaining: [75, 90], level: 'normal' },
    { remaining: [31, 85], level: 'normal' },
    { remaining: [30, 85], level: 'low', primary: 'rgb(228, 145, 50)', halo: 'rgb(249, 200, 98)' },
    { remaining: [16, 85], level: 'low' },
    { remaining: [15, 85], level: 'critical', primary: 'rgb(219, 69, 112)', halo: 'rgb(255, 148, 171)' },
    { remaining: [0, 85], level: 'critical', glyph: '0' },
    { remaining: [null, 15], level: 'critical', weekly: 'rgb(219, 69, 112)', glyph: '!' },
    { remaining: [null, null], level: 'unknown', glyph: '—' },
    { remaining: [84, 91], level: 'normal' }
  ];
  await app.save({ manualQuota: false, sideQuotaSource: 'web', sideQuotaMode: 'remaining',
    sideQuotaPalette: 'custom', sideQuotaColor: '#107477', reducedMotion: true });
  let healthyStyle;
  for (const row of expected) {
    const [five, week] = row.remaining;
    await quotaSync(app, { fiveHourRemainingPct: five, weeklyRemainingPct: week });
    await until('paired gauge at ' + row.remaining, async () => {
      const settings = await app.snapshot();
      const quota = settings.webCompanion.quota;
      if (quota?.fiveHourRemainingPct !== five || quota?.weeklyRemainingPct !== week) return false;
      const states = await Promise.all(mounts.map(([page, selector]) => gaugeState(page, selector)));
      return states.every(state => state.level === row.level);
    });
    const states = await Promise.all(mounts.map(([page, selector]) => gaugeState(page, selector)));
    for (const state of states) {
      if (!healthyStyle) {
        assert.equal(state.primary, 'rgb(18, 101, 108)', 'healthy fill uses the configured custom palette');
        healthyStyle = state.primary;
      }
      if (row.level === 'normal') assert.equal(state.primary, healthyStyle, 'custom color restored');
      if (row.primary && row.level !== 'normal') assert.equal(state.primary, row.primary);
      if (row.weekly && row.level !== 'normal') assert.equal(state.weekly, row.weekly);
      if (row.halo && (state.haloOpacity <= 0 || state.halo !== row.halo)) {
        if (!baseline) assert.fail('alert outline missing at ' + row.remaining + ': ' + JSON.stringify(state));
        complaint.push('reduced-motion outline missing at ' + row.remaining);
      }
      if (row.glyph && state.glyph !== row.glyph) {
        if (!baseline) assert.equal(state.glyph, row.glyph);
        complaint.push('weekly critical shown as ' + state.glyph);
      }
    }
  }
  await app.save({ sideQuotaMode: 'used' });
  await quotaSync(app, { fiveHourUsedPct: 100, weeklyUsedPct: 0 });
  await until('used mode keeps remaining-based severity', async () => {
    const states = await Promise.all(mounts.map(([page, selector]) => gaugeState(page, selector)));
    return states.every(state => state.level === 'critical' && state.mode === 'used');
  });
  await until('Web heartbeat expires', async () => !(await app.snapshot()).webCompanion.online, 19_000);
  if (baseline) {
    await pause(4000);
  } else {
    await until('both gauges show unknown after disconnect', async () => {
      const states = await Promise.all(mounts.map(([page, selector]) => gaugeState(page, selector)));
      return states.every(state => state.level === 'unknown');
    }, 6000);
  }
  for (const [page, selector] of mounts) {
    const state = await gaugeState(page, selector);
    if (state.level !== 'unknown') {
      if (!baseline) assert.equal(state.level, 'unknown', 'expired % must not color either window');
      complaint.push('expired quota still ' + state.level);
    }
  }
  await quotaSync(app, { fiveHourUsedPct: 12, weeklyUsedPct: 9 });
  await until('fresh quota restores both windows', async () => {
    const states = await Promise.all(mounts.map(([page, selector]) => gaugeState(page, selector)));
    return states.every(state => state.level === 'normal' && state.primary === healthyStyle);
  });
  for (const [variant, style] of [['ring', 'neon'], ['bar', 'minimal']]) {
    await app.save({ sideQuotaVariant: variant, sideQuotaStyle: style });
    await quotaSync(app, { fiveHourUsedPct: 100, weeklyUsedPct: 0 });
    await until(variant + ' alert in both windows', async () => {
      const states = await Promise.all(mounts.map(([page, selector]) => gaugeState(page, selector)));
      return states.every(state => state.variant === variant && state.level === 'critical');
    });
    if (!baseline) {
      const states = await Promise.all(mounts.map(([page, selector]) => gaugeState(page, selector)));
      assert.ok(states.every(state => state.haloOpacity > 0 && state.halo === 'rgb(255, 148, 171)'));
    }
  }
  await hud.locator('#win-close').evaluate(button => button.click());
  await until('settings destroyed', () => hud.isClosed());
}
(async () => {
  assert.ok(fs.existsSync(exe), 'Missing native executable');
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'catstella-quota-native-'));
  const data = path.join(temp, 'app');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
    autoUpdateCheck: false, seenReleaseNotes: ['0.7.3'], alwaysOnTop: true, hostWindowOnly: false,
    standaloneDesktopMode: false, petDisplayMode: 'both', sideQuotaEnabled: true, bubbleOn: true
  }));
  let host;
  let app;
  try {
    host = await startHost();
    const className = host.className;
    app = await openApp(data, className);
    await host.command('restore');
    await until('host foreground', async () => (await app.snapshot()).visibility.foregroundKind === 'host');
    await host.command('minimize');
    await until('foreground changed', async () => (await app.snapshot()).visibility.foregroundKind !== 'host');
    await host.command('restore');
    await until('host foreground restored', async () => (await app.snapshot()).visibility.foregroundKind === 'host');
    await host.command('close');
    await visible(app, true, 'ordinary mode survives host exit');
    await measure(app, 'ordinary desktop window', true, true);
    console.log('Ordinary desktop survives host foreground changes and exit.');

    host = await startHost();
    await host.command('restore');
    await app.save({ hostWindowOnly: true, standaloneDesktopMode: false });
    await visible(app, true, 'attached host-only pet');
    await host.command('minimize');
    await visible(app, false, 'strict host-only hides when minimized');
    await host.command('restore');
    await visible(app, true, 'strict host-only restores on visible host');
    await host.command('close');
    await visible(app, false, 'strict host-only hides on host exit');
    await measure(app, 'hidden pet process is still running', false);
    console.log('Strict host-only hides and restores as configured.');

    host = await startHost();
    assert.equal(host.className, className);
    await host.command('restore');
    await visible(app, true, 'strict host-only restores on host restart');
    await measure(app, 'host-attached normal Z order', true, false);
    await app.save({ standaloneDesktopMode: true });
    await host.command('close');
    await pause(1200);
    await visible(app, true, 'fallback remains visible on host exit');
    await measure(app, 'desktop fallback restores always-on-top', true, true);
    if (!baseline) {
      await app.save({ alwaysOnTop: false });
      await measure(app, 'fallback honors topmost off', true, false);
      await app.save({ alwaysOnTop: true });
    }
    console.log('Desktop fallback after host exit:', complaint);

    await app.close();
    app = await openApp(data, className);
    await visible(app, true, 'persisted fallback after app restart');
    await measure(app, 'desktop fallback starts always-on-top without host', true, true);
    await app.save({ hostWindowOnly: false });
    await verifyQuota(app);
    await app.close();
    console.log(JSON.stringify({ baseline, reproduced: [...new Set(complaint)], ordinaryDesktopStayedVisible: true,
      strictModeHidAndRestored: true, nativeQuit: true, sharedQuotaWindows: true }));
  } finally {
    host?.stop();
    if (app) await app.close().catch(() => app.stop());
    if (temp && fs.existsSync(temp)) {
      const target = fs.realpathSync(temp);
      if (path.dirname(target) !== fs.realpathSync(os.tmpdir()) || !path.basename(target).startsWith('catstella-quota-native-')) {
        throw new Error('Unexpected fixture directory');
      }
      try {
        await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 350 });
      } catch (error) {
        console.error('Temporary WebView2 profile could not be removed:', target, error.code);
      }
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

