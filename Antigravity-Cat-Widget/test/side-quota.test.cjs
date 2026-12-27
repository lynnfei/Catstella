const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeSidePlacement,
  computeTooltipPlacement,
  resolveSideQuotaMetrics,
  resolveGaugeAppearance,
  toDisplayPercent,
  levelForPercent,
  worstLevel
} = require('../src/renderer/side-quota.js');
const { tokens, cacheShare, hourly, forecast, weeklyPace, quotaAdvice } = require('../../src-tauri/settings-hud/usage-metrics.js');

test('the hover card stays inside the window without covering the gauge at either edge', () => {
  for (const [width, height] of [[360, 524], [360, 604], [300, 360], [440, 744]]) {
    for (const [gw, gh] of [[40,94], [60,60], [23,110]]) {
      for (const x of [4, width/2, width-gw-4]) {
        for (const y of [8, (height-gh)/2, height-gh-8]) {
          for (const size of [264,334]) {
            const card = Math.min(width-16, size);
            const p = computeTooltipPlacement({width,height}, {x,y,side:x < width/2 ? 'left':'right', widget:{width:gw,height:gh}}, card);
            assert.ok(p.x >= 8 && p.x + card <= width-8);
            assert.ok(p.room > 0 && p.room <= height-16);
            if (p.side === 'top') assert.ok(height-p.anchor < y && height-p.anchor-p.room >= 8);
            else if (p.side === 'bottom') assert.ok(p.anchor > y+gh && p.anchor+p.room <= height-8);
            else assert.ok(p.x+card < x || p.x > x+gw);
          }
        }
      }
    }
  }
});

