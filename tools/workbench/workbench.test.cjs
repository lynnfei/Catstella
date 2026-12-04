'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const { fixture } = require('./test-fixture.cjs');
const { CONFIG, openWorkspace } = require('./model.cjs');
const { HOST, createServer } = require('./server.cjs');
const { inspectProject } = require('./upstream.cjs');

function openFixture(t, options) {
  const project = fixture();
  t.after(project.remove);
  return { ...project, workspace: openWorkspace(project.root, options), file: path.join(project.root, CONFIG) };
}

test('real sources distinguish exact versions and unknown origins, and preserve the real catalog and dialogue', t => {
  const { workspace } = openFixture(t);
  const view = workspace.state();
  assert.equal(view.configError, null);
  assert.equal(view.persisted, false);
  assert.deepEqual(view.upstreams.slice(0, 3).map(source => source.used), ['2.12.5', '8.22.0', null]);
  assert.equal(view.upstreams.find(source => source.id === 'codex-maid').used, '0.3.51');
  assert.equal(view.upstreams.find(source => source.id === 'agy-hub').reference, 'v1.4.7');
  assert.equal(view.dialogue.lines.length, 195);
  assert.equal(view.dialogue.groups.filter(group => group.label === '傲娇拌嘴').length, 1);
  assert.deepEqual([...new Set(view.dialogue.lines.map(line => line.locale))], ['zh-CN']);
  assert.equal(new Set(view.dialogue.lines.map(line => line.id)).size, 195);
  assert.equal(view.catalog.length, 17);
  assert.deepEqual(new Set(view.catalog.map(item => item.kind)), new Set(['theme', 'wallpaper', 'character']));
  assert.equal(workspace.preview('gemini-character-sheet-v1').mime, 'image/webp');
  assert.equal(workspace.preview('../NOTICE.md'), undefined);
});

test('plans, moves and text save as minimal differences and reopen without writing source files', t => {
  const { root, file, workspace } = openFixture(t);
  const view = workspace.state();
  const source = view.sources.dialogue[0];
  const sourceBytes = fs.readFileSync(path.join(root, source));
  const catalogBytes = fs.readFileSync(path.join(root, view.sources.catalog));
  const line = view.dialogue.lines.find(line => line.group.endsWith('#talkGroups.tsundere') && line.text.includes('{user}'));
  assert.ok(line);
  const before = structuredClone(view.draft);
  const draft = structuredClone(view.draft);
  draft.plans.tauri = { scope: 'Windows 层级', reason: '只核对上游窗口跟随。' };
  const group = view.dialogue.groups.find(group => group.id.endsWith('#talkGroups.cheer')).id;
  draft.dialogue[line.id] = { text: '{user}，今天也慢慢来。', group };
  draft.store.featured = ['lin-cat'];
  [draft.store.order[0], draft.store.order[1]] = [draft.store.order[1], draft.store.order[0]];
  const saved = workspace.save(view.revision, draft);
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(disk.changes.store, { featured: ['lin-cat'], moves: [{ id: before.store.order[1], before: before.store.order[0] }] });
  assert.deepEqual(disk.changes.dialogue, draft.dialogue);
  assert.deepEqual(openWorkspace(root).state().draft, saved.draft);
  assert.throws(() => workspace.save(view.revision, before), { status: 409 });
  assert.deepEqual(fs.readFileSync(path.join(root, source)), sourceBytes);
  assert.deepEqual(fs.readFileSync(path.join(root, view.sources.catalog)), catalogBytes);
  assert.equal(fs.readdirSync(root).some(name => name.startsWith('.catstella.workbench-')), false);
});

test('blank, duplicate, unrecognized placeholders, missing IDs and corrupt config are fail-closed', async t => {
  const { file, workspace } = openFixture(t);
  const view = workspace.state();
  const lines = view.dialogue.lines.filter(line => line.group.endsWith('#talkGroups.tsundere') && !line.text.includes('{'));
  const edits = [
    draft => { draft.dialogue[lines[0].id] = { text: '  ' }; },
    draft => { draft.dialogue[lines[0].id] = { text: lines[1].text }; },
    draft => { draft.dialogue[lines[0].id] = { text: '你好，{name}' }; },
    draft => { const old = view.dialogue.lines.find(line => line.text.includes('{count}')); draft.dialogue[old.id] = { text: '缺少占位符' }; },
    draft => { draft.store.featured.push('removed-id'); },
    draft => { draft.store.order[1] = draft.store.order[0]; },
    draft => { draft.plans.ws = { scope: 'C:\\Users\\me\\notes.txt', reason: '含个人路径' }; }
  ];
  for (const edit of edits) {
    const draft = structuredClone(view.draft);
    edit(draft);
    assert.throws(() => workspace.save(view.revision, draft), { status: 422 });
    assert.equal(fs.existsSync(file), false);
  }
  fs.writeFileSync(file, '{incomplete', 'utf8');
  assert.ok(workspace.state().configError);
  assert.throws(() => workspace.save(view.revision, view.draft), { status: 409 });
  assert.throws(() => workspace.refresh(), { status: 409 });
  assert.equal(fs.readFileSync(file, 'utf8'), '{incomplete');
  fs.unlinkSync(file);
  workspace.save(view.revision, view.draft);
  const invalid = JSON.parse(fs.readFileSync(file, 'utf8'));
  invalid.changes.store.moves = null;
  fs.writeFileSync(file, JSON.stringify(invalid));
  assert.ok(workspace.state().configError);
  assert.throws(() => workspace.save(view.revision, view.draft), { status: 409 });
  assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify(invalid));
});

