// Real unpacked extension, isolated profile and synthetic local video. No Gemini account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const {chromium} = require('playwright');
const root = path.join(__dirname, '..');
const source = process.env.CATSTELLA_TEST_ROOT || root;
const scratch = fs.mkdtempSync(path.join(root, 'dist', 'check-movie-'));
const ext = path.join(scratch,'extension');
fs.mkdirSync(ext);
for (const name of ['content','popup','assets','online','background.js'])
  fs.cpSync(path.join(source,name),path.join(ext,name),{recursive:true});
const manifest = JSON.parse(fs.readFileSync(path.join(source,'manifest.json'),'utf8'));
delete manifest.browser_specific_settings;
manifest.host_permissions = ['*://gemini.google.com/*'];
fs.writeFileSync(path.join(ext,'manifest.json'),JSON.stringify(manifest));
const bg = path.join(ext,'background.js');
fs.writeFileSync(bg, fs.readFileSync(bg,'utf8')
  .replace('let preferredPort = 3921;', 'let preferredPort = 1;')
  .replace('const BRIDGE_PORTS = [3921, 3922, 3923];', 'const BRIDGE_PORTS = [1];')
  .replace('let nextAutoCheck = 0;', 'let nextAutoCheck = Infinity;'));

async function makeClip(page, mime) {
  const result = await page.evaluate(async mime => {
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 96;
    const ctx = canvas.getContext('2d'), stream = canvas.captureStream(24);
    const rec = new MediaRecorder(stream, {mimeType:mime});
    const parts = [];
    rec.ondataavailable = e => parts.push(e.data);
    const done = new Promise(resolve => rec.onstop = resolve);
    ctx.fillStyle='#462388';ctx.fillRect(0,0,160,96);
    rec.start();
    const track = stream.getVideoTracks()[0];
    for(let i=0;i<36;i++) {
      ctx.fillStyle = i % 2 ? '#ef5a27' : '#4296ed';
      ctx.fillRect(0,0,160,96);
      track?.requestFrame?.();
      await new Promise(r=>setTimeout(r,50));
    }
    rec.stop(); await done;
    stream.getTracks().forEach(t=>t.stop());
    return Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()));
  },mime);
  return Buffer.from(result);
}
(async()=>{
  const context = await chromium.launchPersistentContext(path.join(scratch,'profile'),{
    channel:process.env.SKIN_BROWSER_CHANNEL || 'msedge-beta', headless:true,viewport:{width:1280,height:900},
    args:['--disable-extensions-except='+ext,'--load-extension='+ext]
  });
  try {
    context.setDefaultTimeout(20000);
    const errors = [];
    context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
    const worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const set = value => worker.evaluate(v=>chrome.storage.local.set(v),value);
    await context.route('https://gemini.google.com/**',r=>r.fulfill({
      contentType:'text/html',body:'<!doctype html><html><body><main><chat-window><model-response>Test</model-response></chat-window></main></body></html>',
      headers:{'Content-Security-Policy':"frame-src 'none'; connect-src 'self'; media-src 'self'; style-src 'self' 'unsafe-inline'"}
    }));
    const page = await context.newPage();
    await page.goto('https://gemini.google.com/app');
    await page.locator('.btn-open-settings').waitFor();
    await set({syncWallpaper:false,skinStyle:'glass',bubbleVisible:true,autoUpdateCheck:false});
    await page.locator('.btn-open-settings').click();
    await page.locator('#kg-tab-wallpaper').click();
    await page.locator('#kg-shared-glass').evaluate(el=>el.click());
    await page.waitForSelector('html[data-kg-glass-mode="shared"]',{state:'attached'});
    const opened=context.waitForEvent('page');
    await page.locator('.kg-local-video').click();
    const importer=await opened;
    await importer.waitForLoadState();
    const input=importer.locator('input[type=file]');
    await input.setInputFiles({name:'bad.webm',mimeType:'video/webm',buffer:Buffer.from('bad')});
    await importer.waitForFunction(()=>document.querySelector('#status').textContent.includes('无法解码'));
    assert.equal(await importer.locator('#save').isDisabled(),true);
    const formats=['webm'];
    if (await importer.evaluate(()=>MediaRecorder.isTypeSupported('video/mp4'))) formats.push('mp4');
    const getFrame=async()=>{
      await page.waitForSelector('.kg-video-frame');
      const frame=await (await page.locator('.kg-video-frame').elementHandle()).contentFrame();
      await frame.waitForFunction(()=>document.querySelector('video')?.currentTime>0 && document.body.classList.contains('ready'));
      return frame;
    };
    for(const format of formats) {
      const mime='video/'+format;
      await importer.bringToFront();
      const buffer=await makeClip(importer,mime);
      assert.ok(buffer.length>150, 'synthetic recording was empty');
      await input.setInputFiles({name:'fixture.'+format,mimeType:mime,buffer});
      await importer.locator('#save').click();
      await importer.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已保存'));
      const id=await worker.evaluate(async()=> (await chrome.storage.local.get('wallpaperId')).wallpaperId);
      assert.match(id,/^custom:video-/);
      await page.bringToFront();
      const frame=await getFrame();
      assert.equal(await page.locator('.kg-video-frame').count(),1);
      assert.equal(await frame.evaluate(()=>{const v=document.querySelector('video');return v.muted && v.loop && v.src.startsWith('blob:')}),true);
      // Confirm the movie is actually painted over its static cover.
      if (format==='webm') {
        const colors=[];
        for (let i=0;i<12;i++) {
          const pixel=await sharp(await page.screenshot({clip:{x:32,y:400,width:16,height:16}})).resize(1,1).raw().toBuffer();
          colors.push(pixel[0]-pixel[2]);
          if (Math.max(...colors)-Math.min(...colors)>50) break;
        }
        assert.ok(Math.max(...colors)-Math.min(...colors)>50,'still cover instead of moving pixels: '+colors);
      }
      await set({webWallpaperFit:'contain'});
      await frame.waitForFunction(()=>document.querySelector('video').style.objectFit==='contain');
      await frame.evaluate(()=>{
        Object.defineProperty(document,'hidden',{value:true,configurable:true});
        document.dispatchEvent(new Event('visibilitychange'));
      });
      assert.equal(await frame.evaluate(()=>document.querySelector('video').paused),true);
      await frame.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
      await frame.waitForFunction(()=>!document.querySelector('video').paused);
      if (format === 'webm' && process.argv.includes('--idle')) {
        await frame.evaluate(()=>{
          Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await frame.waitForFunction(()=>!document.querySelector('video').hasAttribute('src'),null,{timeout:38000});
        await frame.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
        await getFrame();
        console.log('PASS: long hide releases source, visible again resumes playback');
      }
      await page.emulateMedia({reducedMotion:'reduce'});
      await frame.waitForFunction(()=>!document.querySelector('video').hasAttribute('src'));
      await page.emulateMedia({reducedMotion:'no-preference'});
      await getFrame();
      await set({skinStyle:'native'});
      await page.waitForSelector('.kg-video-frame',{state:'detached'});
      await set({skinStyle:'glass'});
      await getFrame();
      await set({syncWallpaper:true,agySyncedWallpaper:{id:'desktop',dataUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='}});
      await page.waitForSelector('.kg-video-frame',{state:'detached'});
      await set({syncWallpaper:false,agySyncedWallpaper:null});
      await getFrame();
      await page.reload();
      await getFrame();
      await page.locator('.btn-open-settings').click();
      await page.locator('#kg-tab-wallpaper').click();
      await page.locator('.kg-thumb-del[aria-label*="fixture."]').click();
      await page.waitForSelector('.kg-video-frame',{state:'detached'});
      await importer.waitForFunction(async id=>!(await CatstellaVideoDB('get',id)),id);
      console.log('PASS:',format,'import, playback, visibility, reduced motion, reload, deletion');
    }
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
    try { fs.rmSync(scratch, {recursive:true, force:true}); } catch {}
  }
})().catch(e=>{ console.error(e); process.exitCode=1; });
