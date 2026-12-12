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
    const ring = host.locator('svg');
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
    assert.deepEqual(box,{x:240,y:140,width:320,height:320});
    await page.mouse.move(500,300);
    await panel.waitFor();
    assert.deepEqual(await ring.boundingBox(),box);
    assert.equal(await ring.locator('.slice').count(),4);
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
    assert.deepEqual(await ring.boundingBox(),{x:-150,y:-150,width:320,height:320});
    await page.mouse.move(100,10);
    const edge = await panel.boundingBox();
    assert.ok(edge.x>=0 && edge.y>=0 && edge.x+edge.width<=800 && edge.y+edge.height<=600);
    await page.mouse.wheel(0,100);
    await page.keyboard.press('1');
    await release();
    assert.match(await editor.inputValue(),/\/seventh/);

    await install({shortcut:'KeyG'});
    await editor.fill('');
    await pick(3,1,'g');
    assert.equal(await editor.inputValue(),'只插入这段文字。');
    await pick(4,3,'g');
    const pending = await page.evaluate(()=>window.__catstellaPieMenu.poll());
    assert.deepEqual(pending.actions,['quota']);
    assert.deepEqual((await page.evaluate(()=>window.__catstellaPieMenu.poll())).actions,[]);

    await pick(1,1,'g');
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
    await install({strategy:'restore',history:{'claude sonnet':'medium'}});
    await pick(1,1);
    await host.getByRole('status').filter({hasText:'已读取 2 个模型'}).waitFor();
    await pick(1,3);
    await host.getByRole('status').filter({hasText:'Claude Sonnet · 中'}).waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-testid=thinking-selector-trigger]').textContent==='Medium');
    assert.equal(await model.textContent(),'Claude Sonnet');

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
