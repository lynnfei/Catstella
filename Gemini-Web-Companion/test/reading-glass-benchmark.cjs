// Same document and scrolling workload, alternating order to reduce warm-up bias.
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({channel:process.env.SKIN_BROWSER_CHANNEL || 'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1365,height:900}});
    await page.setContent('<!doctype html><html class="kimino-dream-active"><style>body{margin:0}#kimino-dream-wallpaper{inset:0;background-image:repeating-linear-gradient(75deg,#231947,#a18bcc 55px,#463368 110px)}main{height:900px;overflow:auto}model-response{display:block;width:700px;min-height:108px;margin:12px auto;color:white}</style><body><div id="kimino-dream-wallpaper"></div><main></main></body></html>');
    await page.addStyleTag({path:path.resolve(__dirname,'../content/skin.css')});
    const result = await page.evaluate(async () => {
      const list=document.querySelector('main'), root=document.documentElement;
      for(let i=0;i<180;i++) {
        const card=document.createElement('model-response');
        card.textContent='Gemini · '+i+'   '+('Catstella '.repeat(26));
        list.append(card);
      }
      const times={live:[],shared:[]};
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      for(const mode of ['live','shared','shared','live']) {
        if(mode==='shared') root.dataset.kgGlassMode=mode;
        else delete root.dataset.kgGlassMode;
        list.scrollTop=0;
        for(let i=0;i<10;i++) await frame();
        let prev=await frame();
        for(let i=1;i<=100;i++){
          list.scrollTop=i*83;
          const now=await frame();
          times[mode].push(now-prev); prev=now;
        }
        if(list.scrollTop<8000) throw Error('no scroll');
      }
      return Object.fromEntries(Object.entries(times).map(([mode,a])=>{
        a.sort((x,y)=>x-y);
        return [mode,{frames:a.length,median:a[100],p95:a[189],over20ms:a.filter(x=>x>20).length}];
      }));
    });
    assert.equal(result.shared.frames,200);
    console.log(JSON.stringify(result));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e); process.exitCode=1});
