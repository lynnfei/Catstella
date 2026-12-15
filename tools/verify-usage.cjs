const assert = require('node:assert/strict');
const path = require('node:path');

const capture = async (page, name) => {
  if (process.env.CATSTELLA_TEST_SCREENSHOTS) {
    await page.screenshot({ path: path.join(process.env.CATSTELLA_TEST_SCREENSHOTS, name + '.png'), animations: 'disabled' });
  }
};

// Compare both real layouts against the same session and quota readings.
async function compareUsage(page,card) {
  const variants = [
    ['A', '双轨 · 默认', '上轨 5 小时，下轨 1 周'],
    ['B', '双轨 · 悬停', '移到周额度时下轨加粗，单步明细按需显示'],
    ['C', '双环', '外环 5 小时，内环 1 周']
  ];
  await page.evaluate(() => {
    window.beforeComparison = {quotaWindows:fixture.quotaWindows,quotaForecast:fixture.quotaForecast};
    publish({quotaWindows:{...fixture.quotaWindows,gemini:{...fixture.quotaWindows.gemini,fiveHour:89}},
      quotaForecast:{gemini:{...fixture.quotaForecast.gemini,fiveHour:null}}});
  });
  await card.getByText('89%',{exact:true}).waitFor();
  const images = [await card.screenshot({animations:'disabled'})];
  await card.locator('#sq-tip-row-1w .quota-tooltip__bar').hover();
  await page.waitForTimeout(220);
  images.push(await card.screenshot({animations:'disabled'}));
  await card.locator('.usage-shape').click();
  await checkCard(page);
  images.push(await card.screenshot({animations:'disabled'}));
  await card.locator('.usage-shape').click();
  await page.evaluate(()=>publish(window.beforeComparison));
  const sheet = await page.context().browser().newPage();
  try {
    await sheet.setViewportSize({width:1110,height:570});
    await sheet.setContent('<style>body{display:flex;gap:24px;margin:30px;background:#f1eef5;color:#2b2339;font:14px Segoe UI,Microsoft YaHei UI,sans-serif}section{width:334px}h2{font-size:20px;margin:0}em{font-style:normal;color:#8357cf;margin-right:10px}p{color:#736880;margin:6px 0 18px}img{border-radius:17px;box-shadow:0 4px 16px #24173516}</style>');
    for (const [id,title,caption] of variants) {
        const png = images.shift();
        await sheet.evaluate(([id,title,caption,src])=>{
          const section=document.createElement('section');
          section.innerHTML='<h2><em></em></h2><p></p><img>';
          section.querySelector('em').textContent=id;
          section.querySelector('h2').append(title);
          section.querySelector('p').textContent=caption;
          section.querySelector('img').src=src;
          document.body.append(section);
          return section.querySelector('img').decode();
        },[id,title,caption,'data:image/png;base64,'+png.toString('base64')]);
    }
    await capture(sheet,'usage-options');
  } finally { await sheet.close(); await page.bringToFront(); }
}

