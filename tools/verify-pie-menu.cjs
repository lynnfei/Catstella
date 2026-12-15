const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src-tauri/src/pie-menu-host.js'), 'utf8');

module.exports = async function verifyPieMenu(browser) {
  const page = await browser.newPage({viewport:{width:800,height:600}});
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.route('https://fixture-pie.test/', route => route.fulfill({contentType:'text/html',body:
      '<!doctype html><main class="surface-composer"><textarea></textarea>' +
      '<button data-testid="send-button">Send</button><button data-testid="model-selector-trigger" aria-controls="models" aria-expanded="false">Gemini Pro (High)</button>' +
      '<div id="models" role="menu" hidden>' +
      '<button role="menuitem">Gemini Pro (High)</button><button role="menuitem">Claude Sonnet (Low)</button><button role="menuitem">Claude Sonnet (Medium)</button></div>' +
      '<button data-testid="thinking-selector-trigger" aria-controls="levels" aria-expanded="false" hidden>High</button>' +
      '<div id="levels" role="menu" hidden><button role="option">Low</button><button role="option">Medium</button></div></main>',
    }));
    await page.goto('https://fixture-pie.test/');
    await page.evaluate(() => {
      const trigger = document.querySelector('[data-testid="model-selector-trigger"]');
      const popup = document.querySelector('#models');
      const thinking = document.querySelector('[data-testid="thinking-selector-trigger"]');
      const levels = document.querySelector('#levels');
      const toggle = (button, options) => {
        options.hidden = !options.hidden;
        button.setAttribute('aria-expanded', String(!options.hidden));
      };
      trigger.onclick = () => toggle(trigger,popup);
      popup.onclick = event => { trigger.textContent = event.target.textContent; toggle(trigger,popup); };
      thinking.onclick = () => toggle(thinking,levels);
      levels.onclick = event => { thinking.textContent = event.target.textContent; toggle(thinking,levels); };
      window.sent = [];
      window.insertionsAfterClose = [];
      document.querySelector('textarea').addEventListener('input', () => {
        const ring = document.querySelector('[data-catstella-pie]')?.shadowRoot.querySelector('svg');
        if (ring) window.insertionsAfterClose.push(ring.hasAttribute('hidden'));
      });
      document.querySelector('[data-testid=send-button]').onclick = () => {
        window.sent.push(document.querySelector('textarea').value);
        document.querySelector('textarea').value = '';
      };
    });
    const options = {shortcut:'KeyQ',strategy:'keep',autoSend:false,slash:['/custom','/seventh'],
      prompts:[{title:'提示词样例',body:'只插入这段文字。'}],history:{'claude sonnet':'low'},reducedMotion:true};
    const install = (patch = {}) => page.evaluate(({source, options}) => eval('(' + source + ')')(options),{source,options:{...options,...patch}});
    const host = page.locator('[data-catstella-pie]');
    const ring = host.locator('.hub');
    const panel = host.locator('.panel');
    const editor = page.locator('textarea');
    async function open(x=400,y=300,key='q') {
      await page.mouse.move(x,y);
      await page.keyboard.down('Alt');
      await page.keyboard.down(key);
      await ring.waitFor();
    }
    async function release(key='q') {
      await page.keyboard.up(key);
      await page.keyboard.up('Alt');
      await ring.waitFor({state:'hidden'});
    }
    async function pick(category, index, key='q') {
      await open(400,300,key);
      await page.keyboard.press(String(category));
      await page.keyboard.press(String(index));
      await release(key);
    }

    assert.equal(await host.count(),0);
    assert.equal(await install(),true);
    assert.equal(await host.count(),0,'no Shadow DOM before a gesture');
    await editor.fill('prePOST');
    await editor.evaluate(node=>node.setSelectionRange(2,3));
    await open();
    const box = await ring.boundingBox();
    assert.deepEqual(box,{x:362,y:262,width:76,height:76});
    await page.mouse.move(500,300);
    await panel.waitFor();
    assert.deepEqual(await ring.boundingBox(),box);
    assert.equal(await host.locator('.mark:visible').count(),5);
    assert.equal(await ring.locator('.center').textContent(),'松手取消');
    await page.keyboard.down('q');
    await page.keyboard.press('1');
    assert.equal(await ring.locator('.center').textContent(),'松手确认');
    if (process.env.CATSTELLA_TEST_SCREENSHOTS) {
      await page.screenshot({path:path.join(process.env.CATSTELLA_TEST_SCREENSHOTS, 'wheel.png'), animations:'disabled'});
    }
    assert.equal(await editor.inputValue(),'prePOST');
    await release();
    assert.equal(await editor.inputValue(),'pre\n/plan\nPOST');
    assert.deepEqual(await page.evaluate(()=>window.insertionsAfterClose),[true]);
    assert.deepEqual(await page.evaluate(()=>window.sent),[]);

    for (const cancel of [
      () => page.keyboard.press('Escape'),
      () => page.mouse.click(505,300,{button:'right'}),
      () => page.evaluate(()=>window.dispatchEvent(new Event('blur'))),
      () => page.evaluate(()=>document.body.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))),
      () => page.mouse.move(401,301),
      () => page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointerout',{pointerType:'mouse'}))),
      () => page.mouse.move(400,110),
    ]) {
      await open();
      await page.mouse.move(500,300);
      await page.keyboard.press('1');
      await cancel();
      await release();
      await page.evaluate(()=>document.body.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
      assert.equal(await editor.inputValue(),'pre\n/plan\nPOST');
    }
    await open();
    await page.keyboard.press('2');
    await release();
    assert.equal(await editor.inputValue(),'pre\n/plan\nPOST','category release cannot execute');

    await open(10,10);
    assert.deepEqual(await ring.boundingBox(),{x:-28,y:-28,width:76,height:76});
    await host.locator('[data-category="1"]').hover();
    const edge = await panel.boundingBox();
    assert.ok(edge.x>=0 && edge.y>=0 && edge.x+edge.width<=800 && edge.y+edge.height<=600);
    await page.mouse.wheel(0,100);
    await panel.getByText('/seventh',{exact:true}).waitFor();
    assert.deepEqual(await panel.boundingBox(),edge,'pagination keeps the outer edge anchored');
    await page.keyboard.press('1');
    await release();
    assert.match(await editor.inputValue(),/\/seventh/);

    await open();
    await page.keyboard.press('s');
    assert.deepEqual((await page.evaluate(()=>window.__catstellaPieMenu.poll())).actions,[]);
    await release();
    assert.deepEqual((await page.evaluate(()=>window.__catstellaPieMenu.poll())).actions,['settings']);
    await open();
    await host.locator('.gear').hover();
    await page.keyboard.press('Escape');
    await release();
    assert.deepEqual((await page.evaluate(()=>window.__catstellaPieMenu.poll())).actions,[]);
    await install({shortcut:'KeyG'});
    await editor.fill('');
    await pick(3,1,'g');
    assert.equal(await editor.inputValue(),'只插入这段文字。');
    await pick(4,3,'g');
    const pending = await page.evaluate(()=>window.__catstellaPieMenu.poll());
    assert.deepEqual(pending.actions,['quota']);
    assert.deepEqual((await page.evaluate(()=>window.__catstellaPieMenu.poll())).actions,[]);

    await open(400,300,'g');
    await page.mouse.move(400,200);
    assert.equal(await panel.locator('button').count(),1);
    assert.match(await panel.textContent(),/可用档位未知/);
    await page.keyboard.press('1');
    await release('g');
    const model = page.locator('[data-testid=model-selector-trigger]');
    await host.getByRole('status').filter({hasText:'已读取 2 个模型'}).waitFor();
    await pick(1,3,'g');
    assert.match(await model.textContent(),/Claude Sonnet \(Medium\)/);
    await model.evaluate(node=>{node.textContent='Gemini Pro (High)';});
    await page.evaluate(()=>window.__catstellaPieMenu.destroy());
    await install({strategy:'restore'});
    await pick(1,1);
    await host.getByRole('status').filter({hasText:'已读取 2 个模型'}).waitFor();
    await pick(1,3);
    assert.match(await model.textContent(),/Claude Sonnet \(Low\)/);
    await model.evaluate(node=>{node.textContent='Gemini Pro (High)';});
    await install({strategy:'pair'});
    // A combined entry withdrawn between hover and release must never hit the first row.
    await open();
    await page.keyboard.press('1');
    assert.match(await panel.textContent(),/宿主版本未知/);
    await page.keyboard.press('4');
    const medium = page.locator('#models button').nth(2);
    await medium.evaluate(el=>el.setAttribute('aria-disabled','true'));
    await release();
    await host.getByRole('status').filter({hasText:'不可用'}).waitFor();
    assert.equal(await model.textContent(),'Gemini Pro (High)');
    assert.equal(await page.locator('#models').isVisible(),false);
    await medium.evaluate(el=>el.removeAttribute('aria-disabled'));
    await pick(1,1);
    await pick(1,4);
    assert.match(await model.textContent(),/Claude Sonnet \(Medium\)/);

    const prior = await page.evaluate(()=>window.__catstellaPieMenu.poll());
    assert.ok(prior.observed.some(item=>item.model==='claude sonnet' && item.thinking==='medium'));
    await page.evaluate(() => {
      window.__catstellaPieMenu.destroy();
      document.querySelector('[data-testid=model-selector-trigger]').textContent='Gemini Pro';
      document.querySelector('[data-testid=thinking-selector-trigger]').hidden=false;
      const rows=document.querySelectorAll('#models button');
      rows[0].textContent='Gemini Pro';
      rows[1].textContent='Claude Sonnet';
      rows[2].remove();
    });
    await install({strategy:'pair'});
    await pick(1,1);
    await host.getByRole('status').filter({hasText:'已读取 2 个模型'}).waitFor();
    assert.equal(await model.textContent(),'Gemini Pro','inspection must not switch models');
    await open();
    await page.keyboard.press('1');
    const rows = panel.locator('button');
    assert.equal(await rows.count(),4);
    assert.match(await rows.nth(2).textContent(),/Gemini Pro · 中/);
    assert.match(await rows.nth(3).textContent(),/Claude Sonnet.*档位未知/);
    await page.keyboard.press('3');
    await release();
    await host.getByRole('status').filter({hasText:'Gemini Pro · 中'}).waitFor();
    await install({strategy:'restore',history:{'claude sonnet':'medium'}});
    await pick(1,1);
    await host.getByRole('status').filter({hasText:'已读取 2 个模型'}).waitFor();
    await pick(1,3);
    await host.getByRole('status').filter({hasText:'Claude Sonnet · 中'}).waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-testid=thinking-selector-trigger]').textContent==='Medium');
    assert.equal(await model.textContent(),'Claude Sonnet');

    // The level may look right while a concurrent host update changed the model.
    await page.evaluate(() => {
      document.querySelector('#levels').addEventListener('click',()=>{
        document.querySelector('[data-testid=model-selector-trigger]').textContent='Unexpected';
      },{once:true});
    });
    await pick(1,2);
    await host.getByRole('status').filter({hasText:'未确认模型或档位'}).waitFor();
    await model.evaluate(button=>button.replaceWith(button.cloneNode(true)));
    await open();
    await page.keyboard.press('1');
    assert.equal(await rows.count(),1,'replaced host controls invalidate the previous sample');
    await release();

    // The grouped picker links its portal via aria-labelledby, not aria-controls.
    await page.evaluate(()=>{
      const trigger=document.querySelector('[data-testid=model-selector-trigger]');
      trigger.id='group-trigger';
      trigger.removeAttribute('aria-controls');
      trigger.dataset.modelLabel='Test Neon High';
      trigger.setAttribute('aria-expanded','false');
      document.querySelector('[data-testid=thinking-selector-trigger]').hidden=true;
      const popup=document.querySelector('#models');
      popup.setAttribute('aria-labelledby',trigger.id);
      popup.innerHTML='<div role="menuitem" data-testid="model-selector-view-usage">查看用量</div>';
      trigger.onclick=()=>{
        popup.hidden=!popup.hidden;
        trigger.setAttribute('aria-expanded',String(!popup.hidden));
        popup.querySelector('[role=menu]')?.remove();
      };
      popup.onclick=null;
      for(const name of ['Test Neon','Test Carbon','Test Hydrogen','A','B','C']) {
        const row=document.createElement('div');
        row.tabIndex=-1;
        row.role='menuitem';
        row.id='row-'+popup.children.length;
        row.dataset.testid='model-selector-effort-group-row';
        row.dataset.modelBase=name;
        row.textContent=name+' 新';
        row.onkeydown=e=>{
          if(e.key!=='ArrowRight')return;
          popup.querySelector('[role=menu]')?.remove();
          const sub=document.createElement('div');
          sub.role='menu';
          sub.setAttribute('aria-labelledby',row.id);
          row.setAttribute('aria-expanded','true');
          row.append(sub);
          for(const [cn,en] of [['低','Low'],['中','Medium'],['极高','XHigh']]){
            const option=document.createElement('div');
            option.role='menuitemradio';
            option.textContent=cn;
            option.onclick=()=>{trigger.dataset.modelLabel=name+' '+en;trigger.click()};
            sub.append(option);
          }
        };
        popup.append(row);
      }
    });
    await install({strategy:'pair'});
    // Use the same host fixture at all four corners and side midpoints.
    for (const [x,y] of [[4,4],[796,4],[4,596],[796,596],[400,4],[400,596],[4,300],[796,300]]) {
      await open(x,y);
      const bounds = await ring.boundingBox();
      assert.equal(bounds.x+38,x);
      assert.equal(bounds.y+38,y);
      const roots = host.locator('.mark');
      assert.ok(await roots.evaluateAll(nodes=>nodes.every(node=>{
        const r=node.getBoundingClientRect();
        return r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight;
      })));
      await host.locator('[data-category="0"]').hover();
      const target=panel.locator('.model').nth(1);
      await target.waitFor();
      const rect=await target.boundingBox();
      await page.mouse.move(rect.x+32,rect.y+10,{steps:12});
      await target.locator('[data-level]').first().waitFor();
      assert.equal(await panel.locator('b').textContent(),'模型');
      assert.ok(await panel.evaluate(node=>{
        const r=node.getBoundingClientRect();
        return r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight;
      }));
      if(process.env.CATSTELLA_TEST_SCREENSHOTS && ((x===796 && y===4) || (x===400 && y===4)))
        await page.screenshot({path:path.join(process.env.CATSTELLA_TEST_SCREENSHOTS,x===400?'mark-top.png':'mark-corner.png')});
      await page.keyboard.press('Escape');
      await release();
      assert.equal(await model.getAttribute('aria-expanded'),'false');
    }
    await page.setViewportSize({width:328,height:597});
    await open(164,150);
    const models=host.locator('[data-category="0"]');
    const prompts=host.locator('[data-category="2"]');
    await models.hover();
    await panel.locator('.model').first().waitFor();
    const below=await panel.boundingBox();
    assert.ok(below.y>245 && below.y+below.height<=590);
    await page.mouse.move(164,150,{steps:6});
    await page.mouse.move(164,230,{steps:5});
    assert.equal(await panel.locator('b').textContent(),'模型');
    await page.mouse.move(130,below.y+92,{steps:7});
    assert.equal(await panel.locator('b').textContent(),'模型');
    if (process.env.CATSTELLA_TEST_SCREENSHOTS)
      await page.screenshot({path:path.join(process.env.CATSTELLA_TEST_SCREENSHOTS,'edge-path.png')});
    // Hold the deadline still so this test doesn't depend on CPU load.
    await page.evaluate(()=>{
      const timeout = window.setTimeout;
      window.pendingChanges = [];
      window.setTimeout = (fn,ms,...args) => {
        if(ms !== 105) return timeout(fn,ms,...args);
        window.pendingChanges.push(fn);
        return -1;
      };
      window.endHold = () => { window.setTimeout = timeout; };
    });
    await prompts.hover();
    await page.mouse.move(165,231);
    await page.mouse.move(163,230);
    assert.equal(await panel.locator('b').textContent(),'模型');
    assert.equal(await page.evaluate(()=>pendingChanges.length),1,'pixel jitter must not restart the timer');
    await page.evaluate(()=>{ endHold(); pendingChanges[0](); });
    await panel.locator('b').filter({hasText:'提示词'}).waitFor();
    await page.keyboard.press('Escape');
    await release();
    await page.setViewportSize({width:800,height:600});
    await open();
    await page.mouse.move(400,208);
    const first = panel.locator('.model').first();
    await first.waitFor();
    assert.doesNotMatch(await panel.textContent(),/查看用量/);
    const pos = await panel.boundingBox();
    await page.mouse.wheel(0,110);
    await panel.locator('.name').getByText('C',{exact:true}).waitFor();
    assert.deepEqual(await panel.boundingBox(),pos);
    await page.keyboard.press('Escape');
    await release();
    assert.equal(await model.getAttribute('aria-expanded'),'false');
    assert.equal(await model.getAttribute('data-model-label'),'Test Neon High');
    await open();
    await page.keyboard.press('1');
    await panel.locator('.model').nth(1).hover();
    const chip=panel.locator('.model').nth(1).getByText('极高',{exact:true});
    await chip.hover();
    assert.equal(await model.getAttribute('data-model-label'),'Test Neon High');
    if (process.env.CATSTELLA_TEST_SCREENSHOTS)
      await page.screenshot({path:path.join(process.env.CATSTELLA_TEST_SCREENSHOTS,'wheel-level.png')});
    await release();
    await host.getByRole('status').filter({hasText:'Test Carbon · 极高'}).waitFor();
    assert.equal(await model.getAttribute('data-model-label'),'Test Carbon XHigh');
    await open();
    await page.keyboard.press('1');
    await page.keyboard.press('2');
    await first.locator('[data-level]').first().waitFor();
    await page.keyboard.press('ArrowRight');
    await release();
    await host.getByRole('status').filter({hasText:'Test Neon · 低'}).waitFor();
    assert.equal(await page.locator('[data-catstella-probe]').count(),0);

    await install({autoSend:true});
    await editor.fill('已有草稿');
    await pick(2,1);
    assert.match(await editor.inputValue(),/已有草稿/);
    assert.deepEqual(await page.evaluate(()=>window.sent),[]);
    await editor.fill('');
    await pick(2,1);
    await page.waitForFunction(()=>window.sent.length===1);
    assert.deepEqual(await page.evaluate(()=>window.sent),['/plan']);

    await install({autoSend:false});
    const editable = await page.evaluateHandle(() => {
      const text = document.createElement('div');
      text.contentEditable = 'true';
      text.id = 'rich-editor';
      text.textContent = 'BeforeAfter';
      document.querySelector('textarea').replaceWith(text);
      text.focus();
      const range = new Range();
      range.setStart(text.firstChild,4);
      range.setEnd(text.firstChild,6);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      return text;
    });
    await pick(3,1);
    assert.match(await editable.evaluate(node=>node.innerText),/^Before\s+只插入这段文字。\s+After$/);
    await editable.dispose();

    await page.clock.install();
    await page.evaluate(()=>window.__catstellaPieMenu.poll());
    await page.clock.fastForward(14001);
    assert.equal(await host.count(),0);
    assert.equal(await page.evaluate(()=>!!window.__catstellaPieMenu),false);
    await page.mouse.move(405,301);
    await page.keyboard.press('Alt+q');
    assert.equal(await host.count(),0,'lease cleanup removed the global shortcut');
    assert.deepEqual(errors,[]);
  } finally {
    await page.close();
  }
};
