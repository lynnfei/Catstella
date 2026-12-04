'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { readProjects, inspectProjectWithRecent, validCache, cacheView } = require('./upstream.cjs');

const CONFIG = 'catstella.workbench.json';
const DIALOGUE_DIR = 'Antigravity-Cat-Widget/assets/dialogue';
const CATALOG_PATH = 'online-assets/catalog.json';
const MAX_CONFIG = 512_000;
const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const GROUP = /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/;
const PERIODS = { morning: '清晨', lunch: '午间', afternoon: '下午', evening: '傍晚', lateNight: '深夜' };
const GROUP_NAMES = {
  idle: '通用空闲', thinking: '思考中', success: '成功', warning: '提醒', error: '出错',
  offline: '离线', unknown: '未知', petting: '摸头', dragged: '拖动', pressed: '按下',
  release: '释放', proud: '得意', crying: '哭泣', petReflection: '累计摸头', petDaily: '今日摸头',
  'model-running': '模型运行', 'model-waiting': '模型等待', 'model-done': '模型完成', 'model-error': '模型出错',
  'turn-quota': '本轮额度播报', 'update-notice': '版本上新播报'
};
const PALETTES = new Set(['violet', 'pink', 'ocean', 'onyx']);

class WorkbenchError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const digest = value => createHash('sha256').update(value).digest('hex');

function requireKeys(value, keys, label) {
  if (!isObject(value) || Object.keys(value).some(key => !keys.includes(key))) {
    throw new WorkbenchError(label + '格式不正确。');
  }
}

function fixedPath(root, relative) {
  const candidate = fs.realpathSync(path.join(root, relative));
  const within = path.relative(root, candidate);
  if (!within || path.isAbsolute(within) || within === '..' || within.startsWith('..' + path.sep)) {
    throw new WorkbenchError('来源超出独立工程范围。');
  }
  return candidate;
}

function loadDialogue(root, read) {
  const groups = [];
  const lines = [];
  const sourcePaths = fs.readdirSync(fixedPath(root, DIALOGUE_DIR), { withFileTypes: true })
    .filter(entry => entry.isFile() && /^[a-zA-Z][a-zA-Z0-9-]*\.json$/.test(entry.name))
    .map(entry => DIALOGUE_DIR + '/' + entry.name).sort();
  for (const source of sourcePaths) {
    const data = JSON.parse(read(source));
    const locale = data.locale;
    if (typeof locale !== 'string' || !/^[a-zA-Z][a-zA-Z0-9-]{0,23}$/.test(locale) || !isObject(data.lines)) {
      throw new WorkbenchError('台词来源格式不正确。');
    }
    function addGroup(key, label, rawLines, family) {
      if (!Array.isArray(rawLines)) return;
      const group = { id: source + '#' + key, label, locale, source, family };
      const occurrences = new Map();
      for (const raw of rawLines) {
        const text = typeof raw === 'string' ? raw : raw?.text;
        if (typeof text !== 'string' || !text.trim()) continue;
        const sourceId = typeof raw?.id === 'string' && GROUP.test(raw.id) ? raw.id : null;
        const forms = Array.isArray(raw?.forms) ? raw.forms.filter(f => typeof f === 'string' && f.trim()) : null;
        const identity = sourceId ? 'id-' + sourceId : digest(text).slice(0, 20);
        const occurrence = (occurrences.get(identity) || 0) + 1;
        occurrences.set(identity, occurrence);
        lines.push({
          id: group.id + ':' + identity + ':' + occurrence,
          group: group.id, sourceId, forms, text, locale
        });
      }
      if (occurrences.size) groups.push(group);
    }
    for (const [key, value] of Object.entries(data.lines)) {
      if (!GROUP.test(key)) continue;
      if (key === 'talkGroups' && isObject(value)) {
        for (const [id, group] of Object.entries(value)) {
          if (GROUP.test(id)) addGroup('talkGroups.' + id, group?.label || id, group?.lines, 'chatter');
        }
      } else if (key === 'ambient' && isObject(value)) {
        for (const [id, label] of Object.entries(PERIODS)) addGroup('ambient.' + id, label, value[id], 'chatter');
      } else {
        addGroup(key, GROUP_NAMES[key] || key, value, key === 'idle' ? 'chatter' : key);
      }
    }
  }
  return { groups, lines, sourcePaths };
}

