const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const staged = process.argv.includes('--staged');
const hud = path.join(root, staged ? 'src-tauri/frontend-dist/src/renderer' : 'src-tauri/settings-hud');
const shared = path.join(root, 'Antigravity-Cat-Widget/src/renderer');

(async () => {
  const browser = await chromium.launch({ channel: process.env.SKIN_BROWSER_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 840 } });
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://hud.test/**', async route => {
      const name = path.basename(new URL(route.request().url()).pathname);
      if(name==='review-banner.png') return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aA1sAAAAASUVORK5CYII=', 'base64')});
      if(staged && /^(idle|blink|proud-v3|shy|sad)(\.(384|768))?\.(png|webp)$/.test(name)) {
        return route.fulfill({path:path.join(hud,'../../assets/character-packs/gemini-star-v1/frames',name)});
      }
      if(name==='tauri-widget-api.js') return route.fulfill({contentType:'text/javascript',body:''});
      if(staged && name==='gemini-widget.css') return route.fulfill({path:path.join(hud,'../../assets/motions/gemini-widget.css')});
      if(name==='bubble-pop-release.wav') return route.fulfill({path:path.join(root,'Antigravity-Cat-Widget/assets/audio/codex-maid-widget/files',name),contentType:'audio/wav'});
      const petPage = new URL(route.request().url()).pathname.startsWith('/pet/');
      const base = !staged && (petPage || name.startsWith('side-quota.')) ? shared : hud;
      const file = path.join(base,name);
      if(!fs.existsSync(file)) return route.fulfill({status:404,body:''});
      return route.fulfill({path:file});
    });
    await page.addInitScript(() => {
      const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"/>');
      window.fixture = { settings:{sideQuotaEnabled:false,scale:220}, dreamSkin:{themePreset:'violet',wallpaperId:'builtin-wall'}, wallpapers:[{id:'builtin-wall',name:'Builtin'}],characterPacks:[],ledger:{} };
      window.catalog = [
        ...Array.from({length:30},(_,i)=>({id:`asset-${i}`,kind:i%3===0?'character':i%3===1?'wallpaper':'theme',name:`素材 ${i}`,description:`测试内容 ${i}`,preview:svg})),
        ...[1, 2, 3].map((pos) => ({
          id: `pack-wall-${pos}`,
          kind: 'wallpaper',
          name: `系列图 ${pos}`,
          description: `Series frame ${pos}`,
          tags: pos === 1 ? ['dynamic-visual'] : [],
          credit: '原作：森山白月（B站 UID 2146089，授权 Catstella 使用与分发）',
          size: 1246121,
          updatedAt: '2026-11-07',
          preview: svg,
          pack: { id: 'series-pack', name: '系列图包测试', position: pos, source: 'https://www.bilibili.com/video/BV17PxC6SERc/' }
        }))
      ];
      window.installs=[];
      window.commands=[];
      window.notes=null;
      if (location.pathname.endsWith('/index.html')) {
        Object.assign(window.fixture, {
          settings: { sideQuotaEnabled: true, sideQuotaSource: 'agy', bubbleOn: true, bubblePage: 'quota', scale: 220, characterPack: 'lin-cat' },
          dialogue: {}, state: 'idle', artVersion: 'review',
          characterPacks: [{ id:'lin-cat', frames: {idle:'http://127.0.0.1:3921/companion/character-frame?pack=lin-cat&frame=idle'} }],
          quotaWindows: { modelInfo: { modelName: 'Claude Sonnet', thinking: 'High' }, gemini: { fiveHour: 91, weekly: 96 },
            claudeGpt: { fiveHour: 0, fiveHourReset: 'Claude reset' } },
        });
      }
      window.downloads=[];
      let subscriber;
      window.publish = patch => { Object.assign(window.fixture,patch);subscriber(structuredClone(window.fixture)); };
      window.widgetApi = {
        get:async()=>structuredClone(window.fixture),
        save:async ({ dreamSkin, ...patch })=>{
          Object.assign(window.fixture.settings,patch);
          if (dreamSkin) Object.assign(window.fixture.dreamSkin,dreamSkin);
          return structuredClone(window.fixture);
        },
        subscribe:fn=>{subscriber=fn;},onNavigate:()=>{},onStep:()=>{},onReaction:fn=>{window.reactPet=fn;},onRefresh:()=>{},
        command:async op=>{commands.push(op);},audio:async()=>null,host:async()=>({}),hit:()=>{},
        releaseNotes:async includeSeen=>includeSeen ? window.notes : null,
        online:async (op,id)=>{
          if(window.updateFixture) {
            if(op==='check')return {status:'available',latest:'0.9.1',current:'0.9.0',autoInstallSupported:window.updateFixture==='verified'};
            if(op==='prepare-update')return {ok:true,status:'ready',version:'0.9.1'};
            if(op==='apply-update'){window.applied=id;return {ok:true,launching:true};}
          }
          if(op==='catalog')return {ok:true,items:structuredClone(window.catalog),offline:false};
          if(op==='preview-theme')return {ok:true,palette:'ocean',opacity:73};
          if(op==='preview-image')return {ok:true,hd:true,cached:false,url:'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#2b2144"/></svg>')};
          if(op==='download')downloads.push(id);
          if(op==='install')installs.push(id);
          return {ok:true};
        }
      };
    });
    await page.goto('https://hud.test/settings.html#store');
    await page.waitForFunction(()=>document.querySelectorAll('#storeGrid .store-card').length===31);
    const packCardInit = await page.evaluate(() => {
      const card = document.querySelector('[data-sid="series-pack"]');
      window.packApplyBtn = card?.querySelector('[data-apply]');
      return {
        exists: Boolean(card),
        isPack: card?.classList.contains('is-pack'),
        countTxt: card?.querySelector('.store-pack-count')?.textContent,
        badge: card?.querySelector('.store-state-pill')?.textContent,
        btn: card?.querySelector('[data-apply]')?.textContent
      };
    });
    assert.deepEqual(packCardInit, { exists: true, isPack: true, countTxt: '3 张合集', badge: '可安装', btn: '安装整套' });
    assert.deepEqual(await page.locator('[data-sid="series-pack"] .capability-tag').allTextContents(),
      ['纯视觉','系列壁纸','动态视觉']);
    await page.evaluate(() => publish({ wallpapers: [{ id: 'builtin-wall', name: 'Builtin' }, { id: 'pack-wall-1', name: '系列图 1' }] }));
    const packPartial = await page.evaluate(() => {
      const card = document.querySelector('[data-sid="series-pack"]');
      return {
        sameBtn: window.packApplyBtn === card?.querySelector('[data-apply]'),
        badge: card?.querySelector('.store-state-pill')?.textContent,
        btn: card?.querySelector('[data-apply]')?.textContent
      };
    });
    assert.deepEqual(packPartial, { sameBtn: true, badge: '已装 1/3', btn: '安装整套' });
    await page.locator('[data-detail="series-pack"]').click();
    await page.locator('#storeDlg[open]').waitFor();
    assert.equal(await page.locator('#dlgStrip .dlg-strip-thumb').count(), 3);
    assert.equal(await page.locator('#dlgCounter').textContent(), '1 / 3');
    assert.equal(await page.locator('#dlgAuthor').textContent(), 'By 森山白月');
    assert.equal(await page.locator('#dlgSource').isVisible(), true);
    assert.ok((await page.locator('#dlgMeta .dlg-meta-chip').count()) >= 3);
    assert.ok((await page.locator('#dlgMeta .dlg-meta-chip').allTextContents()).includes('系列壁纸'));
    await page.waitForFunction(() => document.getElementById('dlgHdBadge')?.textContent?.includes('HD 原图'));
    await page.locator('#dlgImmersive').click();
    await page.locator('#immersiveDlg[open]').waitFor();
    const immSrcBg = await page.evaluate(() => getComputedStyle(document.getElementById('immSource')).backgroundColor);
    assert.notEqual(immSrcBg, 'rgb(243, 241, 237)', 'immersive source pill must not inherit light cream background');
    await page.locator('#immToggleChat').click();
    assert.equal(await page.locator('#immMockChat').isVisible(), false);
    await page.locator('#immNext').click();
    assert.equal(await page.locator('#immCounter').textContent(), '2 / 3');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {configurable:true, value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await page.locator('#immWall[src], #immMockPet[src], #dlgMedia img, #dlgStrip img').count(), 0);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.locator('#immWall[src]').waitFor({state:'attached'});
    assert.equal(await page.locator('#dlgMedia img').count(), 1);
    assert.equal(await page.locator('#immCounter').textContent(), '2 / 3');
    assert.equal(await page.locator('#immMockChat').isVisible(), false);
    await page.locator('#immClose').click();
    await page.waitForFunction(() => !document.querySelector('#immWall').hasAttribute('src'));
    await page.locator('#dlgStrip .dlg-strip-thumb').nth(1).click();
    assert.equal(await page.locator('#dlgCounter').textContent(), '2 / 3');
    await page.locator('#dlgInstallAll').click();
    await page.waitForFunction(() => downloads.length === 2 && installs.includes('pack-wall-1'));
    assert.deepEqual(await page.evaluate(() => downloads), ['pack-wall-2', 'pack-wall-3']);
    await page.locator('#dlgClose').click();
    await page.waitForFunction(() => !document.querySelector('#dlgMedia img'));
    await page.evaluate(() => { window.installs = []; window.downloads = []; });
    await page.evaluate(() => publish({settings:{...fixture.settings,headPatTotal:123456},ledger:{todaySteps:3}}));
    assert.equal(await page.locator('#steps').textContent(),'123456');
    const unchanged=await page.evaluate(()=>{
      const grid=document.getElementById('storeGrid'),scroll=document.getElementById('main-scroll');
      window.originalButton=grid.querySelector('[data-apply="asset-12"]');
      originalButton.focus({preventScroll:true});scroll.scrollTop=650;
      const top=scroll.scrollTop;
      for(let i=0;i<100;i++)publish({quotaWindows:{gemini:{fiveHour:i,weekly:50}},ledger:{todaySteps:i}});
      return {same:originalButton===grid.querySelector('[data-apply="asset-12"]'),focused:document.activeElement===originalButton,scrollStable:scroll.scrollTop===top};
    });
    assert.deepEqual(unchanged,{same:true,focused:true,scrollStable:true});
    const states=await page.evaluate(()=>{
      publish({characterPacks:[{id:'asset-12',name:'已安装角色',preview:catalog[12].preview}]});
      const card=document.querySelector('[data-sid="asset-12"]');
      const installed=card.querySelector('.store-state-pill').textContent;
      publish({settings:{...fixture.settings,characterPack:'asset-12'}});
      const active=card.querySelector('.store-state-pill').textContent;
      return {installed,active,same:originalButton===card.querySelector('[data-apply]'),focused:document.activeElement===originalButton};
    });
    assert.deepEqual(states,{installed:'已安装',active:'使用中',same:true,focused:true});
    await page.locator('#storeRefreshBtn').click();
    assert.equal(await page.evaluate(()=>originalButton===document.querySelector('[data-apply="asset-12"]')),true,'identical catalog refresh keeps nodes');
    await page.evaluate(()=>{originalButton.focus({preventScroll:true});catalog[12].description='目录内容已更新';});
    await page.evaluate(()=>document.getElementById('storeRefreshBtn').click());
    await page.getByText('目录内容已更新',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.apply),'asset-12','catalog changes restore the same action focus');
    await page.locator('[data-apply="asset-12"]').click();
    await page.waitForFunction(()=>installs.length===1);
    assert.deepEqual(await page.evaluate(()=>installs),['asset-12']);
    await page.locator('#storeSearch').fill('素材 12');
    assert.equal(await page.locator('#storeGrid .store-card').count(),1);
    await page.evaluate(()=>publish({ledger:{todaySteps:1234}}));
    assert.equal(await page.locator('#storeSearch').inputValue(),'素材 12');
    await page.locator('[data-detail="asset-12"]').click();
    await page.locator('#storeDlg[open]').waitFor();
    await page.evaluate(() => {
      publish({settings:{...fixture.settings,sound:true,volume:0.4}});
      widgetApi.audio = async () => ({url:'/bubble-pop-release.wav',effectiveVolume:0.4});
      window.started = [];

      const OriginalAudio = window.Audio;
      window.Audio = function(url) {
        const player = new OriginalAudio(url);
        player.addEventListener('playing', () => started.push(player), {once:true});
        return player;
      };
      document.getElementById('audition').click();
    });
    await page.waitForFunction(() => started.length > 0);
    assert.equal(await page.evaluate(() => started[0].volume),0.4);
    await page.evaluate(async () => {
      let resolveAudio;
      widgetApi.audio = () => new Promise(resolve => {resolveAudio = resolve;});
      document.getElementById('audition').click();
      publish({settings:{...fixture.settings,sound:false}});
      resolveAudio({url:'/bubble-pop-release.wav',effectiveVolume:0.4});
      await Promise.resolve();
    });
    assert.equal(await page.evaluate(() => started[0].paused),true);
    await page.locator('#dlgClose').click();
    await page.locator('#storeSearch').fill('');
    await page.locator('[data-detail="asset-2"]').click();
    await page.locator('#storeDlg[open]').waitFor();
    await page.waitForSelector('.dlg-theme-compare');
    await page.locator('#dlgClose').click();

    await page.locator('#side-nav [data-p="pet"]').click();
    const locale = page.locator('[data-group="dialogueLocale"]');
    assert.equal(await locale.locator('.on').getAttribute('data-val'), 'zh-CN');
    for (const value of ['en-US','zh-CN']) {
      await locale.locator('[data-val="' + value + '"]').click();
      await page.waitForFunction(v => fixture.settings.dialogueLocale === v, value);
      assert.equal(await locale.locator('.on').getAttribute('data-val'), value);
    }
    await page.locator('#side-nav [data-p="quota"]').click();
    await page.evaluate(() => {
      const now=Date.now(), activityAt=new Date().setHours(10,0,0,0);
      publish({
        quotaForecast:{gemini:{fiveHour:{remaining:40,rate:20,etaAt:now+7200000,resetAt:now+3600000},weekly:{remaining:90,rate:0}}},
        ledger:{todaySteps:3,activityBuckets:[[activityAt,3]]},
      });
    });
    assert.equal(await page.locator('#forecastFive').textContent(),'40% 剩余');
    assert.match(await page.locator('#forecastFiveDetail').textContent(),/预计可撑至重置/);
    assert.equal(await page.locator('#forecastWeekDetail').textContent(),'观察期内未见消耗');
    assert.equal(await page.locator('#forecastToday').textContent(),'3');
    assert.equal(await page.locator('#forecastActivity span').count(),24);
    assert.equal(await page.locator('#forecastActivity span').nth(10).getAttribute('title'),'10:00 3 步');
    assert.equal(await page.locator('[data-popup=compact]').getAttribute('aria-pressed'), 'true');
    await page.evaluate(() => publish({quotaWindows: {...fixture.quotaWindows, online: true,
      modelInfo: {modelName: 'Gemini 4 Neon (XHigh)Applies to /btw and messages sent after this turn'}}}));
    for (const field of ['#hModel', '#bubbleModel']) {
      assert.match(await page.locator(field).textContent(), /Gemini 4 Neon/);
      assert.doesNotMatch(await page.locator(field).textContent(), /Applies to|\/btw/);
    }
    await require('./verify-usage.cjs').preview(page);
    await page.locator('#sqOn').click();
    await page.locator('[data-group="sqStyle"] [data-val="neon"]').click();
    await page.locator('#sqPalettes [data-sqp="emerald"]').click();
    await page.waitForFunction(() => {
      const sq = document.getElementById('hudSq');
      return sq?.dataset.sqStyle === 'neon' && sq?.style.getPropertyValue('--sq-accent') === '#16a374';
    });

    await page.evaluate(() => {
      publish({ settings: { ...fixture.settings, seenCatalogIds: ['asset-0'] } });
      window.catalog.push({ id: 'fresh-new-wall', kind: 'wallpaper', name: '全新上新壁纸', preview: window.catalog[1].preview });
      document.getElementById('storeRefreshBtn').click();
    });
    await page.waitForSelector('#hudNoticeBar:not([hidden])');
    assert.equal(await page.locator('#dot-store').isVisible(), true);
    await page.locator('[data-notice-dismiss-store]').click();
    assert.equal(await page.locator('#hudNoticeBar').isVisible(), false);

    await page.locator('#side-nav [data-p="link"]').click();
    assert.equal(await page.locator('#pieTitle').textContent(), '快捷轮盘菜单');
    await page.locator('#pieEnabled').check();
    await page.locator('#pieShortcut').selectOption('KeyG');
    await page.locator('#pieStrategy').selectOption('pair');
    await page.waitForFunction(()=>fixture.settings.pieMenuShortcut==='KeyG' && fixture.settings.pieModelStrategy==='pair');
    assert.equal(await page.evaluate(()=>fixture.settings.pieMenuEnabled),true);
    assert.equal(await page.locator('#pieAutoSend').isChecked(),false);
    await page.locator('#pieSlash').fill('/my-skill');
    await page.locator('#pieSlashSave').click();
    assert.deepEqual(await page.evaluate(()=>fixture.settings.pieSlashCommands),['/my-skill']);
    await page.locator('#piePresetTitle').fill('我的提示词');
    await page.locator('#piePresetBody').fill('保留\n两行');
    await page.locator('#piePresetSave').click();
    await page.locator('#piePresetList article').waitFor();
    await page.locator('#piePresetList').getByRole('button',{name:'编辑'}).click();
    await page.locator('#piePresetTitle').fill('已编辑');
    await page.locator('#piePresetSave').click();
    assert.equal(await page.locator('#piePresetList b').textContent(),'已编辑');
    await page.locator('#piePresetList').getByRole('button',{name:'删除'}).click();
    await page.locator('#piePresetList article').waitFor({state:'detached'});
    await page.locator('#side-nav [data-p="skin"]').click();
    await page.evaluate(() => publish({
      dreamSkin: { ...fixture.dreamSkin, wallpaperId: 'pack-wall-2' },
      wallpapers: [fixture.wallpapers[0], ...catalog.slice(-4,-1).reverse().map(w => ({...w, title: w.name}))],
    }));
    const series = page.locator('#walls details');
    assert.equal(await series.count(), 1);
    assert.equal(await series.getAttribute('open'), null);
    assert.match(await series.locator('summary').getAttribute('aria-label'), /当前壁纸：系列图 2/);
    assert.equal(await series.locator('summary.on .count-chip').textContent(), '3 张');
    assert.equal(await page.locator('#walls > .wall').count(), 1);
    await series.locator('summary').focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await series.locator('.wall').evaluateAll(cards => cards.map(card => card.dataset.wid)),
      ['pack-wall-1', 'pack-wall-2', 'pack-wall-3']);
    await series.locator('[data-wid="pack-wall-3"]').click();
    assert.equal(await series.locator('[data-wid="pack-wall-3"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => fixture.dreamSkin.wallpaperId), 'pack-wall-3');
    await page.evaluate(() => publish({wallpapers: fixture.wallpapers.map(w => ({...w, revision:'updated'}))}));
    assert.notEqual(await series.getAttribute('open'), null, 'expanded group survives asset refresh');
    await series.locator('summary').click();
    await page.evaluate(() => publish({wallpapers:[
      ...catalog.slice(0,5).map(w=>({...w,title:w.name})), ...fixture.wallpapers.slice(1)
    ]}));
    assert.equal(await page.locator('#walls > :visible').count(),4);
    assert.equal(await series.isVisible(),true);
    await page.locator('#wallMore').click();
    assert.equal(await page.locator('#walls > :visible').count(),6);
    await page.locator('#wallMore').click();
    assert.equal(await page.locator('#walls > :visible').count(),4);
    await series.locator('summary').click();
    assert.equal(await series.locator('.wall:visible').count(),3);
    await series.locator('summary').click();

    // A folder in the middle of a row must not displace its neighbours.
    await page.evaluate(()=>publish({wallpapers:[
      fixture.wallpapers[0],...fixture.wallpapers.slice(5),...fixture.wallpapers.slice(1,5)
    ]}));
    const regular = page.locator('#walls > .wall:visible');
    const positions = () => regular.evaluateAll(items=>items.map(el=>el.offsetLeft));
    for (const width of [1200,830]) {
      await page.setViewportSize({width,height:840});
      const before = await positions();
      const cover = await series.locator('summary').boundingBox();
      await series.locator('summary').click();
      assert.deepEqual(await positions(),before);
      assert.equal((await series.locator('summary').boundingBox()).width,cover.width);
      const child = await series.locator('.wall').first().boundingBox();
      assert.ok(child.width <= cover.width + 1 && child.width >= cover.width*.64);
      await series.locator('summary').click();
    }
    await page.setViewportSize({width:1200,height:840});
    if (process.env.CATSTELLA_TEST_SCREENSHOTS) {
      const assets = path.join(root,'online-assets');
      await page.route('https://hud.test/wallpapers/*', route =>
        route.fulfill({path:path.join(assets,'wallpapers',path.basename(new URL(route.request().url()).pathname))}));
      const walls = require(path.join(assets,'catalog.json')).items
        .filter(w=>w.kind==='wallpaper' && /^wallpapers\/[\w-]+\.(png|jpg)$/.test(w.path))
        .map(({id,name,pack,path:rel})=>({id,title:name,pack,preview:'https://hud.test/'+rel}));
      await page.evaluate(wallpapers=>{
        window.priorWalls = {wallpapers:fixture.wallpapers,dreamSkin:fixture.dreamSkin};
        publish({wallpapers,dreamSkin:{...fixture.dreamSkin,wallpaperId:'moriyama-catgirl-06'}});
      },walls);
      const gallery=page.locator('.card:has(> #walls)');
      for (const mode of ['folded','open']) {
        if (mode==='open') await series.locator('summary').click();
        await gallery.scrollIntoViewIfNeeded();
        await gallery.evaluate(node=>node.querySelectorAll('img').forEach(img=>{img.loading='eager'}));
        await page.waitForFunction(()=>[...document.querySelectorAll('#walls img')].every(img=>!img.offsetWidth || img.naturalWidth>0),null,{timeout:7000});
        await gallery.evaluate(async node=>{
          const images=[...node.querySelectorAll('img')].filter(img=>img.getClientRects().length);
          await Promise.race([Promise.all(images.map(img=>img.decode())),new Promise(resolve=>setTimeout(resolve,1500))]);
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        });
        await gallery.screenshot({path:path.join(process.env.CATSTELLA_TEST_SCREENSHOTS,'gallery-'+mode+'.png'),animations:'disabled'});
      }
      await page.evaluate(()=>publish(window.priorWalls));
    }

    await page.evaluate(() => {
      window.localThemeRequests = [];
      window.widgetApi.host = async (op, params) => {
        localThemeRequests.push({op, params});
        if (op === 'themes-list') return {items:[{
          id:'neon',name:'Neon <b>safe</b>',digest:'fixture-digest',scripted:true,
          sourceRepo:'https://github.com/fixture/neon',version:'1',tags:['含前端动态脚本','含外置扩展 / 改包说明'],
        }]};
        if (op === 'themes-activate') {
          publish({thirdPartyActive:params.id,settings:{...fixture.settings,thirdPartyTheme:{id:params.id,digest:params.digest},thirdPartyThemesAccepted:true}});
        }
        if (op === 'themes-disable') publish({thirdPartyActive:null,settings:{...fixture.settings,thirdPartyTheme:null}});
        if (op === 'themes-check') return {version:'v2',versionChanged:true,shaChanged:null};
        return {ok:true};
      };
    });
    await page.locator('#themesRefresh').click();
    assert.equal(await page.locator('#themesList b').textContent(),'Neon <b>safe</b>');
    await page.locator('#themesList').getByText('启用',{exact:true}).click();
    await page.locator('#themeRiskDlg[open]').waitFor();
    await page.locator('#themeRiskDlg button[value=cancel]').click();
    assert.equal(await page.evaluate(() => localThemeRequests.some(({op})=>op==='themes-activate')),false);
    await page.locator('#themesList').getByText('启用',{exact:true}).click();
    await page.locator('#themeRiskDlg button[value=confirm]').click();
    await page.waitForFunction(() => localThemeRequests.some(({op,params})=>op==='themes-activate'&&params.confirmed));
    await page.locator('#themesList').getByText('检查更新').click();
    await page.waitForFunction(() => document.getElementById('themesStatus').textContent.includes('SHA-256 无法比对'));
    await page.locator('#themesDisable').click();
    await page.locator('#themesDisable').waitFor({state:'hidden'});
    await page.locator('#themesList').getByText('启用',{exact:true}).click();
    await page.locator('#themeRiskDlg[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#themesFilesInput').setInputFiles([
      {name:'theme.json',mimeType:'application/json',buffer:Buffer.from('{"id":"fixture","name":"Fixture","css":"skin.css"}')},
      {name:'skin.css',mimeType:'text/css',buffer:Buffer.from('body {color: purple}')},
      {name:'fixture.exe',mimeType:'application/octet-stream',buffer:Buffer.from('ignored')},
    ]);
    await page.waitForFunction(() => localThemeRequests.some(({op})=>op==='themes-import'));
    const importRequest = await page.evaluate(() => localThemeRequests.find(({op})=>op==='themes-import').params);
    assert.equal(importRequest.externalAddons,true);
    assert.deepEqual(Object.keys(importRequest.files).sort(),['skin.css','theme.json']);

    await page.locator('#hud-char-switcher .char-more').click();
    await page.locator('#characterHelpDlg[open]').waitFor();
    await page.evaluate(() => {
      window.copiedPrompt = '';
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedPrompt = text; } }});
    });
    await page.locator('#charHelpOpen').click();
    await page.locator('#charHelpCopy').click();
    assert.match(await page.evaluate(() => copiedPrompt), /frames\/idle\.png/);
    await page.evaluate(() => { fixture.characterPacks.push({ id:'lin-cat', name:'霓音', preview:catalog[0].preview }); });
    await page.locator('#charHelpRefresh').click();
    await page.waitForFunction(() => document.querySelector('#charHelpStatus').textContent.includes('2 个角色'));
    assert.deepEqual(await page.evaluate(() => commands.filter(op => op.includes('character'))),
      ['open-character-dir', 'refresh-characters']);
    await page.keyboard.press('Escape');
    await page.locator('#hud-char-switcher [data-c="lin-cat"]').click();
    assert.equal(await page.evaluate(() => fixture.settings.characterPack), 'lin-cat');

    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(() => {
      window.notes={version:'0.7.6',items:['第一项','第二项'],bannerTheme:'ocean'};
      document.getElementById('btnReleaseNotes').click();
    });
    await page.locator('#releaseNotesDlg[open]').waitFor();
    assert.equal(await page.locator('#rnHero').getAttribute('data-theme'), 'ocean');
    assert.equal(await page.locator('#rnHero svg').isVisible(), true);
    assert.equal(await page.locator('#rnBanner').isVisible(), false);
    assert.deepEqual(await page.locator('#rnList li').evaluateAll(rows => rows.map(row=>getComputedStyle(row).animationDelay)),
      ['0s', '0.035s']);
    assert.match(await page.locator('#releaseNotesDlg').evaluate(el => getComputedStyle(el).transitionProperty), /overlay/);
    await page.locator('#rnConfirm').click();
    await page.locator('#releaseNotesDlg').waitFor({state:'hidden'});
    await page.evaluate(() => {
      publish({settings:{...fixture.settings,reducedMotion:true}});
      window.notes={version:'0.7.6',items:['重点图片'],banner:'review-banner.png'};
      document.getElementById('btnReleaseNotes').click();
    });
    await page.locator('#rnBanner').waitFor();
    assert.equal(await page.locator('#rnList li').evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.equal(await page.locator('#releaseNotesDlg').evaluate(el => getComputedStyle(el).transitionDuration), '0s');
    await page.locator('#rnClose').click();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(() => {
      publish({settings:{...fixture.settings,reducedMotion:false}});
      window.notes={version:'0.7.6',items:['无图片回退'],banner:'https://invalid.example/remote.png'};
      document.getElementById('btnReleaseNotes').click();
    });
    await page.locator('#releaseNotesDlg[open]').waitFor();
    assert.equal(await page.locator('#rnList li').evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.equal(await page.locator('#rnBanner').getAttribute('src'), null);

    await page.evaluate(() => {
      document.querySelector('#releaseNotesDlg').close();
      window.updateFixture='manual';
      document.querySelector('#btnCheckUpdate').click();
    });
    await page.locator('[data-notice-download]').waitFor();
    assert.equal(await page.locator('[data-notice-auto-update]').count(), 0, 'Unverified publisher must hide auto-update button');
    await page.evaluate(() => {
      window.updateFixture='verified';
      document.querySelector('#btnCheckUpdate').click();
    });
    const upgrade=page.locator('[data-notice-auto-update]');
    await upgrade.click();
    await page.waitForFunction(()=>document.querySelector('[data-notice-auto-update]')?.textContent.includes('0.9.1'));
    assert.equal(await page.evaluate(()=>window.applied),undefined);
    await upgrade.click();
    await page.waitForFunction(()=>window.applied==='0.9.1' && commands.includes('quit'));
    if (staged) {
      await page.route('http://127.0.0.1:3921/**', route => route.fulfill({
        contentType:'image/png', path:path.join(root,'Antigravity-Cat-Widget/assets/character-packs/gemini-star-v1/frames/idle.png')
      }));
      await page.goto('https://hud.test/pet/index.html');
      await page.waitForFunction(() => document.getElementById('percent').textContent === '0%');
      assert.equal(await page.locator('#title').textContent(), 'Claude / GPT');
      assert.equal(await page.locator('#percent-week').textContent(), '—');
      assert.equal(await page.locator('#reset-5h').textContent(), 'Claude reset');
      const idle = new URL(await page.locator('.agy-frame--idle').getAttribute('src'));
      assert.equal(idle.searchParams.get('frame'), 'idle');
      assert.equal(idle.searchParams.get('v'), 'lin-cat-review');
      await page.evaluate(() => publish({quotaWindows:{...fixture.quotaWindows,modelInfo:{modelName:'Gemini'}}}));
      assert.equal(await page.locator('#percent').textContent(), '91%');
      assert.equal(await page.locator('#title').textContent(), 'Gemini Models');
      await require('./verify-usage.cjs').pet(page);
      await page.evaluate(() => publish({settings:{...fixture.settings,characterPack:'gemini-star-v1',scale:220},displayScale:220}));
      await page.waitForFunction(() => document.querySelector('.agy-frame--idle').naturalWidth === 384);
      assert.equal(await page.locator('.agy-expression[src]').count(),0);
      await page.evaluate(() => reactPet({source:'preview',expression:'proud'}));
      await page.locator('#mascot[data-expression="proud"]').waitFor({state:'attached'});
      assert.equal(await page.locator('.agy-expression[src]').count(),1);
      await page.waitForFunction(() => !document.querySelector('.agy-expression[src]'));
      await page.evaluate(() => publish({displayScale:500}));
      await page.waitForFunction(() => document.querySelector('.agy-frame--idle').naturalWidth === 768);
    }
    assert.deepEqual(errors,[]);

    const visual = await browser.newPage({viewport:{width:160,height:100}});
    await visual.route('https://visual.test/', route => route.fulfill({
      contentType:'text/html',body:'<!doctype html><main id="host-only">Fixture host</main>',
    }));
    await visual.goto('https://visual.test/');
    const source = fs.readFileSync(path.join(root,'src-tauri/src/third-party-host.js'),'utf8');
    const proof = Buffer.from([
      'onmessage = async ({data}) => {',
      '  if (data.type !== "init") return;',
      '  let blocked = false;',
      '  try { await fetch("https://hud.test/blocked"); } catch { blocked = true; }',
      '  const context = data.canvas.getContext("2d");',
      '  context.fillStyle = blocked && typeof document === "undefined" ? "#24ce68" : "#ff0000";',
      '  context.fillRect(0, 0, 60, 60);',
      '};',
    ].join('\n')).toString('base64');
    let workerRequests = 0;
    await visual.route('https://hud.test/blocked', route => { workerRequests++; return route.abort(); });
    assert.equal(await visual.evaluate(({source,proof}) => eval('(' + source + ')')({
      css:'#host-only{color:rgb(1, 2, 3)}', script:proof, digest:'demo', images:{},
    }),{source,proof}),'demo');
    assert.equal(await visual.locator('iframe').getAttribute('sandbox'),'allow-scripts');
    assert.equal(await visual.locator('#host-only').evaluate(el=>getComputedStyle(el).color),'rgb(1, 2, 3)');
    const canvas = visual.frameLocator('iframe').locator('canvas');
    const sharp = require('sharp');
    let pixel;
    for(let i=0;i<12;i++){
      const screenshot = await canvas.screenshot({animations:'disabled'});
      pixel = await sharp(screenshot).extract({left:8,top:8,width:1,height:1}).removeAlpha().raw().toBuffer();
      if(pixel.equals(Buffer.from([36,206,104]))) break;
    }
    assert.deepEqual([...pixel],[36,206,104],'isolated canvas rendered with network blocked and no host DOM');
    assert.equal(workerRequests,0);
    await visual.evaluate(() => window.__catstellaLocalVisualTheme.remove());
    assert.equal(await visual.locator('iframe').count(),0);
    assert.equal(await visual.locator('style').count(),0);
    assert.equal(await visual.evaluate(() => '__catstellaLocalVisualTheme' in window),false);
    // If the host rejects the frame, no unleased CSS may remain.
    const rollback = await visual.evaluate(({source,proof}) => {
      const install = eval('(' + source + ')');
      const append = document.body.append;
      let rejected = false;
      try {
        document.body.append = () => { throw Error('fixture mount failure'); };
        install({digest:'failed', css:'main{color:red}', script:proof, images:{}});
      } catch { rejected = true; }
      finally { document.body.append = append; }
      return [rejected, document.querySelectorAll('style,iframe').length, '__catstellaLocalVisualTheme' in window];
    },{source,proof});
    assert.deepEqual(rollback,[true,0,false]);
    await visual.clock.install();
    await visual.evaluate(source => {
      const install = eval('(' + source + ')');
      install({digest:'first',css:'main{color:red}'});
      const previous = window.__catstellaLocalVisualTheme;
      install({digest:'next',css:'main{color:green}'});
      previous.remove();
    },source);
    assert.equal(await visual.locator('style').count(),1);
    await visual.clock.fastForward(20000);
    await visual.evaluate(() => window.__catstellaLocalVisualTheme.renew());
    await visual.clock.fastForward(6000);
    assert.equal(await visual.locator('style').count(),1);
    await visual.clock.fastForward(20000);
    assert.equal(await visual.locator('style').count(),0);
    assert.equal(await visual.evaluate(() => '__catstellaLocalVisualTheme' in window),false);
    await visual.evaluate(({source,proof}) => {
      const install = eval('(' + source + ')');
      const pack = {digest:'reload',css:'main{color:green}',script:proof,images:{}};
      install(pack);
      install(pack);
      if (document.querySelectorAll('iframe').length !== 1) throw Error('duplicate theme');
      window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}));
    }, {source,proof});
    assert.equal(await visual.locator('style,iframe').count(),0);
    assert.equal(await visual.evaluate(() => '__catstellaLocalVisualTheme' in window),false);
    await visual.close();
    await require('./verify-pie-menu.cjs')(browser);
    console.log('PASS: 100 quota snapshots preserve card identity, focus and scroll; install/use labels update in place; catalog refresh, search, immersive preview, credits, stamina styling and notices work. Local wallpaper groups, custom characters, release heroes, reduced motion and staged pet quota verified. Quick pie menu settings and isolated host gestures passed.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
