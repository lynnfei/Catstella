const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const raw = fs.readFileSync(path.join(__dirname, '../src-tauri/src/pie-menu-host.js'), 'utf8');
const {cardLayout, panelPosition, inCorridor, modelInfo, thinkingFor, insertAt, shortcutAllowed} =
  vm.runInNewContext('(' + raw + ')(null)');

test('marking cards keep the cardinal pattern and clear the 38px origin at every edge', () => {
  const centre=cardLayout(400,300,800,600);
  assert.equal(centre.mode,'cross');
  assert.deepEqual(Array.from(centre.cards.slice(0,4),r=>[r.left+50,r.top+21]),
    [[400,220],[500,300],[400,380],[300,300]]);
  for (const [width,height] of [[800,600],[328,597],[380,240],[300,500],[1366,768]]) {
    for (const x of [1,45,width/2,width-45,width-1]) for (const y of [1,36,height/2,height-36,height-1]) {
      const layout=cardLayout(x,y,width,height);
      for (const c of layout.cards) {
        assert.ok(c.left>=8 && c.top>=8 && c.left+c.width<=width-8 && c.top+c.height<=height-8);
        const distance=Math.hypot(Math.max(c.left-x,x-c.left-c.width,0),Math.max(c.top-y,y-c.top-c.height,0));
        assert.ok(distance>=38,JSON.stringify({x,y,width,height,c}));
      }
      for(let i=0;i<4;i++){
        const q=panelPosition(layout,i,width,height,Math.min(346,width-16),300);
        assert.ok(q.left>=8 && q.top>=8 && q.left+q.width<=width-8 && q.top+q.height<=height-8);
      }
    }
  }
});

test('the path to either end of the panel is protected even through the origin', () => {
  const box={left:8,right:320,top:270,bottom:590}, anchor={x:164,y:70};
  for(const x of [10,164,318]) for(let i=1;i<=10;i++){
    assert.equal(inCorridor({x:164+(x-164)*i/10,y:70+200*i/10},anchor,box),true);
  }
  assert.equal(inCorridor({x:260,y:80},anchor,box),false);
});

test('all model strategies use exact matches or deterministic closest available levels', () => {
  const history = {'claude sonnet':'low'};
  const levels = ['low','medium','very-high'];
  assert.equal(thinkingFor('pair','very-high','medium','Claude Sonnet',history,levels),'very-high');
  assert.equal(thinkingFor('keep','low','high','Claude Sonnet',history,levels),'medium');
  assert.equal(thinkingFor('restore',null,'high','Claude Sonnet',history,levels),'low');
  assert.equal(thinkingFor('restore',null,'high','Gemini',history,levels),'medium');
  assert.equal(thinkingFor('restore',null,null,'Gemini',history,['high','auto']),null);
  assert.equal(thinkingFor('pair','high','medium','Gemini',history,['low','medium']),null);
  assert.equal(thinkingFor('keep',null,null,'Gemini',history,['low','medium']),null);
  assert.equal(thinkingFor('keep',null,'high','Claude Sonnet',history,[]),null);
  const parsed = modelInfo('Model, current: Claude Sonnet 4.6 (Extra High). Applies to /btw and later messages');
  assert.equal(parsed.model,'Claude Sonnet 4.6');
  assert.equal(parsed.thinking,'very-high');
});

test('safe insertion preserves text on both sides and supports empty or single-line fields', () => {
  assert.equal(insertAt('draft now',5,'/plan').text,'\n/plan\n');
  assert.equal(insertAt('draft\n',6,'/btw').text,'/btw');
  assert.equal(insertAt('draft',10,'/btw',false).text,' /btw');
  assert.equal(insertAt('',0,'/plan').text,'/plan');
});

test('repeat, IME, AltGraph and other modifiers are rejected', () => {
  const key={code:'KeyQ',altKey:true};
  assert.equal(shortcutAllowed(key,'KeyQ',false),true);
  for (const change of [{repeat:true},{isComposing:true},{keyCode:229},{ctrlKey:true},{shiftKey:true},
    {metaKey:true},{altKey:false},{getModifierState:()=>true}]) {
    assert.equal(shortcutAllowed({...key,...change},'KeyQ',false),false);
  }
  assert.equal(shortcutAllowed(key,'KeyQ',true),false);
});