function imagePreview(raw) {
  if (typeof raw !== 'string' || raw.length > 300_000) return null;
  const encoded = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(raw);
  if (!encoded) return null;
  const bytes = Buffer.from(encoded[2], 'base64');
  const mime = encoded[1];
  const valid = {
    png: bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    jpeg: bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
    webp: bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
  };
  return valid[mime] ? { mime: 'image/' + mime, bytes } : null;
}

function textField(value, max = 300) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function loadCatalog(read) {
  const data = JSON.parse(read(CATALOG_PATH));
  if (!Array.isArray(data.items) || !Array.isArray(data.characters)) throw new WorkbenchError('商店目录格式不正确。');
  const byId = new Map();
  const previews = new Map();
  const items = [...data.items, ...data.characters].map(entry => {
    const { id, kind } = entry;
    if (typeof id !== 'string' || !ID.test(id) || byId.has(id) ||
        !['theme', 'wallpaper', 'character'].includes(kind)) {
      throw new WorkbenchError('商店目录含无效或重复 ID。');
    }
    let theme = null;
    if (kind === 'theme' && entry.path === 'themes/' + id + '.json') {
      const source = JSON.parse(read('online-assets/' + entry.path));
      if (PALETTES.has(source.palette) && Number.isFinite(source.opacity)) {
        theme = { palette: source.palette, opacity: Math.min(100, Math.max(0, source.opacity)) };
      }
    }
    const image = imagePreview(entry.preview);
    const item = {
      id, kind, theme, name: textField(entry.name, 120) || id,
      description: textField(entry.description), credit: textField(entry.credit),
      updatedAt: textField(entry.updatedAt, 24), pack: textField(entry.pack?.label || entry.pack?.name, 120),
      preview: image ? '/api/preview/' + id : null,
      featured: entry.featured === true
    };
    byId.set(id, item);
    if (image) previews.set(id, image);
    return item;
  });
  return { items, byId, previews, order: items.map(item => item.id), featured: items.filter(item => item.featured).map(item => item.id) };
}

function loadSources(root) {
  const read = relative => fs.readFileSync(fixedPath(root, relative), 'utf8');
  const upstreams = readProjects(read);
  const dialogue = loadDialogue(root, read);
  const catalog = loadCatalog(read);
  return {
    upstreams, dialogue, catalog,
    sources: {
      upstreams: [...new Set(upstreams.flatMap(item => item.evidence))].sort(),
      dialogue: dialogue.sourcePaths,
      catalog: CATALOG_PATH
    }
  };
}

function plannedText(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max ||
      /[\x00-\x08\x0b-\x1f\x7f]/.test(value)) {
    throw new WorkbenchError(label + '不能为空，且最多 ' + max + ' 字。');
  }
  if (/(?:[a-z]:[\\/]|\\\\[\w.-]+\\|\/(?:users|home)\/|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-|AIza)[\w-]{12,}|\bBearer\s+[\w.-]{12,})/i.test(value)) {
    throw new WorkbenchError(label + '请去掉本机路径或凭据。');
  }
  return value.trim();
}

function tokens(text) {
  const found = text.match(/\{[^{}]*\}/g) || [];
  if (/[{}]/.test(text.replace(/\{[^{}]*\}/g, '')) ||
      found.some(token => !/^\{(?:user(?::[^{}\r\n]+)?|count|today|step|tools|delta|remaining|version)\}$/.test(token))) {
    throw new WorkbenchError('台词含不识别的占位符。支持 {user}、{user:称呼}、{count}、{today}、{step}、{tools}、{delta}、{remaining}、{version}。');
  }
  return JSON.stringify(found.sort());
}

function normalizeTags(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 12) {
    throw new WorkbenchError('自定义标签必须是数组，且每条台词最多 12 个标签。');
  }
  const unique = [];
  const seen = new Set();
  for (const item of raw) {
    const tag = plannedText(item, 24, '自定义标签');
    const key = tag.toLocaleLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(tag);
    }
  }
  return unique;
}

