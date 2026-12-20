const assert = require('node:assert/strict');
const test = require('node:test');
const AmbientChatter = require('../src/renderer/ambient.js');
const { Personality } = require('../src/renderer/personality.js');
const { lines } = require('../assets/dialogue/zh-CN.json');

const local = (hour, minute = 0, day = 4) => new Date(2026, 11, day, hour, minute);
const minute = 60_000;
const idle = 12 * minute;

test('automatic dialogue follows the local period at each boundary, including midnight', () => {
  const personality = new Personality({ ...lines, talkGroups: undefined, idle: ['普通台词'] }, () => 0);
  const boundaries = [
    [23, 0, 'lateNight', 3], [0, 0, 'lateNight'], [4, 59, 'lateNight'],
    [5, 0, 'morning'], [8, 59, 'morning'], [9, 0, null], [10, 59, null],
    [11, 0, 'lunch'], [13, 59, 'lunch'], [14, 0, 'afternoon'], [16, 59, 'afternoon'],
    [17, 0, 'evening'], [20, 59, 'evening'], [21, 0, null], [22, 59, null],
    [23, 0, 'lateNight']
  ];
  for (const [hour, minutes, period, day] of boundaries) {
    const line = personality.sayAmbient(null, local(hour, minutes, day));
    assert.ok((period ? lines.ambient[period] : ['普通台词']).includes(line), String(local(hour, minutes, day)));
  }
  const first = personality.sayAmbient(null, local(11));
  assert.notEqual(personality.sayAmbient(first, local(11)), first);
  assert.equal(personality.say('idle', { now: local(11) }), '普通台词');
});

test('legacy and empty dialogue fall back through idle lines, groups and generic chatter', async t => {
  const now = local(11);
  const old = new Personality({ idle: [' ', '旧版自定义台词'] }, () => 0);
  assert.equal(old.sayAmbient(null, now), '旧版自定义台词');
  const grouped = new Personality({
    ambient: { lunch: ['', null, ' '] },
    talkGroups: { care: { lines: ['旧版分组台词'] } }
  }, () => 0);
  assert.equal(grouped.sayAmbient(null, now), '旧版分组台词');
  const empty = new Personality({ ambient: { lunch: [] }, idle: [' ', false] });
  assert.equal(empty.sayAmbient(null, now), undefined);

  const { chatter, heard, tick } = harness(t, {
    pick: previous => empty.sayAmbient(previous, now)
  });
  chatter.configure(true);
  await tick(idle);
  await tick(idle);
  assert.equal(heard.length, 2);
  assert.ok(heard.every(Boolean));
  assert.notEqual(heard[0], heard[1]);
});

function harness(t, overrides = {}, start = local(10, 55)) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: start });
  const heard = [];
  const chatter = new AmbientChatter({
    allowed: () => true, delay: () => idle, pick: () => '台词',
    speak: line => heard.push(line), ...overrides
  });
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  };
  return { chatter, heard, tick };
}

test('disabled by default, disabling cancels pending speech and keeps any existing cooldown', async t => {
  const delay = t.mock.fn(() => idle);
  const { chatter, heard, tick } = harness(t, { delay });
  await tick(idle);
  assert.equal(delay.mock.callCount(), 0);
  chatter.configure(true);
  await tick(idle);
  assert.equal(heard.length, 1);
  chatter.configure(false);
  chatter.delay = () => minute;
  chatter.configure(true);
  await tick(idle - 1);
  assert.equal(heard.length, 1);
  await tick(1);
  assert.equal(heard.length, 2);
  chatter.configure(false);
  await tick(idle * 2);
  assert.equal(heard.length, 2);
});

test('pause keeps an unexpired deadline across a period boundary and drops missed deadlines', async t => {
  const personality = new Personality(lines, () => 0);
  const { chatter, heard, tick } = harness(t, {
    pick: previous => personality.sayAmbient(previous)
  });
  chatter.configure(true);
  await tick(4 * minute);
  chatter.setPaused(true);
  await tick(4 * minute);
  chatter.setPaused(false);
  await tick(4 * minute - 1);
  assert.deepEqual(heard, []);
  await tick(1);
  assert.deepEqual(heard, [lines.ambient.lunch[0]]);
  chatter.setPaused(true);
  await tick(3 * idle);
  chatter.setPaused(false);
  await tick(idle - 1);
  assert.equal(heard.length, 1);
  await tick(1);
  assert.equal(heard.length, 2);
  assert.equal(heard[1], lines.ambient.lunch[1]);
});

test('a background transition cancels an in-flight eligibility check', async t => {
  let resolve;
  const { chatter, heard, tick } = harness(t, {
    allowed: () => new Promise(done => { resolve = done; })
  });
  chatter.configure(true);
  await tick(idle);
  chatter.setPaused(true);
  resolve(true);
  await Promise.resolve();
  assert.deepEqual(heard, []);
  chatter.setPaused(false);
  assert.deepEqual(heard, []);
  chatter.allowed = () => true;
  await tick(idle);
  assert.deepEqual(heard, ['台词']);
});

