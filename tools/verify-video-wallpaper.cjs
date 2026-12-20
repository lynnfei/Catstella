// Exercise the actual settings page and injected theme, without an AGY account.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const {installTheme} = require('../Antigravity-Dream-Skin/src/host/theme.cjs');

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
    for(let i=0;i<38;i++) {
      ctx.fillStyle = i % 2 ? '#ef5a27' : '#4296ed';
      ctx.fillRect(0,0,160,96);
      stream.getVideoTracks()[0].requestFrame();
      await new Promise(r=>setTimeout(r,50));
    }
    rec.stop(); await done;
    stream.getTracks().forEach(t=>t.stop());
    return Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()));
  },mime);
  return Buffer.from(result);
}
(async () => {
  const browser = await chromium.launch({channel:process.env.SKIN_BROWSER_CHANNEL || 'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1180,height:820}});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('https://hud.test/**', route=>{
      const file = path.basename(route.request().url());
      if (file==='side-quota.js') return route.fulfill({path:path.join(__dirname,'../Antigravity-Cat-Widget/src/renderer',file)});
      if (!/^(settings\.(html|css|js)|hud-base.css|usage.*\.(js|css))$/.test(file))
        return route.fulfill({contentType:'text/javascript',body:''});
      return route.fulfill({path:path.join(__dirname,'../src-tauri/settings-hud',file)});
    });
    const id='video-'+'a'.repeat(32);
    await page.addInitScript(id=>{
      const snap={settings:{}, dreamSkin:{}, wallpapers:[], characterPacks:[], ledger:{}};
      window.widgetApi={
        get:async()=>snap, save:async patch=>{window.saved=patch.dreamSkin.wallpaperId; return snap;},
        subscribe(){}, onNavigate(){}, command:async()=>{}, host:async()=>({}), online:async()=>({items:[]})
      };
      window.__TAURI__={core:{invoke:async(cmd,payload,options)=>{
        if(cmd!=='wallpaper_upload') throw Error(cmd);
        if(payload.action==='capabilities')return {compact:true};
        if(payload.action==='start'){window.expected=payload.size;window.sent=0;return id;}
        if(options.headers['x-import-id']!==id)throw Error('bad id');
        if('x-offset' in options.headers){
          if(Number(options.headers['x-offset'])!==sent||payload.byteLength>1048576)throw Error('bad chunk');
          window.sent+=payload.byteLength;
        }else{
          if(sent!==expected)throw Error('short upload');
          window.cover='data:image/jpeg;base64,'+btoa(String.fromCharCode(...new Uint8Array(payload)));
          return {id,size:sent};
        }
      }}};
    },id);
    const host=await browser.newPage();
    host.setDefaultTimeout(6000);
    host.on('pageerror',err=>errors.push(err.message));
    await host.setContent('<div id="root" style="width:900px;height:550px"></div>');
    const install = cfg=>host.evaluate(installTheme,cfg);
    const player='#agy-dream-wallpaper-v2 video';
    const playing = ()=>host.waitForFunction(s=>{
      const v=document.querySelector(s);
      return v && v.loop && v.muted && !v.paused && v.currentTime>0 && getComputedStyle(v).visibility==='visible';
    },player);
    for (const ext of ['webm','mp4']) {
      const mime='video/'+ext;
      if(!await page.evaluate(m=>MediaRecorder.isTypeSupported(m),mime)){console.log('unsupported encoder',mime);continue;}
      await page.goto('https://hud.test/settings.html#skin');
      await page.bringToFront();
      const buffer=await makeClip(host,mime);
      assert.ok(buffer.length>150,'empty synthetic clip');
      const [picker] = await Promise.all([page.waitForEvent('filechooser'),page.click('#import-movie')]);
      await picker.setFiles({name:'示例.'+ext,mimeType:mime,buffer});
      await page.waitForSelector('#movie-option');
      assert.equal(await page.isChecked('#movie-compact'),false);
      await page.click('#movie-apply');
      await page.waitForFunction(()=>window.saved&&window.cover&&!document.querySelector('#movie-dialog').open);
      assert.equal(await page.evaluate(()=>window.saved),id);
      const image=await page.evaluate(()=>window.cover);
      const videoUrl='http://127.0.0.1:3921/companion/wallpaper-video/'+'b'.repeat(32)+'/'+id;
      await host.route(videoUrl,route=>route.fulfill({contentType:mime,body:buffer}));
      const cfg={owner:'test',wallpaperId:id,videoUrl,image,themePreset:'violet',scrim:.2,fit:'cover'};
      await host.bringToFront();
      await install(cfg);
      await playing();
      await host.evaluate(()=>{window.original=document.querySelector('#agy-dream-wallpaper-v2 video');});
      await install({...cfg,opacity:.4,zoom:1.15});
      assert.equal(await host.evaluate(()=>original.isConnected&&original.parentElement.offsetWidth>900),true);
      await host.evaluate(()=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
      });
      assert.equal(await host.evaluate(()=>original.paused),true);
      await host.evaluate(()=>{delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));});
      await playing();
      // Advance only the wallpaper's 30 s decoder release, not media time.
      await host.evaluate(()=>{
        const schedule=window.setTimeout;
        window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===30000?10:ms,...args);
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        window.setTimeout=schedule;
      });
      await host.waitForFunction(()=>!original.isConnected&&!original.hasAttribute('src'));
      await host.evaluate(()=>{delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));});
      await playing();
      assert.equal(await host.locator(player).count(),1);
      await host.evaluate(()=>{window.original=document.querySelector('#agy-dream-wallpaper-v2 video');});
      await host.emulateMedia({reducedMotion:'reduce'});
      await host.waitForFunction(()=>!original.isConnected&&!original.hasAttribute('src'));
      await host.emulateMedia({reducedMotion:'no-preference'});
      await playing();
      await install({...cfg,videoUrl:null,wallpaperId:'still'});
      assert.equal(await host.locator(player).count(),0);
      assert.ok(await host.evaluate(()=>document.getElementById('agy-dream-wallpaper-v2').style.backgroundImage.includes('data:image')));
      await host.unroute(videoUrl);
      await host.route(videoUrl,route=>route.fulfill({status:404,body:''}));
      await install(cfg);
      await host.waitForFunction(s=>!document.querySelector(s),player);
      assert.equal(await host.evaluate(()=>window.__agyDreamSkinV2.status().applied),true);
      await host.evaluate(()=>window.__agyDreamSkinV2.destroy());
      await host.unroute(videoUrl);
      console.log(ext,'import, playback, visibility, reduced motion, fallback and removal passed');
    }
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