test('usage labels keep a measured zero separate from missing or unsafe totals', () => {
  for (const missing of [null, undefined, -1, 0.1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(tokens(missing), '—');
    assert.equal(cacheShare(0, missing), '—');
  }
  assert.equal(tokens(0), '0');
  assert.equal(tokens(1250), '1.25k');
  assert.equal(tokens(48340000), '48.34M');
  assert.equal(cacheShare(0, 0), '—');
  assert.equal(cacheShare(20, 0), '0%');
  assert.equal(cacheShare(0, 20), '100%');
  assert.equal(cacheShare(2, 6), '75%');
});

test('both usage views stop forecasting after reset, stale or manual samples', () => {
  const now = 2_000_000;
  const sample = {remaining: 62, observedAt: now, resetAt: now + 60000, rate: 1.2, etaAt: now + 120000};
  assert.equal(forecast(null, now).detail, '采样中');
  assert.match(forecast(sample, now).detail, /预计可撑至重置/);
  assert.match(forecast({...sample, remaining:0}, now).detail, /额度已耗尽/);
  assert.match(forecast({...sample, rate:0}, now).detail, /未见消耗/);
  assert.equal(forecast(sample, sample.resetAt).remaining, null);
  assert.equal(forecast({...sample, observedAt:now-300001}, now).remaining, null);
  assert.equal(forecast(sample, now, true).remaining, null);
  const at = new Date(2026, 11, 12, 0, 0).getTime();
  const bars = hourly([[at - 60000, 3], [at, 0], [at + 900000, 2], [null, 5], [at, -1], false]);
  assert.equal(bars.length, 24);
  assert.equal(bars[0], 2);
  assert.equal(bars[23], 3);
  assert.equal(bars.reduce((a,b) => a+b), 5);
});

test('weeklyPace marks uniform 7-day reference, suppresses early <6h, and rejects untrusted resets', () => {
  const DAY = 86_400_000;
  const now = Date.parse('2026-12-24T12:00:00Z');
  // Halfway through 7-day cycle (3.5d left => expected 50% remaining); 35% left => -15% fast
  const halfReset = new Date(now + 3.5 * DAY).toISOString();
  const fast = weeklyPace(35, halfReset, now);
  assert.equal(fast.status, 'fast');
  assert.equal(Math.round(fast.expectedPct), 50);
  assert.equal(Math.round(fast.deltaPct), -15);
  assert.match(fast.label, /偏快 -15%/);

  // Surplus (>= +5%) & steady
  assert.equal(weeklyPace(62, halfReset, now).status, 'surplus');
  assert.equal(weeklyPace(48, halfReset, now).status, 'steady');
  assert.equal(weeklyPace(100, halfReset, now).status, 'untouched');

  // Early window (<6h elapsed): even heavy burn must NOT trigger overspeed
  const freshReset = new Date(now + 7 * DAY - 2 * 3_600_000).toISOString();
  assert.equal(weeklyPace(70, freshReset, now).status, 'early');

  // Unparseable display string or past reset must return null (no fabricated marker)
  assert.equal(weeklyPace(50, '3 天后重置', now), null);
  assert.equal(weeklyPace(50, new Date(now - 1000).toISOString(), now), null);
  assert.equal(weeklyPace(null, halfReset, now), null);
});

test('toDisplayPercent handles remaining mode vs Web used mode cleanly', () => {
  assert.equal(toDisplayPercent(72, 'remaining'), 72);
  assert.equal(toDisplayPercent(72, 'used'), 28);
  assert.equal(toDisplayPercent(0, 'remaining'), 0);
  assert.equal(toDisplayPercent(0, 'used'), 100);
  assert.equal(toDisplayPercent(100, 'used'), 0);
  assert.equal(toDisplayPercent(null, 'used'), null);
});

test('levelForPercent and worstLevel always derive warning state from remaining headroom', () => {
  assert.equal(levelForPercent(80), 'normal');
  assert.equal(levelForPercent(25), 'low');
  assert.equal(levelForPercent(15), 'critical');
  assert.equal(levelForPercent(0), 'critical');
  assert.equal(worstLevel(85, 8), 'critical');
  assert.equal(worstLevel(null, 25), 'low');
});

test('computeSidePlacement chooses open side near left/right screen dock and keeps widget inside bounds', () => {
  // Docked right inside 360px window -> mascot shifted right (`x: 160`), open space is LEFT
  const rightDock = computeSidePlacement({
    viewport: { width: 360, height: 604 },
    pet: { x: 160, y: 404, scale: 200 },
    variant: 'arc',
    preferredSide: 'right',
    sideDistance: 'normal',
    sideSize: 'md'
  });
  assert.equal(rightDock.side, 'left');
  assert.ok(rightDock.x >= 6 && rightDock.x + rightDock.widget.width <= 160);

  // Docked left inside 360px window -> mascot shifted left (`x: 0`), open space is RIGHT
  const leftDock = computeSidePlacement({
    viewport: { width: 360, height: 604 },
    pet: { x: 0, y: 404, scale: 200 },
    variant: 'ring',
    preferredSide: 'left',
    sideDistance: 'normal',
    sideSize: 'md'
  });
  assert.equal(leftDock.side, 'right');
  assert.ok(leftDock.x >= 200 && leftDock.x + leftDock.widget.width <= 354);
});

test('computeSidePlacement adapts smoothly across fine-tuned distance and size presets', () => {
  const compact = computeSidePlacement({
    viewport: { width: 360, height: 604 },
    pet: { x: 80, y: 404, scale: 200 },
    variant: 'bar',
    preferredSide: 'left',
    sideDistance: 'compact',
    sideSize: 'sm'
  });
  const relaxed = computeSidePlacement({
    viewport: { width: 360, height: 604 },
    pet: { x: 80, y: 404, scale: 200 },
    variant: 'bar',
    preferredSide: 'left',
    sideDistance: 'relaxed',
    sideSize: 'lg'
  });
  assert.equal(compact.side, 'left');
  assert.equal(relaxed.side, 'left');
  assert.ok(compact.widget.width < relaxed.widget.width);
  // Larger gap puts relaxed gauge further left of mascot (smaller x) when room allows
  assert.ok(relaxed.x < compact.x);
});

test('resolveSideQuotaMetrics handles AGY, manual 0%, Web auto fallback, and explicit source selection', () => {
  const manualZero = resolveSideQuotaMetrics({
    settings: { manualQuota: true, manualPercent: 0, manualWeeklyPercent: 40, sideQuotaSource: 'auto' },
    quotaWindows: { gemini: { fiveHour: 80, weekly: 90 } }
  });
  assert.equal(manualZero.source, 'agy');
  assert.equal(manualZero.fiveHour, 0);
  assert.equal(manualZero.weekly, 40);

  const webAuto = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'auto' },
    quotaWindows: {},
    webCompanion: {
      online: true,
      quota: {
        fiveHourRemainingPct: 64,
        weeklyRemainingPct: 88,
        resetHint: '2h 10m',
        weeklyResetHint: '4d'
      }
    }
  });
  assert.equal(webAuto.source, 'web');
  assert.equal(webAuto.sourceBadge, 'Web · 剩余');
  assert.equal(webAuto.fiveHour, 64);
  assert.equal(webAuto.weekly, 88);

  const webForcedUsed = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'web', sideQuotaMode: 'used' },
    quotaWindows: { gemini: { fiveHour: 90, weekly: 95 } },
    webCompanion: {
      online: true,
      quota: {
        fiveHourUsedPct: 35,
        weeklyUsedPct: 12
      }
    }
  });
  assert.equal(webForcedUsed.source, 'web');
  assert.equal(webForcedUsed.sourceBadge, 'Web · 已用');
  assert.equal(webForcedUsed.fiveHour, 65);
  assert.equal(webForcedUsed.weekly, 88);
});