test('additional locale and time groups work without changing production data or losing explicit source IDs', t => {
  const { root } = openFixture(t);
  const file = path.join(root, 'Antigravity-Cat-Widget/assets/dialogue/en-US.json');
  fs.writeFileSync(file, JSON.stringify({
    locale: 'en-US',
    lines: {
      idle: [{ id: 'greeting', text: 'Hello, {user:friend}.' }],
      ambient: { morning: ['Good morning.'], lunch: ['Time for lunch.'], unknown: ['Ignore unknown group.'] }
    }
  }));
  const workspace = openWorkspace(root);
  const view = workspace.state();
  const line = view.dialogue.lines.find(line => line.sourceId === 'greeting');
  const morning = view.dialogue.groups.find(group => group.locale === 'en-US' && group.label === '清晨');
  const otherLanguage = view.dialogue.groups.find(group => group.locale === 'zh-CN' && group.family === 'chatter');
  assert.equal(view.dialogue.groups.some(group => group.id.endsWith('#ambient.unknown')), false);
  const draft = structuredClone(view.draft);
  draft.dialogue[line.id] = { group: otherLanguage.id };
  assert.throws(() => workspace.save(view.revision, draft), { status: 422 });
  draft.dialogue[line.id] = { group: morning.id, text: 'Good morning, {user:friend}.' };
  workspace.save(view.revision, draft);
  assert.equal(openWorkspace(root).state().draft.dialogue[line.id].group, morning.id);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).lines.idle[0].id, 'greeting');
});

test('official GitHub inspection filters stable releases, discards bodies and falls back to tags', async t => {
  const { workspace } = openFixture(t);
  const project = workspace.state().upstreams[0];
  const requests = [];
  const stable = await inspectProject(project, async (url, options) => {
    requests.push(url);
    assert.equal(options.redirect, 'error');
    if (url.includes('/releases?')) return Response.json([
      { tag_name: 'tauri-v2.99.0', draft: false, prerelease: true, body: '<script>not data</script>' },
      { tag_name: 'tauri-cli-v9.0.0', draft: false, prerelease: false }
    ]);
    return Response.json([{ name: 'tauri-v2.13.0-rc.1' }, { name: 'tauri-v2.9.0' }, { name: 'tauri-v2.12.0' }]);
  });
  assert.deepEqual(stable, { tag: 'tauri-v2.12.0', kind: 'tag', publishedAt: null });
  assert.deepEqual(requests, [
    'https://api.github.com/repos/tauri-apps/tauri/releases?per_page=25',
    'https://api.github.com/repos/tauri-apps/tauri/tags?per_page=25'
  ]);
});

test('staleness and offline survive reopen, and metadata refresh preserves simultaneous manual plans', async t => {
  let clock = Date.parse('2026-12-04T00:00:00Z');
  let reachable = true;
  let finish;
  const delay = new Promise(resolve => { finish = resolve; });
  const { root, workspace } = openFixture(t, {
    now: () => clock,
    fetchMetadata: async project => {
      if (!reachable) throw new Error('fixture network unavailable');
      await delay;
      return { tag: (project.prefix || 'v') + '9.0.0', kind: 'release', publishedAt: null };
    }
  });
  const pending = workspace.refresh();
  const initial = workspace.state();
  initial.draft.plans.ws = { scope: '测试兼容性', reason: '保留人工计划。' };
  workspace.save(initial.revision, initial.draft);
  finish();
  const fresh = await pending;
  assert.equal(fresh.upstreams[0].status, 'cached');
  assert.equal(fresh.draft.plans.ws.reason, '保留人工计划。');
  const checked = fresh.upstreams[0].checkedAt;
  clock += 25 * 60 * 60 * 1000;
  assert.equal(workspace.state().upstreams[0].status, 'stale');
  reachable = false;
  await workspace.refresh();
  const reopened = openWorkspace(root, { now: () => clock }).state().upstreams[0];
  assert.equal(reopened.status, 'offline');
  assert.equal(reopened.checkedAt, checked);
  assert.equal(reopened.latest.tag, 'tauri-v9.0.0');
  assert.ok(reopened.failedAt);
});

test('HTTP rejects other origins, invalid hosts and client-selected sources or paths', async t => {
  const { workspace, file } = openFixture(t);
  const server = createServer(workspace);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, resolve);
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const port = server.address().port;
  const origin = 'http://' + HOST + ':' + port;
  const check = (method, url, headers = {}, text) => new Promise((resolve, reject) => {
    const req = http.request({ host: HOST, port, method, path: url, headers }, response => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    req.on('error', reject);
    req.end(text);
  });
  assert.equal(await check('GET', '/api/state', { Host: 'other.test:' + port }), 403);
  assert.equal(await check('GET', '/api/state', { Origin: 'https://outside.test' }), 403);
  assert.equal(await check('PUT', '/api/draft', { 'Content-Type': 'application/json' }, '{}'), 403);
  assert.equal(await check('PUT', '/api/draft', { Origin: origin, 'Content-Type': 'text/plain' }, '{}'), 415);
  assert.equal(await check('PUT', '/api/draft', { Origin: origin, 'Content-Type': 'application/json' },
    '{"revision":"test","path":"outside.txt"}'), 400);
  assert.equal(await check('POST', '/api/upstreams/refresh', { Origin: origin, 'Content-Type': 'application/json' },
    '{"url":"https://outside.test"}'), 400);
  assert.equal(await check('GET', '/api/preview/..%2F..%2FNOTICE.md'), 404);
  assert.equal(await check('GET', '/NOTICE.md'), 404);
  assert.equal(fs.existsSync(file), false);
});