async function seed(page) {
  await page.evaluate(() => {
    const now = Date.now();
    window.sessionReads = 0;
    const sample = {
      settings: { ...fixture.settings, reducedMotion: false, sideQuotaSource:'agy', usagePopup: 'compact', bubbleOn: false },
      sourceOnline: true,
      ledger: {
        revision: 1, todaySteps: 45, todayTokens: { prompt: 32100, cache: 86000, output: 9760, total: 127860 },
        activityBuckets: Array.from({length: 24}, (_, i) => [now - i * 3600000, i % 7])
      },
      quotaWindows: { online: true, modelInfo: { modelName: 'Gemini 4 Neon Applies to /btw and messages sent after this turn', thinking: 'XHigh' },
        gemini: { fiveHour: 0, weekly: 74, fiveHourReset:'2 小时后重置',weeklyReset:'2 天后重置' } },
      quotaForecast: { gemini: {
        fiveHour: { remaining: 0, observedAt: now, resetAt: now + 7200000 },
        weekly: { remaining: 74, rate: 0.3, observedAt: now, resetAt: now + 190800000, etaAt: now + 260000000 }
      } },
      webCompanion: { online: false }
    };
    const steps = Array.from({length: 24}, (_, i) => {
      const input = i * 456 + (i % 4) * 1920;
      const cache = 9100 + (i % 5) * 390;
      const output = 400 + (i % 2) * 186;
      return { index: 1 + i, at: now - (23 - i) * 60000, tokens: { input, cache, output, total: input + cache + output } };
    });
    const sum = key => steps.reduce((n,s) => n + s.tokens[key], 0);
    window.entries = [
      { key: 'aabbcc', count: 24, last: now, steps, tokens: {input: sum('input'), cache: sum('cache'), output: sum('output'), total: sum('total')} },
      { key: 'ccddff', count: 1, last: now - 86400000, steps: [{ index: 4, at: now - 86400000,
        tokens: {input: 0, cache: null, output: 123, total: null} }], tokens: {input: 0, cache: null, output: 123, total: null} }
    ];
    window.widgetApi.usageSessions = async () => {
      sessionReads++;
      return {items:structuredClone(entries),revision:fixture.ledger.revision};
    };
    publish(sample);
  });
}