test('MouseRouting notifies onIgnored when cursor exits bounds/hit-zone and onEntered on re-entry', async () => {
  const { MouseRouting } = require('../src/domain/mouse-routing.cjs');
  let cursor = { x: 120, y: 200 };
  let activeInDom = true;
  const events = [];
  const win = {
    id: 1,
    isDestroyed: () => false,
    isVisible: () => true,
    getContentBounds: () => ({ x: 100, y: 100, width: 360, height: 600 }),
    setIgnoreMouseEvents: (val) => events.push(['set', val]),
    webContents: { executeJavaScript: async () => activeInDom }
  };
  const routing = new MouseRouting({
    window: () => win,
    screen: { getCursorScreenPoint: () => cursor },
    clickThrough: () => false,
    dragging: () => false,
    platform: 'win32',
    onIgnored: () => events.push(['ignored']),
    onEntered: (_w, coords) => events.push(['entered', coords.x, coords.y])
  });

  routing.stopped = false;
  await routing.tick();
  clearTimeout(routing.timer);
  assert.deepEqual(events, [['set', false], ['entered', 20, 100]]);

  // Exit straight out of window left edge (no Chromium pointerleave fired).
  events.length = 0;
  cursor = { x: 95, y: 200 };
  await routing.tick();
  clearTimeout(routing.timer);
  assert.deepEqual(events, [['set', true], ['ignored']]);

  // Move onto tooltip across gap and stop.
  events.length = 0;
  cursor = { x: 112, y: 210 };
  activeInDom = true;
  await routing.tick();
  clearTimeout(routing.timer);
  assert.deepEqual(events, [['set', false], ['entered', 12, 110]]);

  // Exit downward onto transparent area inside bounds.
  events.length = 0;
  cursor = { x: 112, y: 250 };
  activeInDom = false;
  await routing.tick();
  routing.stop();
  assert.deepEqual(events, [['set', true], ['ignored']]);
});