test('an overdue timeout after an unreported suspension starts a fresh idle wait', async t => {
  let elapsedWithoutTimers = 0;
  const { chatter, heard, tick } = harness(t, { clock: () => Date.now() + elapsedWithoutTimers });
  chatter.configure(true);
  elapsedWithoutTimers += 5 * idle;
  await tick(idle);
  assert.deepEqual(heard, []);
  await tick(idle);
  assert.deepEqual(heard, ['台词']);
});

test('input defers speech, a busy result retries after one minute, and cooldown is global', async t => {
  const allowed = t.mock.fn(() => false);
  const { chatter, heard, tick } = harness(t, { allowed });
  chatter.configure(true);
  await tick(idle - 1);
  chatter.reset();
  await tick(1);
  assert.equal(allowed.mock.callCount(), 0);
  await tick(idle - 1);
  assert.equal(allowed.mock.callCount(), 1);
  assert.deepEqual(heard, []);
  allowed.mock.mockImplementation(() => true);
  await tick(minute);
  assert.deepEqual(heard, ['台词']);
  chatter.delay = () => minute;
  chatter.reset();
  await tick(idle - 1);
  assert.equal(heard.length, 1);
  await tick(1);
  assert.equal(heard.length, 2);
});

test('context-aware intent filter keeps meal and sleep reminders in appropriate hours', () => {
  const { detectLineIntent, isIntentAllowedAt } = require('../src/renderer/personality.js');
  assert.equal(detectLineIntent('到饭点啦，午饭吃什么？'), 'meal');
  assert.equal(detectLineIntent('这么晚了还不睡，早点去睡觉。'), 'sleep');
  assert.equal(detectLineIntent('午后阳光暖烘烘的。'), 'neutral');

  assert.equal(isIntentAllowedAt('meal', 12), true);
  assert.equal(isIntentAllowedAt('meal', 18), true);
  assert.equal(isIntentAllowedAt('meal', 15), false);
  assert.equal(isIntentAllowedAt('meal', 23), false);
  assert.equal(isIntentAllowedAt('sleep', 12), false);
  assert.equal(isIntentAllowedAt('sleep', 15), false);
  assert.equal(isIntentAllowedAt('sleep', 23), true);
  assert.equal(isIntentAllowedAt('sleep', 1), true);

  const mixed = {
    ambient: {
      lunch: ['早点去睡觉。', '午饭吃什么？'],
      afternoon: ['外卖到了就吃。', '快去睡觉吧。'],
      lateNight: ['晚饭别拖到九点。', '该睡了，晚安。'],
    },
    idle: ['中性台词'],
  };
  const p = new Personality(mixed, () => 0);
  // Lunch allows meal, blocks sleep
  assert.equal(p.sayAmbient(null, local(12, 0)), '午饭吃什么？');
  // Late night allows sleep, blocks meal
  assert.equal(p.sayAmbient(null, local(23, 30)), '该睡了，晚安。');
  assert.equal(p.sayAmbient(null, local(1, 30)), '该睡了，晚安。');
  // Afternoon blocks both meal and sleep -> falls back to neutral idle line
  assert.equal(p.sayAmbient(null, local(15, 0)), '中性台词');

  // If no neutral fallback exists, returns undefined (stays quiet)
  const quiet = new Personality({ ambient: { afternoon: ['外卖到了就吃。', '该睡了。'] } }, () => 0);
  assert.equal(quiet.sayAmbient(null, local(15, 0)), undefined);
});

test('en-US meal and sleep intent filtering respects word boundaries and allows daytime naps', () => {
  const { detectLineIntent, isIntentAllowedAt } = require('../src/renderer/personality.js');
  assert.equal(detectLineIntent('Lunchtime! Go eat first.'), 'meal');
  assert.equal(detectLineIntent('Never start a new branch right before dinner.'), 'meal');
  assert.equal(detectLineIntent('Pretty sure it beat you out of bed.'), 'neutral');
  assert.equal(detectLineIntent('A 10-minute nap restores HP.'), 'neutral');
  assert.equal(detectLineIntent('Save. Commit. Lights out. In that order.'), 'sleep');
  assert.equal(detectLineIntent('Go to bed. Staying up this late proves nothing.'), 'sleep');

  assert.equal(isIntentAllowedAt('meal', 15), false);
  assert.equal(isIntentAllowedAt('sleep', 12), false);

  const enMixed = {
    ambient: {
      lunch: ['Go to bed now.', 'A 10-minute nap restores HP.'],
      afternoon: ['Time for dinner!', 'Lights out.'],
      lateNight: ['Breakfast first.', 'Save. Commit. Lights out.'],
    },
    idle: ['Neutral line.'],
  };
  const p = new Personality(enMixed, () => 0);
  assert.equal(p.sayAmbient(null, local(12, 0)), 'A 10-minute nap restores HP.');
  assert.equal(p.sayAmbient(null, local(15, 0)), 'Neutral line.');
  assert.equal(p.sayAmbient(null, local(23, 30)), 'Save. Commit. Lights out.');
});

