const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const raw = fs.readFileSync(path.join(__dirname, '../src-tauri/src/pie-menu-host.js'), 'utf8');
const {hit, sector, panelPosition, inCorridor, modelInfo, thinkingFor, insertAt, shortcutAllowed} =
  vm.runInNewContext('(' + raw + ')(null)');

test('fixed circle separates cardinal sectors, annulus and the 38 px neutral zone', () => {
  assert.deepEqual([[0,-90],[90,0],[0,90],[-90,0]].map(([x,y])=>hit(x,y)), [0,1,2,3]);
  assert.equal(hit(38,0), -1);
  assert.equal(hit(38.01,0), 1);
  assert.equal(hit(160,0), 1);
  assert.equal(hit(160.01,0), -1);
  for (let i=0;i<4;i++) assert.match(sector(i), / A160 160 0 0 1 /);
});

test('subpanel stays inside corners and narrow views and has a noncommitting corridor', () => {
  for (const [x,y] of [[2,2],[378,2],[2,238],[378,238]]) {
    for (let category=0;category<4;category++) {
      const {left,top} = panelPosition(x,y,category,380,240,224,205);
      assert.ok(left >= 8 && left + 224 <= 372 && top >= 8 && top + 205 <= 232);
    }
  }
  assert.equal(inCorridor({x:140,y:40},{x:100,y:40},{left:180,right:300,top:20,bottom:100}),true);
  assert.equal(inCorridor({x:140,y:100},{x:100,y:40},{left:180,right:300,top:20,bottom:100}),false);
});

test('all model strategies use exact matches or deterministic closest available levels', () => {
  const history = {'claude sonnet':'low'};
  const levels = ['low','medium','very-high'];
  assert.equal(thinkingFor('pair','very-high','medium','Claude Sonnet',history,levels),'very-high');
  assert.equal(thinkingFor('keep','low','high','Claude Sonnet',history,levels),'medium');
  assert.equal(thinkingFor('restore',null,'high','Claude Sonnet',history,levels),'low');
  assert.equal(thinkingFor('restore',null,'high','Gemini',history,levels),'medium');
  assert.equal(thinkingFor('restore',null,null,'Gemini',history,['high','auto']),'auto');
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