test('resolveSideQuotaMetrics reads HostQuotaAdapter fiveHourReset/weeklyReset, argon reset and thinking fields', () => {
  const agySnap = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'agy' },
    quotaWindows: {
      online: true,
      fiveHour: 88,
      weekly: 92,
      fiveHourReset: '2小时5分钟后重置',
      weeklyReset: '4天后重置',
      modelInfo: { modelName: 'Gemini 4 Pro', thinking: 'High' }
    }
  });
  assert.equal(agySnap.source, 'agy');
  assert.equal(agySnap.fiveHour, 88);
  assert.equal(agySnap.weekly, 92);
  assert.equal(agySnap.fiveHourReset, '2小时5分钟后重置');
  assert.equal(agySnap.weeklyReset, '4天后重置');
  assert.equal(agySnap.modelLabel, 'Gemini 4 Pro · High');

  const argonSnap = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'agy' },
    quotaWindows: {
      online: true,
      fiveHour: 85,
      weekly: 70,
      fiveHourReset: '1小时后重置',
      argon: { weekly: 12, weeklyReset: '6天20小时后重置' },
      modelInfo: { modelName: 'Gemini 4 Argon', thinking: '默认' }
    }
  });
  assert.equal(argonSnap.fiveHour, 85);
  assert.equal(argonSnap.weekly, 12);
  assert.equal(argonSnap.fiveHourReset, '1小时后重置');
  assert.equal(argonSnap.weeklyReset, '6天20小时后重置');
  assert.equal(argonSnap.modelLabel, 'Gemini 4 Argon');
  assert.equal(argonSnap.orchestrator, false);
});

test('resolveSideQuotaMetrics strips Orchestrator prefix and exposes orchestrator flag cleanly', () => {
  const structured = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'agy' },
    quotaWindows: {
      online: true,
      fiveHour: 100,
      weekly: 100,
      modelInfo: { modelName: 'Gemini 4 Neon', thinking: 'Extra High', orchestrator: true }
    }
  });
  assert.equal(structured.orchestrator, true);
  assert.equal(structured.modelLabel, 'Gemini 4 Neon · Extra High');

  const legacyUnstripped = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'agy' },
    quotaWindows: {
      online: true,
      fiveHour: 90,
      weekly: 95,
      modelInfo: { modelName: 'Orchestrator Gemini 4 Neon', thinking: 'Extra High' }
    }
  });
  assert.equal(legacyUnstripped.orchestrator, true);
  assert.equal(legacyUnstripped.modelLabel, 'Gemini 4 Neon · Extra High');

  const manualFallback = resolveSideQuotaMetrics({
    settings: { manualQuota: true, manualPercent: 50, manualWeeklyPercent: 75, sideQuotaSource: 'agy' },
    quotaWindows: { modelInfo: { modelName: 'Gemini 4 Neon', thinking: 'Extra High', orchestrator: true } }
  });
  assert.equal(manualFallback.orchestrator, false);

  const webFallback = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'web' },
    quotaWindows: { modelInfo: { modelName: 'Gemini 4 Neon', thinking: 'Extra High', orchestrator: true } },
    webCompanion: { online: true, quota: { fiveHourRemainingPct: 80, weeklyRemainingPct: 90 } }
  });
  assert.equal(webFallback.orchestrator, false);
});

