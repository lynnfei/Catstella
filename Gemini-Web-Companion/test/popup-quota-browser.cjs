'use strict';
// Exercise the toolbar entry and the live background quota selector without a user profile.
async function visibleCjk(locator) {
  return locator.evaluate(root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const hits = new Set();
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const el = node.parentElement;
      if (/[㐀-鿿]/.test(node.data) && el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
        hits.add(node.data.trim());
    }
    for (const el of root.querySelectorAll('[title],[aria-label],[placeholder]')) {
      if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue;
      for (const key of ['title','aria-label','placeholder']) {
        const val = el.getAttribute(key);
        if (val && /[㐀-鿿]/.test(val)) hits.add(val);
      }
    }
    return [...hits];
  });
}

const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const vm = require('node:vm');

async function run() {
  const root = path.join(__dirname, '..');
  const popup = 'chrome-extension://catstella/popup/popup.html';
  let handler;
  const runtime = {
    id:'catstella', getURL: file => 'chrome-extension://catstella/' + file,
    onMessage:{addListener: fn => { handler = fn; }}, onInstalled:{addListener() {}}
  };
  const ctx = vm.createContext({
    chrome:{ runtime, tabs:{onRemoved:{addListener(){}}},
      storage:{local:{get(keys, cb){cb({});}, set(v, cb){cb?.();}}} },
    console, Date, AbortController, setTimeout:()=>1, clearTimeout(){},
    fetch:async()=>{throw Error('offline');}
  });
  vm.runInContext(fs.readFileSync(path.join(root,'background.js'),'utf8'),ctx);
  const now = Date.now();
  const beat = {
    visible:true, active:true, sentAt:now, quotaAt:now-1000, weekQuotaAt:now-2000,
    webQuota:{ displaySource:'official', fiveHourRemainingPct:0, weeklyRemainingPct:67, sessionTokensEst:912 }
  };
  ctx.beat = beat;
  vm.runInContext('recordHeartbeat(1,beat)',ctx);
  const request = sender => {
    let reply;
    handler({type:'KG_POPUP_QUOTA'},sender,value=>{reply=value;});
    return reply;
  };
  assert.equal(request({id:'catstella',url:'https://gemini.google.com/'}),undefined);
  const q = request({id:'catstella',url:popup});
  assert.equal(q.sessionTokensEst,undefined);
  assert.equal(q.fiveSampleAt,now-1000);
  assert.equal(q.weekSampleAt,now-2000);
  const browser = await chromium.launch({headless:true,channel:process.env.SKIN_BROWSER_CHANNEL || 'msedge'});
  try {
    const page = await browser.newPage({viewport:{width:344,height:600}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({q,now})=>{
      const state = {uiLocale:'zh-CN',character:'lin-cat',agyBridgeState:{online:true,desktop:{agyQuota:{fiveHour:72,weekly:30,online:true,observedAt:now}}}};
      const watchers=[];
      window.write = patch=>{
        Object.assign(state,patch);
        const changes=Object.fromEntries(Object.entries(patch).map(([key,newValue])=>[key,{newValue}]));
        watchers.forEach(fn=>fn(changes,'local'));
      };
      window.chrome = {
        runtime:{id:'catstella',sendMessage(msg,reply){reply?.(msg.type==='KG_POPUP_QUOTA'?q:{});}},
        storage:{local:{get:async()=>state,set:(v,cb)=>{window.write(v);cb?.();}},onChanged:{addListener:fn=>watchers.push(fn)}}
      };
    },{q,now});
    await page.goto(pathToFileURL(path.join(root,'popup/popup.html')).href);
    await page.waitForFunction(()=>document.querySelector('#web-quota')?.textContent.includes('67%'),null,{timeout:5000});
    assert.equal(await page.locator('input[name=character][value="lin-cat"]').count(),0);
    assert.equal(await page.locator('input[name=character]:checked').inputValue(),'gemini-star-v1');
    assert.match(await page.locator('#character-current').innerText(),/星语/);
    const web=page.locator('#web-quota');
    assert.match(await web.innerText(),/\b0%/);
    const agy=page.locator('#agy-quota-body');
    assert.equal(await agy.isVisible(),false);
    if (process.env.CATSTELLA_TEST_SCREENSHOTS) await page.locator('.quota-panel').screenshot({
      path:path.join(process.env.CATSTELLA_TEST_SCREENSHOTS,'web-quota.png')
    });
    await page.locator('#agy-quota summary').click();
    assert.match(await agy.innerText(),/72%/);
    if (process.env.CATSTELLA_TEST_SCREENSHOTS) await page.locator('.quota-panel').screenshot({
      path:path.join(process.env.CATSTELLA_TEST_SCREENSHOTS,'web-quota-expanded.png')
    });
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=344));
    await page.evaluate(()=>write({agyBridgeState:{online:true,desktop:{modelActivity:{kind:'model-waiting'}}}}));
    await page.waitForFunction(()=>document.querySelector('#agy-quota summary').textContent.includes('等待确认'),null,{timeout:3000});
    await page.evaluate(()=>write({agyBridgeState:{online:false,desktop:{agyQuota:{fiveHour:0,observedAt:Date.now()-50000}}}}));
    await page.waitForFunction(()=>document.querySelector('#agy-quota-body').textContent.includes('暂无实时读数'),null,{timeout:3000});
    assert.doesNotMatch(await agy.innerText(),/%/);
    assert.doesNotMatch(await page.locator('#agy-quota summary').innerText(),/等待确认/);
    await page.evaluate(()=>write({agyBridgeState:{online:true,desktop:{agyQuota:{manual:true,online:false,fiveHour:55,weekly:40}}}}));
    await page.waitForFunction(()=>document.querySelector('#agy-quota-body').textContent.includes('Gemini 手动记录（未连接宿主）'),null,{timeout:3000});
    await page.evaluate(()=>write({syncAgyUsage:false}));
    await page.locator('#agy-quota').waitFor({state:'hidden',timeout:3000});
    assert.match(await web.innerText(),/67%/);
    const labels = await page.locator('.setting-label').allTextContents();
    await page.selectOption('#ui-locale','en-US');
    assert.equal(await page.locator('html').getAttribute('lang'),'en-US');
    assert.deepEqual(await visibleCjk(page.locator('body')),[]);
    await page.selectOption('#ui-locale','zh-CN');
    assert.deepEqual(await page.locator('.setting-label').allTextContents(),labels);
    console.log('PASS: English Popup, no visible CJK, Chinese restored.');
    assert.deepEqual(errors,[]);
    console.log('PASS toolbar Web first, AGY fold, offline, opt-out, 344px');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
