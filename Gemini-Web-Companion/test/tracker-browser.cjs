// node test/tracker-browser.cjs [--firefox] [--skin] [--baseline <path to original tracker.js>]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

async function exercise() {
  const tracker = window.__KIMINO_TRACKER__;
  const root = document.querySelector('infinite-scroller');
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const add = (name, length) => {
    const el = document.createElement(name);
    el.textContent = 'x'.repeat(length);
    root.append(el);
    return el;
  };
  let tail;
  for (let i = 0; i < 80; i++) {
    add('user-query', 160);
    tail = add('model-response', 4096);
  }
  await new Promise(resolve => setTimeout(resolve, 350));
  const skin = document.documentElement.classList.contains('kimino-dream-active');
  let reads = 0, queries = 0, hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => hidden });
  const desc = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  Object.defineProperty(Node.prototype, 'textContent', { ...desc, get() {
    if (this.matches?.('user-query,model-response,details')) reads++;
    return desc.get.call(this);
  } });
  const query = document.querySelectorAll.bind(document);
  document.querySelectorAll = selector => {
    if (/^(user-query|model-response|details)/.test(selector)) queries++;
    return query(selector);
  };

  // Replay the same 600 ms timer ticks under virtual time, independent of frame rate.
  let now = 100000;
  Date.now = () => now;
  const timers = [];
  window.setInterval = (fn, delay) => timers.push({ fn, delay });
  tracker.refreshUsageLedger = () => {};
  tracker.initDomObserver();
  tracker.initTurnDomWatcher();
  const watch = timers.find(t => t.delay === 600).fn;
  const step = () => {
    now += 600;
    tracker.scheduleScrape(true);
    watch();
  };
  await frame();
  queries = reads = 0;
  const gaps = [];
  let last = performance.now(), work = 0;
  for (let i = 0; i < 120; i++) {
    tail.firstChild.appendData('y'.repeat(32));
    root.scrollBy(0, 25);
    await Promise.resolve();
    if (i % 5 === 4) {
      const t = performance.now();
      step();
      work += performance.now() - t;
    }
    await frame();
    const end = performance.now();
    gaps.push(end - last);
    last = end;
  }
  const result = { skin, scroll: root.scrollTop, queries, reads, workMs: +work.toFixed(2),
    frameP95: +gaps.sort((a,b) => a-b)[Math.ceil(gaps.length * .95)-1].toFixed(2),
    chars: tracker.sessionData.modelOutputChars };
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  queries = reads = 0;
  const next = add('model-response', 70);
  await Promise.resolve();
  for (let i = 0; i < 6; i++) step();
  result.hidden = { queries, reads };
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  result.restored = tracker.sessionData.turns;
  next.remove();
  const thought = document.createElement('details');
  thought.textContent = 'abc';
  tail.append(thought);
  await Promise.resolve();
  step();
  result.thinking = tracker.sessionData.thinkingChars;
  result.delta = tracker.sessionData.modelOutputChars - result.chars;
  thought.remove();
  root.firstChild.remove();
  tail.remove();
  await Promise.resolve();
  step();
  result.remaining = tracker.sessionData.turns;
  result.output = tracker.sessionData.modelOutputChars;
  return result;
}

async function run(file, baseline) {
  const prefix = '/' + randomUUID();
  const source = fs.readFileSync(file);
  const skin = process.argv.includes('--skin');
  const asset = name => fs.readFileSync(path.join(__dirname, '../content', name), 'utf8');
  const theme = skin ? `<style>${asset('skin.css')}</style>
      <script>window.KIMINO_API={storageGet:async()=>({skinEnabled:true}),onChanged(){},
        getURL:()=> 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22800%22 height=%22600%22%3E%3Crect width=%22800%22 height=%22600%22 fill=%22%23545387%22/%3E%3C/svg%3E'}</script>
      ${['wallpaper.js','fade.js','skin.js'].map(name => '<script>' + asset(name) + '</script>').join('')}` : '';
  let finish, fail;
  const done = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  const server = http.createServer((req, res) => {
    if (req.url === prefix) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><style>user-query,model-response{display:block;overflow-wrap:anywhere}</style>
        <main><infinite-scroller class="chat-history" style="display:block;height:85vh;overflow:auto"></infinite-scroller></main><script>window.KIMINO_API={storageGet:()=>new Promise(()=>{})}</script>
        <script src="${prefix}/tracker.js"></script>
        ${theme}
        <script>window.onload=()=> (${exercise})().catch(e=>({error:String(e)}))
          .then(data=>fetch('${prefix}/result',{method:'POST',body:JSON.stringify(data)}))</script>`);
    } else if (req.url === prefix + '/tracker.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(source);
    } else if (req.url === prefix + '/result' && req.method === 'POST') {
      let data = '';
      req.on('data', chunk => { if (data.length < 4096) data += chunk; });
      req.on('end', () => { res.end(); finish(data); });
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + prefix;
  let browser, firefox, timer, profile;
  try {
    if (process.argv.includes('--firefox')) {
      profile = fs.mkdtempSync(path.join(os.tmpdir(), 'catstella-tracker-'));
      firefox = spawn(process.env.FIREFOX_BIN || 'C:/Program Files/Mozilla Firefox/firefox.exe',
        ['-headless', '-no-remote', '-profile', profile, url], { windowsHide: true, stdio: 'ignore' });
      firefox.on('error', fail);
      firefox.on('exit', code => fail(Error('Firefox exited: ' + code)));
    } else {
      browser = await require('playwright').chromium.launch({ channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge' });
      await (await browser.newPage()).goto(url);
    }
    timer = setTimeout(() => fail(Error('tracker fixture timeout')), 30000);
    const r = JSON.parse(await done);
    console.log(baseline ? 'baseline' : 'current', JSON.stringify(r));
    assert.ifError(r.error);
    assert.equal(r.skin, skin);
    assert.ok(r.scroll > 0);
    assert.equal(r.chars, 80 * 4096 + 120 * 32);
    if (baseline) return;
    assert.equal(r.queries, 0);
    assert.ok(r.reads <= 24);
    assert.deepEqual(r.hidden, { queries: 0, reads: 0 });
    assert.equal(r.restored, 81);
    assert.equal(r.thinking, 3);
    assert.equal(r.delta, 3);
    assert.equal(r.remaining, 79);
    assert.equal(r.output, 79 * 4096);
  } finally {
    clearTimeout(timer);
    server.close();
    if (browser) await browser.close();
    if (firefox?.pid && firefox.exitCode == null) {
      const exited = new Promise(resolve => firefox.once('exit', resolve));
      firefox.kill();
      await exited;
    }
    if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
(async () => {
  const i = process.argv.indexOf('--baseline');
  if (i > -1) await run(process.argv[i + 1], true);
  await run(path.join(__dirname, '../content/tracker.js'), false);
})().catch(e => { console.error(e); process.exitCode = 1; });