test('resolveSideQuotaMetrics switches source and Orchestrator crest cleanly across foreground contexts', () => {
  const baseQuota = {
    online: true,
    fiveHour: 86,
    weekly: 94,
    modelInfo: { modelName: 'Gemini 4 Neon', thinking: 'Extra High', orchestrator: true }
  };
  const webOnline = {
    online: true,
    quota: { fiveHourRemainingPct: 60, weeklyRemainingPct: 70, resetHint: '12:37', weeklyResetHint: '明天' }
  };

  const onDesktop = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'auto', bubblePage: 'quota' },
    quotaWindows: baseQuota,
    webCompanion: webOnline,
    visibility: { effectiveForeground: 'desktop' }
  });
  assert.equal(onDesktop.source, 'agy');
  assert.equal(onDesktop.orchestrator, false);
  assert.equal(onDesktop.modelOrchestrator, true);

  const onBrowser = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'auto', bubblePage: 'quota' },
    quotaWindows: baseQuota,
    webCompanion: webOnline,
    visibility: { effectiveForeground: 'browser' }
  });
  assert.equal(onBrowser.source, 'web');
  assert.equal(onBrowser.orchestrator, false);
  assert.equal(onBrowser.modelOrchestrator, false);

  const backToHostOrch = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'auto', bubblePage: 'webQuota' },
    quotaWindows: baseQuota,
    webCompanion: webOnline,
    visibility: { effectiveForeground: 'host' }
  });
  assert.equal(backToHostOrch.source, 'agy');
  assert.equal(backToHostOrch.orchestrator, true);
  assert.equal(backToHostOrch.modelOrchestrator, true);

  const backToHostRegular = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'auto', bubblePage: 'webQuota' },
    quotaWindows: { ...baseQuota, modelInfo: { modelName: 'Gemini 4 Pro', thinking: 'High', orchestrator: false } },
    webCompanion: webOnline,
    visibility: { effectiveForeground: 'host' }
  });
  assert.equal(backToHostRegular.source, 'agy');
  assert.equal(backToHostRegular.orchestrator, false);
  assert.equal(backToHostRegular.modelOrchestrator, false);

  const unknownFg = resolveSideQuotaMetrics({
    settings: { manualQuota: false, sideQuotaSource: 'auto' },
    quotaWindows: baseQuota
  });
  assert.equal(unknownFg.source, 'agy');
  assert.equal(unknownFg.orchestrator, true);
});

test('auto follows foreground, never a background heartbeat, bubble or transient AGY gap', () => {
  const webCompanion = { online: true, active: true, quota: { fiveHourRemainingPct: 76 } };
  const quotaWindows = { gemini: { fiveHour: 91, weekly: 8 } };
  const read = (effectiveForeground, q = quotaWindows, sideQuotaSource = 'auto', web = webCompanion) =>
    resolveSideQuotaMetrics({ settings: { sideQuotaSource, bubblePage: 'webQuota' },
      visibility: { effectiveForeground }, quotaWindows: q, webCompanion: web });
  assert.equal(read('browser').fiveHour, 76);
  for (const fg of ['host', 'other', 'desktop', 'unknown']) {
    for (const q of [quotaWindows, {}, { ...quotaWindows, stale: true }, quotaWindows]) {
      const value = read(fg, q);
      assert.equal(value.source, 'agy', fg);
      assert.equal(value.fiveHour, q === quotaWindows ? 91 : null);
    }
  }
  assert.equal(read('other', quotaWindows, 'web').fiveHour, 76);
  assert.equal(read('browser', quotaWindows, 'agy').fiveHour, 91);
  assert.equal(read('browser', quotaWindows, 'auto', { online: false }).source, 'agy');
});

test('resolveGaugeAppearance supports named presets, custom hex gradients, style and opacity clamping', () => {
  const themeDefault = resolveGaugeAppearance({ themePreset: 'pink', palette: 'theme', style: 'glass', opacity: 100 });
  assert.equal(themeDefault.palette, 'theme');
  assert.equal(themeDefault.vars, null);
  assert.equal(themeDefault.opacityAlpha, 1);

  const emerald = resolveGaugeAppearance({ palette: 'emerald', style: 'neon', opacity: 75 });
  assert.equal(emerald.style, 'neon');
  assert.equal(emerald.opacity, 75);
  assert.equal(emerald.opacityAlpha, 0.75);
  assert.equal(emerald.vars['--sq-accent'], '#16a374');

  const custom = resolveGaugeAppearance({ palette: 'custom', color: '#FF6B9D', style: 'invalid', opacity: 12 });
  assert.equal(custom.palette, 'custom');
  assert.equal(custom.style, 'glass');
  assert.equal(custom.opacity, 40);
  assert.equal(custom.vars['--sq-grad-mid'], '#ff6b9d');
  assert.ok(custom.vars['--sq-glow'].startsWith('rgba(255, 107, 157,'));

  const minimalSunset = resolveGaugeAppearance({ palette: 'sunset', style: 'minimal', opacity: 150 });
  assert.equal(minimalSunset.opacity, 100);
  assert.equal(minimalSunset.vars['--sq-glass-border'], 'rgba(255, 255, 255, 0.14)');
});