async function checkCard(page, whole = true) {
  const report = await page.locator('#side-widget-tooltip').evaluate(el => {
    const rect = el.getBoundingClientRect();
    const trigger = document.getElementById('side-widget-trigger')?.getBoundingClientRect();
    return {
      overflow: [el,...el.querySelectorAll('.usage-line,.quota-tooltip__row,.usage-legend,.usage-parts')]
        .filter(e => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map(e=>e.className),
      clipped: el.scrollHeight > el.clientHeight + 1,
      text: el.innerText,
      visible: rect.top >= 0 && rect.left >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
      covers: !!trigger && rect.bottom > trigger.top && rect.top < trigger.bottom && rect.right > trigger.left && rect.left < trigger.right
    };
  });
  assert.deepEqual(report.overflow, []);
  if (whole) assert.equal(report.clipped, false, 'entire view fits without scrolling');
  assert.equal(report.visible,true);
  assert.equal(report.covers,false,'must not cover the trigger');
  assert.doesNotMatch(report.text, /NaN|undefined|Infinity|Applies to|\/btw/i);
}

// Exercise the actual settings channel, including keyboard activation and a disabled gauge.
exports.preview = async page => {
  const text = selector => page.locator(selector).innerText();
  await seed(page);
  assert.equal(await page.locator('#openUsage').count(),0);
  const pet = page.locator('#hudPetView:not([inert])');
  const card = page.locator('#hud-viewport #popupPreview:not([inert]) .quota-tooltip');
  await pet.waitFor();
  assert.equal(await page.locator('#popupMount').locator('*').count(),0);
  await page.locator('[data-popup=compact]').click();
  await card.waitFor();
  assert.equal(await pet.count(),0);
  assert.equal(await page.locator('.popup-settings .quota-tooltip').count(),0);
  assert.equal(await page.locator('.usage-detail').count(),0);
  assert.match(await text('#popupHint'), /隐藏/);
  assert.equal(await page.evaluate(() => sessionReads),0);
  const frame = () => page.locator('.popup-settings').boundingBox();
  const compactBox = await frame();
  const gauge = await page.locator('.gauge-settings').boundingBox();
  assert.ok(compactBox.x > gauge.x && compactBox.y === gauge.y && compactBox.height < 120, 'compact selector sits beside appearance settings');
  await capture(page,'usage-settings-compact');
  await page.locator('[data-popup=detail]').click();
  await page.locator('.usage-chart button').last().waitFor();
  assert.deepEqual(await frame(), compactBox, 'only the inner preview changes size');
  const strip = page.locator('.metric-strip');
  const beforeScroll = await strip.boundingBox();
  await page.locator('#main-scroll').evaluate(el => { el.scrollTop = 250; });
  assert.deepEqual(await strip.boundingBox(),beforeScroll,'quota summary stays pinned');
  await page.locator('#main-scroll').evaluate(el => { el.scrollTop = 0; });
  assert.equal(await page.locator('[data-popup=detail]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(() => fixture.settings.usagePopup), 'detail');
  assert.equal(await page.locator('.usage-chart button').count(),24);
  assert.match(await text('#sq-tip-model-text'), /Gemini 4 Neon/);
  assert.equal(await page.locator('.usage-summary').isVisible(),true);
  assert.equal(await page.locator('.usage-inspector').isVisible(),false);
  assert.match(await page.locator('.usage-step strong').textContent(), /#24 /);
  assert.equal(await text('#sq-tip-pct-5h'), '0%');
  assert.match(await text('#sq-tip-reset-5h'), /已耗尽/);
  assert.equal(await text('#sq-tip-pct-1w'), '74%');
  assert.match(await page.locator('#sq-tip-reset-1w').getAttribute('title'), /预计可撑至重置/);
  assert.equal(await page.locator('.usage-activity i').count(),24);
  await checkCard(page);
  await capture(page,'usage-settings');
  const bars = card.locator('.quota-tooltip__bar');
  const h = async () => (await card.boundingBox()).height;
  const height = await h();
  for (const index of [0,1]) {
    await bars.nth(index).hover();
    await page.waitForTimeout(200);
    assert.ok((await bars.nth(index).boundingBox()).height > (await bars.nth(1-index).boundingBox()).height);
    assert.ok(Math.abs(await h()-height)<0.1,'rail emphasis must not move the card');
  }
  await card.locator('.usage-shape').click();
  assert.equal(await card.locator('.gauge-ring-fill').evaluate(el=>el.style.strokeDashoffset),'100');
  assert.equal(await card.locator('.gauge-ring-fill-1w').evaluate(el=>el.style.strokeDashoffset),'26');
  await checkCard(page);
  await card.locator('.usage-shape').click();
  await page.locator('.usage-chart button').last().press('ArrowLeft');
  assert.equal(await page.locator('.usage-inspector').isVisible(),true);
  assert.match(await text('.usage-step strong'), /#23 /);
  await page.locator('.usage-chart button').first().click();
  await page.mouse.move(0,0);
  await page.evaluate(() => publish({modelActivity:{kind:'model-running'}}));
  assert.equal(await page.evaluate(() => sessionReads),1);
  assert.match(await text('.usage-step strong'), /#1 /);
  await page.locator('[data-session=older]').click();
  assert.equal(await text('.usage-total b'), '—');
  assert.match(await text('.usage-hit'), /—/);
  assert.match(await text('.usage-trend span'), /123/);
  assert.equal(await page.locator('.usage-chart button[data-missing]').count(),1);
  await page.evaluate(() => {
    entries[1].count++;
    publish({ ledger: {...fixture.ledger, revision: 2} });
  });
  await page.waitForFunction(() => document.querySelector('.usage-count').textContent === '2 步');
  assert.equal(await text('.usage-label'),'历史会话');
  await page.locator('[data-session=newer]').click();
  await page.locator('#mode').click();
  await page.setViewportSize({width:980, height:680});
  await checkCard(page);
  await capture(page,'usage-settings-narrow');
  await page.setViewportSize({width:880, height:600});
  await page.evaluate(() => publish({webCompanion:{online:true,quota:{fiveHourRemainingPct:84,weeklyRemainingPct:79}}}));
  await capture(page,'usage-settings-minimum');
  await checkCard(page);
  assert.ok(await page.evaluate(() => {
    const model = document.querySelector('#hModel'), status = document.querySelector('#dockTxt');
    const row = document.querySelector('.head'), actions = document.querySelector('.head-right');
    const oldModel = model.textContent, oldStatus = status.textContent;
    model.textContent = 'Gemini 4 Neon • Extended Context • Medium '.repeat(3);
    status.textContent = '已撤回本次打开设置后的改动';
    const bounds = model.parentNode.getBoundingClientRect(), tools = actions.getBoundingClientRect();
    const fits = bounds.right <= tools.left && tools.top < bounds.bottom && tools.bottom > bounds.top &&
      row.scrollWidth <= row.clientWidth + 1 && model.scrollWidth > model.clientWidth;
    model.textContent = oldModel;
    status.textContent = oldStatus;
    return fits;
  }), 'long model and status stay on the first line with Undo');
  await page.evaluate(() => publish({webCompanion:{online:false}}));
  await page.setViewportSize({width:1200, height:840});
  await page.locator('#mode').click();
  await page.evaluate(() => {
    entries.length = 0;
    publish({settings:{...fixture.settings,reducedMotion:true},quotaWindows:{...fixture.quotaWindows,stale:true},
      ledger:{...fixture.ledger,revision:3}});
  });
  await page.locator('.usage-empty').waitFor();
  assert.equal(await text('#sq-tip-pct-5h'),'—');
  assert.equal(await text('#sq-tip-pct-1w'),'—');
  assert.equal(await page.evaluate(() => sessionReads),3);
  await checkCard(page);
  await page.locator('[data-popup=compact]').press('Enter');
  await page.locator('[data-popup=compact][aria-pressed=true]').waitFor();
  assert.equal(await page.evaluate(() => fixture.settings.usagePopup), 'compact');
  assert.equal(await page.locator('.usage-detail').count(),0);
  assert.equal(await page.evaluate(() => commands.some(cmd => cmd.startsWith('usage-'))),false);
  await page.locator('#returnPet').click();
  await pet.waitFor();
  await page.locator('#popupMount .quota-tooltip').waitFor({state:'detached'});
  await page.locator('[data-popup=compact]').press('Enter');
  await card.waitFor();
  assert.equal(await page.locator('#popupPreview').evaluate(el=>el.getAnimations().length),0);
  await page.locator('#sqOpacity').focus();
  await pet.waitFor();
  await page.evaluate(() => publish({settings:{...fixture.settings,reducedMotion:false}}));
  await page.locator('[data-popup=compact]').click();
  await card.waitFor();
  await page.locator('#sqCards button').first().dispatchEvent('pointerdown');
  await pet.waitFor();
  await page.locator('[data-popup=compact]').click();
  await card.waitFor();
  await page.keyboard.press('Escape');
  await pet.waitFor();
  await page.locator('[data-popup=compact]').click();
  await card.waitFor();
  await page.locator('#side-nav [data-p=pet]').click();
  await pet.waitFor();
  await page.locator('#side-nav [data-p=quota]').click();
  await page.locator('#popupMount .quota-tooltip').waitFor({state:'detached'});
  assert.equal(await card.count(),0,'a return to the channel keeps the pet visible');
};

exports.pet = async page => {
  page.setDefaultTimeout(5500);
  await page.setViewportSize({width:360, height:604});
  await page.waitForFunction(() => document.querySelector('.agy-frame--idle').naturalWidth > 0 && document.querySelector('#mascot').dataset.artReady === 'true');
  await seed(page);
  const trigger = page.locator('#side-widget-trigger');
  const card = page.locator('#side-widget-tooltip');
  const hover = async () => {
    await trigger.hover();
    await page.locator('#side-widget-tooltip[data-open=true]').waitFor();
  };
  const leave = async () => {
    await page.mouse.move(2,2);
    await page.locator('#side-widget-tooltip[hidden]').waitFor({state:'attached'});
    assert.equal(await page.locator('.usage-detail').count(),0);
  };
  const setting = patch => page.evaluate(s => publish({settings:{...fixture.settings,...s}}),patch);
  await hover();
  assert.equal(await page.evaluate(() => sessionReads),0);
  await capture(page,'usage-hover-compact');
  await leave();
  await setting({usagePopup:'detail'});
  await trigger.focus();
  assert.equal(await page.locator('.usage-detail').count(),0,'focus alone stays compact');
  await trigger.evaluate(e => e.blur());
  await hover();
  await page.locator('.usage-chart button').last().waitFor();
  await card.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await checkCard(page);
  await capture(page,'usage-hover');
  if (process.env.CATSTELLA_TEST_SCREENSHOTS) await compareUsage(page,card);
  await page.locator('.usage-chart button').first().hover();
  await page.waitForTimeout(240);
  assert.equal(await card.getAttribute('data-open'),'true','moving onto a step keeps the hover card open');
  assert.match(await page.locator('.usage-step strong').innerText(), /#1 /);
  await leave();
  await hover();
  await page.keyboard.press('Escape');
  await page.locator('#side-widget-tooltip[data-open=false]').waitFor({state:'attached'});
  await trigger.hover({position:{x:12,y:30}});
  assert.equal(await card.getAttribute('data-open'),'false','Esc holds until pointer leaves');
  await leave();
  await hover();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await card.isVisible(),false);
  await leave();
  await hover();
  await setting({usagePopup:'compact'});
  assert.equal(await page.locator('.usage-detail').count(),0);
  await setting({usagePopup:'detail'});
  await page.locator('.usage-record').waitFor();
  await trigger.click();
  await page.locator('#bubble[data-open=true]').waitFor();
  assert.equal(await card.isVisible(),false);
  assert.equal(await page.locator('.usage-detail').count(),0);
  assert.equal(await page.locator('#percent').textContent(),'0%');
  assert.equal(await page.evaluate(() => commands.some(cmd => cmd.startsWith('usage-'))),false);
  await page.waitForFunction(() => document.getElementById('close').getBoundingClientRect().top > 0);
  await capture(page,'usage-click');
  await page.mouse.move(0,0);
  await page.locator('#close').click();
  await page.setViewportSize({width:300,height:360});
  await setting({sideQuotaVariant:'ring',scale:140,reducedMotion:true});
  await hover();
  await page.locator('.usage-record').waitFor();
  await checkCard(page,false);
  await leave();
  await page.setViewportSize({width:360,height:524});
  await setting({sideQuotaVariant:'bar',sideQuotaSource:'web',sideQuotaMode:'used'});
  await page.evaluate(() => {
    localStorage.setItem('catstella_hud_mode','dark');
    publish({webCompanion:{online:true,quota:{fiveHourRemainingPct:68,weeklyRemainingPct:91,lastModel:'Web'}}});
  });
  await hover();
  await page.locator('.usage-record').waitFor();
  assert.equal(await page.locator('#sq-tip-pct-5h').textContent(),'32%');
  assert.match(await page.locator('.usage-other').textContent(), /Antigravity/);
  assert.equal(await card.getAttribute('data-mode'),'dark');
  await checkCard(page);
  await capture(page,'usage-hover-web-dark');
  await page.evaluate(() => publish({visibility:{visible:false}}));
  assert.equal(await card.isVisible(),false);
  await page.evaluate(() => publish({visibility:{visible:true}}));
  await leave();
  await hover();
  await setting({clickThrough:true});
  assert.equal(await card.isVisible(),false);
  await leave();
  await setting({clickThrough:false,sideQuotaSource:'agy'});
  await page.evaluate(() => {
    widgetApi.usageSessions = () => new Promise(resolve => { window.resolveLater = resolve; });
  });
  await hover();
  await page.waitForFunction(() => !!window.resolveLater);
  await leave();
  await page.evaluate(() => resolveLater({revision:1,items:entries}));
  assert.equal(await page.locator('.usage-record').count(),0,'no late DOM recreation after close');
};