function normalizeDialogue(source, changed) {
  requireKeys(changed, source.lines.map(line => line.id), '台词草稿');
  const groups = new Map(source.groups.map(group => [group.id, group]));
  const effective = source.lines.map(line => {
    if (!Object.hasOwn(changed, line.id)) return { ...line, patch: null };
    const patch = changed[line.id];
    requireKeys(patch, ['text', 'group', 'tags', 'action', 'note'], '台词条目');
    const text = Object.hasOwn(patch, 'text') ? plannedText(patch.text, 500, '台词') : line.text;
    const group = Object.hasOwn(patch, 'group') ? patch.group : line.group;
    const tags = Object.hasOwn(patch, 'tags') ? normalizeTags(patch.tags) : [];
    let action = null;
    if (Object.hasOwn(patch, 'action') && patch.action !== null && patch.action !== '') {
      if (patch.action !== 'remove') throw new WorkbenchError('台词操作标记不受支持。');
      action = 'remove';
    }
    const note = (Object.hasOwn(patch, 'note') && typeof patch.note === 'string' && patch.note.trim())
      ? plannedText(patch.note, 300, '修改意见/备注')
      : '';
    const from = groups.get(line.group);
    const to = groups.get(group);
    if (!to || (group !== line.group && (from.family !== 'chatter' ||
        to.family !== 'chatter' || from.source !== to.source))) {
      throw new WorkbenchError('只能在同一来源的碎碎念分组间移动台词。');
    }
    if (tokens(text) !== tokens(line.text)) throw new WorkbenchError('台词必须保留原有占位符。');
    const diff = {};
    if (text !== line.text) diff.text = text;
    if (group !== line.group) diff.group = group;
    if (tags.length) diff.tags = tags;
    if (action) diff.action = action;
    if (note) diff.note = note;
    return { ...line, text, group, tags, action, note, patch: Object.keys(diff).length ? diff : null };
  });
  const counts = new Map();
  function duplicateKey(line) {
    return line.group + '\0' + line.text.replace(/\s+/g, ' ').trim().normalize('NFKC');
  }
  for (const line of effective) {
    const key = duplicateKey(line);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const result = {};
  for (let i = 0; i < effective.length; i++) {
    const line = effective[i];
    if (!line.patch) continue;
    const key = duplicateKey(line);
    if (key !== duplicateKey(source.lines[i]) && counts.get(key) > 1) {
      throw new WorkbenchError('同一分组内已有这句台词。');
    }
    result[line.id] = line.patch;
  }
  return result;
}

function validateIds(order, catalog, label) {
  if (!Array.isArray(order) || new Set(order).size !== order.length ||
      order.some(id => typeof id !== 'string' || !catalog.byId.has(id))) {
    throw new WorkbenchError(label + '含缺失或重复的目录 ID。');
  }
}

function applyMoves(catalog, moves) {
  if (!Array.isArray(moves) || moves.length > catalog.order.length) throw new WorkbenchError('排序变更格式不正确。');
  const order = [...catalog.order];
  const seen = new Set();
  for (const move of moves) {
    requireKeys(move, ['id', 'before'], '排序变更');
    const { id, before } = move;
    if (!catalog.byId.has(id) || !catalog.byId.has(before) || id === before || seen.has(id)) {
      throw new WorkbenchError('排序含缺失或重复的目录 ID。');
    }
    seen.add(id);
    order.splice(order.indexOf(id), 1);
    order.splice(order.indexOf(before), 0, id);
  }
  return order;
}

function storeDiff(catalog, draft) {
  const diff = {};
  if (JSON.stringify(draft.featured) !== JSON.stringify(catalog.featured)) diff.featured = draft.featured;
  const order = [...catalog.order];
  const moves = [];
  for (let i = 0; i < draft.order.length; i++) {
    const id = draft.order[i];
    if (id === order[i]) continue;
    moves.push({ id, before: order[i] });
    order.splice(order.indexOf(id), 1);
    order.splice(i, 0, id);
  }
  if (moves.length) diff.moves = moves;
  return diff;
}

function normalizeDraft(data, value) {
  requireKeys(value, ['plans', 'dialogue', 'store'], '草稿');
  requireKeys(value.plans, data.upstreams.map(source => source.id), '同步计划');
  const plans = {};
  for (const source of data.upstreams) {
    if (!Object.hasOwn(value.plans, source.id)) continue;
    const plan = value.plans[source.id];
    requireKeys(plan, ['scope', 'reason', 'followed'], '同步计划');
    let followed = [];
    if (Object.hasOwn(plan, 'followed') && plan.followed !== undefined) {
      if (!Array.isArray(plan.followed) || plan.followed.length > 30) {
        throw new WorkbenchError('已跟进记录格式不正确。');
      }
      const seen = new Set();
      for (const item of plan.followed) {
        const tag = plannedText(item, 80, '已跟进版本');
        if (!seen.has(tag)) { seen.add(tag); followed.push(tag); }
      }
    }
    const hasScope = typeof plan.scope === 'string' && plan.scope.trim().length > 0;
    const hasReason = typeof plan.reason === 'string' && plan.reason.trim().length > 0;
    if (!followed.length || hasScope || hasReason) {
      const scope = plannedText(plan.scope, 140, '待同步范围');
      const reason = plannedText(plan.reason, 400, '同步理由');
      plans[source.id] = followed.length ? { scope, reason, followed } : { scope, reason };
    } else {
      plans[source.id] = { followed };
    }
  }
  requireKeys(value.store, ['featured', 'order'], '商店草稿');
  validateIds(value.store.featured, data.catalog, '推荐列表');
  validateIds(value.store.order, data.catalog, '排序');
  if (value.store.order.length !== data.catalog.order.length) throw new WorkbenchError('排序必须包含全部目录 ID。');
  return { plans, dialogue: normalizeDialogue(data.dialogue, value.dialogue), store: value.store };
}

function unpack(data, config) {
  requireKeys(config, ['schemaVersion', 'sources', 'upstream', 'changes'], '配置');
  if (config.schemaVersion !== 1) throw new WorkbenchError('配置版本不受支持。');
  requireKeys(config.sources, ['upstreams', 'dialogue', 'catalog'], '来源路径');
  if (config.sources.catalog !== data.sources.catalog ||
      ['upstreams', 'dialogue'].some(key => !Array.isArray(config.sources[key]) ||
        config.sources[key].some(item => !data.sources[key].includes(item)))) {
    throw new WorkbenchError('配置含无效的来源路径。');
  }
  requireKeys(config.upstream, ['plans', 'cache'], '上游配置');
  requireKeys(config.upstream.cache, data.upstreams.map(source => source.id), '上游缓存');
  for (const source of data.upstreams) {
    if (Object.hasOwn(config.upstream.cache, source.id) && !validCache(source, config.upstream.cache[source.id])) {
      throw new WorkbenchError('上游缓存格式不正确。');
    }
  }
  requireKeys(config.changes, ['dialogue', 'store'], '变更');
  requireKeys(config.changes.store, ['featured', 'moves'], '商店变更');
  const draft = normalizeDraft(data, {
    plans: config.upstream.plans,
    dialogue: config.changes.dialogue,
    store: {
      featured: Object.hasOwn(config.changes.store, 'featured') ? config.changes.store.featured : data.catalog.featured,
      order: applyMoves(data.catalog, Object.hasOwn(config.changes.store, 'moves') ? config.changes.store.moves : [])
    }
  });
  return { draft, cache: config.upstream.cache };
}

function openWorkspace(fixedRoot, { now = Date.now, fetchMetadata = inspectProjectWithRecent } = {}) {
  const root = fs.realpathSync(fixedRoot);
  const data = loadSources(root);
  const file = path.join(root, CONFIG);
  let refreshTask = null;
  let lastRefresh = -Infinity;

  function initial() {
    return {
      draft: { plans: {}, dialogue: {}, store: { featured: data.catalog.featured, order: data.catalog.order } },
      cache: {}, persisted: false
    };
  }

  function read() {
    let stat;
    try { stat = fs.lstatSync(file); }
    catch (error) {
      if (error.code === 'ENOENT') return initial();
      throw error;
    }
    if (!stat.isFile() || stat.size > MAX_CONFIG) throw new WorkbenchError('配置必须是工程根内的普通文本文件。');
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
    catch { throw new WorkbenchError('计划文件无法读取或 JSON 已损坏。'); }
    return { ...unpack(data, parsed), persisted: true };
  }

  function readForWrite() {
    try { return read(); }
    catch { throw new WorkbenchError('现有计划配置无效，已拒绝覆盖。', 409); }
  }

  function persist(draft, cache) {
    const text = JSON.stringify({
      schemaVersion: 1, sources: data.sources,
      upstream: { plans: draft.plans, cache },
      changes: { dialogue: draft.dialogue, store: storeDiff(data.catalog, draft.store) }
    }, null, 2) + '\n';
    if (Buffer.byteLength(text) > MAX_CONFIG) throw new WorkbenchError('计划文件超出长度限制。');
    const temporary = path.join(root, '.catstella.workbench-' + randomUUID() + '.tmp');
    let fd;
    let created = false;
    try {
      fd = fs.openSync(temporary, 'wx', 0o600);
      created = true;
      fs.writeFileSync(fd, text, 'utf8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temporary, file);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
      if (created) fs.rmSync(temporary, { force: true });
    }
  }

  function revision(draft) { return digest(JSON.stringify(draft)); }

  function state() {
    let current;
    let error = null;
    try { current = read(); }
    catch (cause) {
      current = initial();
      error = cause instanceof WorkbenchError ? cause.message : '计划文件无法读取。';
    }
    return {
      configPath: CONFIG, sources: data.sources,
      revision: error ? null : revision(current.draft),
      configError: error, persisted: current.persisted, draft: current.draft,
      upstreams: data.upstreams.map(source => ({ ...source, ...cacheView(source, current.cache[source.id], now()) })),
      dialogue: { groups: data.dialogue.groups, lines: data.dialogue.lines },
      catalog: data.catalog.items
    };
  }

  function save(expected, value) {
    const current = readForWrite();
    if (expected !== revision(current.draft)) throw new WorkbenchError('草稿已被另一个窗口修改。请重新载入后再保存。', 409);
    const draft = normalizeDraft(data, value);
    persist(draft, current.cache);
    return state();
  }

  function refresh() {
    if (refreshTask) return refreshTask;
    if (now() - lastRefresh < 60_000) throw new WorkbenchError('上次检查刚刚完成，请稍后再试。', 429);
    readForWrite();
    refreshTask = (async () => {
      const results = await Promise.all(data.upstreams.map(async source => {
        try { return { source, fetched: await fetchMetadata(source), ok: true }; }
        catch { return { source, ok: false }; }
      }));
      const current = readForWrite();
      const cache = { ...current.cache };
      const time = new Date(now()).toISOString();
      for (const { source, fetched, ok } of results) {
        const latest = fetched && Object.hasOwn(fetched, 'latest') ? fetched.latest : (fetched ?? null);
        const recent = fetched && Array.isArray(fetched.recent) ? fetched.recent : undefined;
        const updated = recent ? { latest, recent, checkedAt: time, failedAt: null } : { latest, checkedAt: time, failedAt: null };
        const previous = cache[source.id];
        if (ok && validCache(source, updated) && (latest || !previous?.latest)) cache[source.id] = updated;
        else cache[source.id] = {
          checkedAt: previous?.checkedAt ?? null,
          latest: previous?.latest ?? null,
          ...(Array.isArray(previous?.recent) ? { recent: previous.recent } : {}),
          failedAt: time
        };
      }
      persist(current.draft, cache);
      lastRefresh = now();
      return state();
    })().finally(() => { refreshTask = null; });
    return refreshTask;
  }

  return { root, state, save, refresh, preview: id => data.catalog.previews.get(id) };
}

module.exports = { CONFIG, WorkbenchError, fixedPath, openWorkspace };