test('severity boundaries include zero and use remaining percent in either display mode', () => {
  for (const [remaining, severity] of [[31, 'normal'], [30, 'low'], [16, 'low'], [15, 'critical'], [0, 'critical'], [null, 'unknown']]) {
    for (const sideQuotaMode of ['remaining', 'used']) {
      const metrics = resolveSideQuotaMetrics({
        settings: { sideQuotaSource: 'agy', sideQuotaMode },
        quotaWindows: { online: true, fiveHour: remaining, weekly: null }
      });
      assert.equal(metrics.fiveHour, remaining);
      assert.equal(worstLevel(metrics.fiveHour, metrics.weekly), severity);
      assert.equal(toDisplayPercent(metrics.fiveHour, metrics.metricMode),
        remaining !== null && sideQuotaMode === 'used' ? 100 - remaining : remaining);
    }
  }
});

test('cached, unavailable and expired AGY periods never become quota warnings', () => {
  const now = Date.parse('2026-12-04T06:00:00Z');
  const settings = { sideQuotaSource: 'agy' };
  const live = { online: true, fiveHour: 0, weekly: 14 };
  for (const status of [{ cached: true }, { stale: true }, { online: false }]) {
    const expired = resolveSideQuotaMetrics({ settings, quotaWindows: { ...live, ...status } }, now);
    assert.deepEqual([expired.fiveHour, expired.weekly], [null, null]);
  }
  const boundary = resolveSideQuotaMetrics({
    settings, quotaWindows: { ...live, fiveHourReset: new Date(now).toISOString(), weeklyReset: now + 60_000 }
  }, now);
  assert.equal(boundary.fiveHour, null);
  assert.equal(boundary.weekly, 14);
  assert.equal(worstLevel(boundary.fiveHour, boundary.weekly), 'critical');
  const recovered = resolveSideQuotaMetrics({ settings, quotaWindows: { ...live, fiveHour: 87, weekly: 91 } }, now);
  assert.equal(worstLevel(recovered.fiveHour, recovered.weekly), 'normal');
});

test('Web disconnect or older daily-only payload produces unknown rather than a low weekly quota', () => {
  const settings = { sideQuotaSource: 'web', sideQuotaMode: 'used' };
  const quota = { fiveHourUsedPct: 100, dailyRemainingPct: 0 };
  const live = resolveSideQuotaMetrics({ settings, webCompanion: { online: true, quota } });
  assert.equal(live.fiveHour, 0);
  assert.equal(live.weekly, null);
  const offline = resolveSideQuotaMetrics({ settings, webCompanion: { online: false, quota } });
  assert.deepEqual([offline.fiveHour, offline.weekly], [null, null]);
  const fallback = resolveSideQuotaMetrics({
    quotaWindows: { online: true, cached: true, fiveHour: 0 },
    webCompanion: { online: true, quota: { fiveHourRemainingPct: 72 } }
  });
  assert.equal(fallback.source, 'web');
  assert.equal(fallback.fiveHour, 72);
});


