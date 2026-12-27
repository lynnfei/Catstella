const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const {installTheme}=require('../Antigravity-Dream-Skin/src/host/theme.cjs');
const {WallpaperManager}=require('../Antigravity-Dream-Skin/src/domain/theme-loader.cjs');
const root=path.resolve(__dirname,'..');
const svg='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><rect width="1000" height="800" fill="#9988bb"/></svg>');
async function main(){
 const browser=await chromium.launch({headless:true,channel:process.env.SKIN_BROWSER_CHANNEL||'msedge'});
 try{
  const page=await browser.newPage({viewport:{width:1100,height:800}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const pixel='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#665588"/></svg>');
  await page.setContent('<body style="margin:0;background:#16121c"><main id="root"><section class="agy-sheet" style="position:relative;width:1000px;height:760px"><div id="agy-titlebar-spacer" style="height:46px;width:104px;background:rgb(15,19,32)"></div><div id="agy-native-wall-layer" style="position:absolute;inset:0;pointer-events:none;z-index:0"><img id="agy-native-wall-img" class="object-cover" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover" src="'+pixel+'"></div><div data-testid="user-message-bubble"><div data-markdown-root data-quotable="true">user</div></div><div class="scroll-mt-4" style="background:#333"><div id="first" class="answer prose" style="background:#333"><p>answer <img id="agy-chat-inline-img" width="24" height="24" src="'+pixel+'"></p><pre><code>const x = 1;</code></pre></div></div><div class="scroll-mt-4"><div class="answer markdown-body"><p>answer</p></div></div><div class="scroll-mt-4"><div class="answer" data-markdown-root><p>answer</p><div class="prose" id="nested"><p>nested</p></div></div></div></section><div style="position:absolute;left:900px;top:0;width:100px;height:46px"><div id="agy-outside-reserve" style="height:46px;width:100px;background:rgb(24,28,44)"></div></div></main></body>');
  await page.evaluate(()=>{document.hasFocus=()=>true;});
  const config={owner:'invariant-test',image:svg,wallpaperId:'first',opacity:1,scrim:0,outputMode:'glass',transition:'fade'};
  await page.evaluate(installTheme,config);
  await page.waitForTimeout(40);
  const nativeWall=await page.locator('#agy-native-wall-img').evaluate(n=>{const s=getComputedStyle(n);return{marked:n.hasAttribute('data-agy-native-wall-hidden'),opacity:s.opacity,visibility:s.visibility};});
  assert.deepEqual(nativeWall,{marked:true,opacity:'0',visibility:'hidden'},'native /theme background <img> layer must be hidden while CDP skin is active');
  const chatImage=await page.locator('#agy-chat-inline-img').evaluate(n=>{const s=getComputedStyle(n);return{marked:n.hasAttribute('data-agy-native-wall-hidden'),opacity:s.opacity,visibility:s.visibility};});
  assert.deepEqual(chatImage,{marked:false,opacity:'1',visibility:'visible'},'inline AI reply images must stay untouched and visible');
  const titlebar=await page.locator('#agy-titlebar-spacer').evaluate(n=>{const s=getComputedStyle(n);return{marked:n.hasAttribute('data-agy-dream-clear'),bg:s.backgroundColor};});
  assert.deepEqual(titlebar,{marked:false,bg:'rgb(15, 19, 32)'},'keep the native dark title-bar spacer');
  const wallRect=()=>page.locator('#agy-dream-wallpaper-v2').evaluate(el=>{
    const r=el.getBoundingClientRect();return [r.top,r.bottom];
  });
  assert.deepEqual(await wallRect(),[46,760],'dark wallpaper starts below the title bar');
  const reserve=await page.locator('#agy-outside-reserve').evaluate(n=>{const s=getComputedStyle(n);return{marked:n.hasAttribute('data-agy-dream-clear'),bg:s.backgroundColor};});
  assert.deepEqual(reserve,{marked:false,bg:'rgb(24, 28, 44)'},'do not clear the window control reserve');
  const alpha=async()=>page.locator('.answer').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).backgroundColor));
  assert.deepEqual(await alpha(),Array(3).fill('rgba(24, 18, 36, 0.22)'));
  assert.equal(await page.locator('[data-testid=user-message-bubble]').evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(24, 18, 36)');
  assert.equal(await page.locator('[data-quotable=true]').evaluate(n=>getComputedStyle(n).textShadow),'none');
  assert.match(await page.locator('[data-testid=user-message-bubble]').evaluate(n=>getComputedStyle(n).boxShadow),/0px 2px 10px/);
  assert.equal(await page.locator('#nested').evaluate(n=>getComputedStyle(n).backgroundColor),'rgba(0, 0, 0, 0)');
  const frames=await page.locator('.answer').evaluateAll(nodes=>nodes.map(n=>{const s=getComputedStyle(n);return{radius:s.borderTopLeftRadius,border:s.borderTopWidth,padding:s.padding,shadow:s.boxShadow!=='none'};}));
  assert.deepEqual(frames,Array(3).fill({radius:'18px',border:'1px',padding:'16px 22px',shadow:true}),'restore the old rounded reading card without restoring its opaque gradient');
  assert.deepEqual(await page.locator('#nested').evaluate(n=>{const s=getComputedStyle(n);return{border:s.borderTopWidth,padding:s.padding,blur:s.backdropFilter};}),{border:'0px',padding:'0px',blur:'none'});
  assert.equal(await page.locator('pre').evaluate(n=>getComputedStyle(n).opacity),'1');
  const immediate=await page.evaluate(()=>{const wrapper=document.createElement('div');wrapper.className='scroll-mt-4';wrapper.style.background='#333';wrapper.innerHTML='<div role="article" style="background:#222"><div style="background:#111"><div class="answer leading-relaxed select-text" style="background:#333"><p>new streamed reply</p></div></div></div>';document.querySelector('.agy-sheet').append(wrapper);return {reply:getComputedStyle(wrapper.querySelector('.answer')).backgroundColor,ancestors:[wrapper,...wrapper.querySelectorAll('div:not(.answer)')].map(n=>getComputedStyle(n).backgroundColor)};});
  assert.equal(immediate.reply,'rgba(24, 18, 36, 0.22)','streaming nodes must be correct before the delayed scanner runs');
  assert.deepEqual(immediate.ancestors,Array(3).fill('rgba(0, 0, 0, 0)'),'native solid ancestors must never flash before scan()');
  await page.waitForTimeout(180);assert.deepEqual(await alpha(),Array(4).fill(immediate.reply));
  // A streamed insertion can cause a second ResizeObserver scan after the
  // first scan changes its padding. Wait for that fixture work to settle;
  // count opacity-only work separately, without disabling any observer.
  await page.evaluate(async()=>{
   const rect=Element.prototype.getBoundingClientRect;let changed=performance.now();
   Element.prototype.getBoundingClientRect=function(...args){changed=performance.now();return rect.apply(this,args);};
   try{
    const deadline=performance.now()+3000;
    while(performance.now()-changed<200){if(performance.now()>deadline)throw Error('streamed fixture never settled');await new Promise(r=>setTimeout(r,25));}
   }finally{Element.prototype.getBoundingClientRect=rect;}
  });
  const lightweight=await page.evaluate(async()=>{
   let layouts=0,decodes=0;const rect=Element.prototype.getBoundingClientRect,decode=Image.prototype.decode;
   const before=document.querySelector('#agy-dream-wallpaper-v2').style.backgroundImage;
   Element.prototype.getBoundingClientRect=function(...args){layouts++;return rect.apply(this,args);};
   Image.prototype.decode=function(...args){decodes++;return decode.apply(this,args);};
   try{
    for(let i=0;i<60;i++)__agyDreamSkinV2.updateAppearance({replyOpacity:31,chatOpacity:100});
    await new Promise(resolve=>setTimeout(resolve,180));
    return {layouts,decodes,sameWallpaper:before===document.querySelector('#agy-dream-wallpaper-v2').style.backgroundImage};
   }finally{Element.prototype.getBoundingClientRect=rect;Image.prototype.decode=decode;}
  });
  assert.deepEqual(lightweight,{layouts:0,decodes:0,sameWallpaper:true},'opacity edits must not scan geometry or decode wallpapers');
  assert.deepEqual(await alpha(),Array(4).fill('rgba(24, 18, 36, 0.31)'));
  await page.evaluate(async c=>__agyDreamSkinV2.update({...c,outputMode:'transparent'}),config);
  assert.deepEqual(await alpha(),Array(4).fill('rgba(24, 18, 36, 0)'));
  await page.evaluate(async c=>__agyDreamSkinV2.update({...c,chatOpacity:100,replyOpacity:31}),config);
  assert.deepEqual(await alpha(),Array(4).fill('rgba(24, 18, 36, 0.31)'));
  const reused=await page.evaluate(()=>{const n=document.querySelector('#first');n.setAttribute('data-agy-ai-shell','');n.setAttribute('data-testid','user-message-bubble');const user=getComputedStyle(n).backgroundColor;n.removeAttribute('data-testid');return{user,reply:getComputedStyle(n).backgroundColor};});
  assert.deepEqual(reused,{user:'rgb(24, 18, 36)',reply:'rgba(24, 18, 36, 0.31)'});
  await page.locator('#root').evaluate(n=>n.style.removeProperty('--agy-reply-alpha'));
  await page.waitForFunction(()=>document.querySelector('#root').style.getPropertyValue('--agy-reply-alpha')==='0.31');
  assert.deepEqual(await alpha(),Array(4).fill('rgba(24, 18, 36, 0.31)'));
  // This stale marker was injected by the fixture, not owned by installTheme.
  await page.locator('#first').evaluate(n=>n.removeAttribute('data-agy-ai-shell'));
  await page.evaluate(()=>__agyDreamSkinV2.destroy());
  assert.equal(await page.locator('[data-agy-ai-shell]').count(),0);
  const restoredWall=await page.locator('#agy-native-wall-img').evaluate(n=>{const s=getComputedStyle(n);return{marked:n.hasAttribute('data-agy-native-wall-hidden'),opacity:s.opacity,visibility:s.visibility};});
  assert.deepEqual(restoredWall,{marked:false,opacity:'1',visibility:'visible'},'destroy() must fully restore the native /theme background <img> layer');
  const restoredBar=await page.locator('#agy-titlebar-spacer').evaluate(n=>({marked:n.hasAttribute('data-agy-dream-clear'),bg:getComputedStyle(n).backgroundColor}));
  assert.deepEqual(restoredBar,{marked:false,bg:'rgb(15, 19, 32)'},'destroy() must restore the opaque title-bar spacer');
  const restoredReserve=await page.locator('#agy-outside-reserve').evaluate(n=>({marked:n.hasAttribute('data-agy-dream-clear'),bg:getComputedStyle(n).backgroundColor}));
  assert.deepEqual(restoredReserve,{marked:false,bg:'rgb(24, 28, 44)'},'destroy() must restore the window-controls reserve');

  // Concurrent first installs used to leave unreachable observers competing for
  // the same style/layer IDs. Exercise the actual async image-decode boundary.
  await page.evaluate(()=>{
   const add=window.addEventListener,remove=window.removeEventListener;
   window.fixtureFocusHandlers=new Set();
   window.addEventListener=function(type,fn,...rest){if(type==='focus'&&fn.name==='onWindowLifecycle')fixtureFocusHandlers.add(fn);return add.call(this,type,fn,...rest);};
   window.removeEventListener=function(type,fn,...rest){if(type==='focus'&&fn.name==='onWindowLifecycle')fixtureFocusHandlers.delete(fn);return remove.call(this,type,fn,...rest);};
  });
  await page.evaluate('window.fixtureInstallTheme='+installTheme.toString());
  await page.evaluate(async c=>{
   await Promise.all([fixtureInstallTheme({...c,wallpaperId:'mount-old'}),fixtureInstallTheme({...c,wallpaperId:'mount-latest'})]);
   window.retiredTheme=__agyDreamSkinV2;
   if(__agyDreamSkinV2.status().wallpaper.selected!=='mount-latest')throw Error('stale initializer won');
   retiredTheme.destroy();
   await fixtureInstallTheme({...c,wallpaperId:'replacement'});
   retiredTheme.destroy(); // A late cleanup must not remove the new instance.
   document.querySelector('#root').append(document.createElement('span'));
   window.dispatchEvent(new Event('focus'));
  },config);
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#agy-dream-style-v2').count(),1);
  assert.equal(await page.locator('#agy-dream-wallpaper-v2').count(),1);
  assert.equal(await page.evaluate(()=>fixtureFocusHandlers.size),1,'removing duplicate DOM nodes is insufficient: old listeners must also retire');
  assert(await page.evaluate(()=>__agyDreamSkinV2.status().applied));
  assert.equal(await page.evaluate(()=>__agyDreamSkinV2.status().wallpaper.presented),'replacement');

  // Exercise Dream Skin wallpaper rotation order and overlay cleanup directly in Chromium.
  await page.evaluate(async()=>{document.hasFocus=()=>true;await (window.__agyDreamSkinV2?.destroy());});
  const manager=new WallpaperManager(),ids=manager.orderedIds();
  assert(ids.length>=2,'expected at least 2 wallpapers for rotation invariants');
  let current=ids[0];
  const desired=[];
  for(let i=0;i<4;i++){
   current=manager.nextId(current);
   desired.push(current);
   const payload={...manager.payload({wallpaperId:current,wallpaperFile:manager.resolve(current).file}),owner:'invariant-test'};
   await page.evaluate(installTheme,payload);
  }
  await page.waitForFunction(id=>{const s=__agyDreamSkinV2.status();return s.wallpaper.presented===id&&!s.wallpaper.transitioning;},current);
  assert.equal(await page.locator('.agy-dream-wallpaper-incoming').count(),0,'no old opaque overlay can cover later rotations');
  const menuBgs=await page.evaluate(()=>{
   const wrap=document.createElement('div');
   wrap.setAttribute('data-radix-popper-content-wrapper','');
   wrap.innerHTML='<div role="menu" class="bg-popover" id="m1"><div role="menuitem">Gemini 4 Neon</div><div role="menu" class="bg-popover" data-side="right" id="m2"><div role="menuitem">Medium</div><div role="menu" class="bg-popover" data-side="right" id="m3"><div role="menuitem">Extra High</div></div></div></div>';
   document.querySelector('#root').append(wrap);
   return ['#m1','#m2','#m3'].map(s=>getComputedStyle(document.querySelector(s)).backgroundColor);
  });
  for(const bg of menuBgs)assert(bg!=='transparent'&&bg!=='rgba(0, 0, 0, 0)','nested model & thinking submenus must remain opaque-frosted, got '+bg);
  // Nested light titlebar stays opaque and follows layout changes.
  await page.evaluate(async () => { await window.__agyDreamSkinV2?.destroy(); });
  await page.setContent('<body style="margin:0;background:#ffffff"><main id="root"><div class="h-full w-full"><div class="agy-shell"><section class="agy-sheet" style="position:relative;width:1000px;height:760px"><div id="tb-wrap" class="shrink-0" style="height:46px"><div class="flex @container/titlebar" style="height:42px">Title</div></div><div data-testid="user-message-bubble"><span id="u-text" data-quotable="true">Hello light mode</span></div></section></div></div></main></body>');
  await page.evaluate(installTheme, { ...config, themePreset: 'violet' });
  await page.waitForTimeout(40);
  const lightCheck = await page.evaluate(() => {
    const tb = getComputedStyle(document.getElementById('tb-wrap'));
    const ut = getComputedStyle(document.getElementById('u-text'));
    return {
      scheme: document.getElementById('root').getAttribute('data-agy-color-scheme'),
      tbBg: tb.backgroundColor,
      tbBlur: tb.backdropFilter || tb.webkitBackdropFilter,
      userShadow: ut.textShadow
    };
  });
  assert.equal(lightCheck.scheme, 'light');
  assert.equal(lightCheck.tbBg,'rgb(243, 237, 252)');
  assert.equal(lightCheck.tbBlur,'none');
  assert.deepEqual(await wallRect(),[46,760]);
  await page.locator('#tb-wrap').evaluate(el=>el.style.height='64px');
  await page.waitForFunction(()=>document.querySelector('#agy-dream-wallpaper-v2').getBoundingClientRect().top===64,null,{timeout:2500});
  assert.deepEqual(await wallRect(),[64,760],'resizing chrome preserves the bottom edge');
  await page.locator('#tb-wrap').evaluate(el=>el.remove());
  await page.waitForFunction(()=>document.querySelector('#agy-dream-wallpaper-v2').getBoundingClientRect().top===0,null,{timeout:2500});
  assert.equal(lightCheck.userShadow, 'none', 'light-mode user bubble text must not carry dark drop-shadow');
  assert.match(await page.locator('#u-text').evaluate(n=>getComputedStyle(n.parentElement).boxShadow),/0px 1px 3px/);
  assert.deepEqual(errors,[]);
  console.log('PASS: AGY rounded role surfaces, nested menus, light/dark titlebar isolation, resize and text-shadow, alpha-only updates without layout/decode, streaming/reuse, rotation order and final rendered wallpaper.');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