test('Claude and GPT select their own quota windows including zero and partial samples', () => {
  const { resolveHostQuotaPool } = require('../src/renderer/side-quota.js');
  const gemini = { fiveHour: 92, weekly: 96, weeklyReset: 'Gemini week' };
  const claudeGpt = { fiveHour: 0, fiveHourReset: 'Claude reset', weekly: null };
  for (const modelName of ['Claude 4', 'Sonnet 4.6', 'Opus', 'Haiku', 'GPT5', 'OpenAI GPT-5']) {
    const quotaWindows = { gemini, claudeGpt, modelInfo: { modelName } };
    assert.deepEqual(resolveHostQuotaPool(quotaWindows), {
      pool: 'claudeGpt', fiveHour: 0, weekly: null, fiveHourReset: 'Claude reset', weeklyReset: '',
    });
    const snapshot = { quotaWindows, settings: { sideQuotaSource: 'agy' } };
    assert.equal(resolveSideQuotaMetrics(snapshot).fiveHour, 0);
    assert.equal(resolveSideQuotaMetrics(snapshot).weekly, null);
    assert.equal(resolveSideQuotaMetrics({ ...snapshot, settings: { ...snapshot.settings, manualQuota: true, manualPercent: 72 } }).fiveHour, 72);
  }
  assert.equal(resolveHostQuotaPool({ gemini, claudeGpt, modelInfo: { modelName: 'Gemini 4' } }).weekly, 96);
  // Missing/invalid Claude/GPT quota must NEVER fall back to Gemini's numbers.
  const missingClaude = resolveHostQuotaPool({ gemini, claudeGpt: { fiveHour: -1 }, modelInfo: { modelName: 'Claude' } });
  assert.equal(missingClaude.pool, 'claudeGpt');
  assert.equal(missingClaude.fiveHour, null);
  assert.equal(missingClaude.weekly, null);
});

test('5h and weekly windows track staleness independently while preserving real 0%', () => {
  const onlyFiveStale = resolveSideQuotaMetrics({
    settings: { sideQuotaSource: 'agy' },
    quotaWindows: { online: true, fiveHour: 45, weekly: 0, fiveHourStale: true, weeklyStale: false }
  });
  assert.equal(onlyFiveStale.fiveHour, null);
  assert.equal(onlyFiveStale.weekly, 0);
  assert.match(onlyFiveStale.fiveHourReset, /已过期/);

  const onlyWeekStale = resolveSideQuotaMetrics({
    settings: { sideQuotaSource: 'agy' },
    quotaWindows: { online: true, fiveHour: 0, weekly: 60, fiveHourStale: false, weeklyStale: true }
  });
  assert.equal(onlyWeekStale.fiveHour, 0);
  assert.equal(onlyWeekStale.weekly, null);
  assert.match(onlyWeekStale.weeklyReset, /已过期/);
});

test('5h and weekly quota metrics surface exact freshness and source badges for AGY and Web', () => {
  const now = Date.parse('2026-12-24T12:30:00Z');
  const twelveMinAgo = now - 12 * 60_000;

  const cdpOff = resolveSideQuotaMetrics({
    settings: { sideQuotaSource: 'agy' },
    quotaWindows: { status: 'cdp-disabled', online: false, cached: true, stale: true, fiveHour: 40 }
  }, now);
  assert.equal(cdpOff.sourceBadge, 'AGY · 未开调试');
  assert.equal(cdpOff.freshness, 'cdp-disabled');
  assert.equal(cdpOff.fiveHour, null);
  assert.match(cdpOff.fiveHourReset, /未开启调试通道/);

  const agyOffline = resolveSideQuotaMetrics({
    settings: { sideQuotaSource: 'agy' },
    quotaWindows: { status: 'waiting-host', online: false, cached: true, stale: true, observedAt: twelveMinAgo, fiveHour: 42 }
  }, now);
  assert.equal(agyOffline.sourceBadge, 'AGY · 已断连');
  assert.equal(agyOffline.freshness, 'offline');
  assert.equal(agyOffline.fiveHour, null);
  assert.match(agyOffline.fiveHourReset, /宿主已断连 · 上次 12分钟前/);

  const agyStale = resolveSideQuotaMetrics({
    settings: { sideQuotaSource: 'agy' },
    quotaWindows: { online: true, cached: true, stale: true, observedAt: twelveMinAgo, fiveHour: 42 }
  }, now);
  assert.equal(agyStale.sourceBadge, 'AGY · 已过期');
  assert.equal(agyStale.freshness, 'stale');
  assert.match(agyStale.fiveHourReset, /读数已过期 · 上次 12分钟前/);

  const webEstimate = resolveSideQuotaMetrics({
    settings: { sideQuotaSource: 'web' },
    webCompanion: {
      online: true,
      quota: { lastModel: 'Gemini 3 Pro', displaySource: 'estimate', fiveHourRemainingPct: 74, fiveSampleAt: now - 3 * 60_000 }
    }
  }, now);
  assert.equal(webEstimate.sourceBadge, 'Web · 剩余');
  assert.equal(webEstimate.modelLabel, 'Gemini 3 Pro · 估算');
  assert.match(webEstimate.fiveHourReset, /实时同步 · 3分钟前/);

  const webOffline = resolveSideQuotaMetrics({
    settings: { sideQuotaSource: 'web' },
    webCompanion: {
      online: false,
      lastSeen: twelveMinAgo,
      quota: { lastModel: 'Gemini 3 Pro', fiveHourRemainingPct: 74, fiveSampleAt: twelveMinAgo }
    }
  }, now);
  assert.equal(webOffline.sourceBadge, 'Web · 已断连');
  assert.equal(webOffline.freshness, 'offline');
  assert.equal(webOffline.fiveHour, null);
  assert.match(webOffline.fiveHourReset, /已断连 · 上次 12分钟前/);
});

test('quotaAdvice emits deterministic model/pace hints and returns null on manual or unknown data', () => {
  const now = Date.parse('2026-12-25T09:00:00Z');
  assert.equal(quotaAdvice({ fiveHour: 80, manual: true }, now), null);
  assert.equal(quotaAdvice({ fiveHour: null, weekly: null, now }), null);

  const healthy = quotaAdvice({ fiveHour: 85, weekly: 90, pace: { status: 'steady', detail: '匀速' }, now });
  assert.equal(healthy.level, 'good');
  assert.match(healthy.headline, /余量充裕/);

  const burnFast = quotaAdvice({
    fiveHour: 52,
    weekly: 80,
    forecast5h: { etaAt: now + 35 * 60_000, resetAt: now + 120 * 60_000 },
    now
  });
  assert.equal(burnFast.level, 'warn');
  assert.match(burnFast.headline, /燃速/);

  const critNearReset = quotaAdvice({
    fiveHour: 12,
    weekly: 60,
    forecast5h: { resetAt: now + 20 * 60_000 },
    now
  });
  assert.equal(critNearReset.level, 'critical');
  assert.match(critNearReset.headline, /撑 20 分/);

  const critAltPool = quotaAdvice({
    fiveHour: 8,
    weekly: 60,
    altPool: 'Claude/GPT',
    altFiveHour: 76,
    altWeekly: 65,
    now
  });
  assert.equal(critAltPool.level, 'critical');
  assert.match(critAltPool.headline, /Claude\/GPT 池/);

  // Do NOT recommend alternate pool if its weekly window is exhausted or missing.
  const critAltWeekLow = quotaAdvice({
    fiveHour: 8,
    weekly: 60,
    altPool: 'Claude/GPT',
    altFiveHour: 80,
    altWeekly: 10,
    now
  });
  assert.doesNotMatch(critAltWeekLow.headline, /Claude\/GPT 池/);
  const critAltWeekMissing = quotaAdvice({
    fiveHour: 8,
    weekly: 60,
    altPool: 'Claude/GPT',
    altFiveHour: 80,
    now
  });
  assert.doesNotMatch(critAltWeekMissing.headline, /Claude\/GPT 池/);

  const weekFast = quotaAdvice({
    fiveHour: 65,
    weekly: 32,
    pace: { status: 'fast', label: '偏快 -16%', detail: '7 天匀速参考余 48%' },
    now
  });
  assert.equal(weekFast.level, 'warn');
  assert.match(weekFast.headline, /偏快 -16%/);
});
