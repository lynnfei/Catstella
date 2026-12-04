'use strict';

const $ = id => document.getElementById(id);
const tabs = [...document.querySelectorAll('[role="tab"]')];
const KINDS = { theme: '主题', wallpaper: '壁纸', character: '桌宠' };
const CHECK_STATUS = { unchecked: '未检查', cached: '已检查', stale: '缓存陈旧', offline: '离线或异常' };
const formats = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
let state;
let draft;
let saved;
let currentTab = 'upstreams';
let projectId;
let lineId;
let assetId;
let groupById;
let lineById;
let itemById;
let saving = false;
let refreshing = false;
let selectedTags = new Set();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function listButton(className, selected, onSelect) {
  const button = element('button', className);
  button.type = 'button';
  button.setAttribute('aria-current', String(selected));
  button.addEventListener('click', onSelect);
  return button;
}

function replaceList(container, nodes, empty) {
  container.replaceChildren(...(nodes.length ? nodes : [element('p', 'wb-empty', empty)]));
}

function choose(container, options, value) {
  container.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
  if (options.some(([id]) => id === value)) container.value = value;
}

function setValue(input, value) {
  if (input.value !== value) input.value = value;
}

function meta(id, fields) {
  $(id).replaceChildren(...fields.flatMap(([label, value]) => [
    element('dt', '', label), element('dd', '', value)
  ]));
}

function dateText(value) {
  return value ? formats.format(new Date(value)) : '—';
}

function usedText(project) {
  return project.used || '未知';
}

async function api(route, method = 'GET', value) {
  const response = await fetch(route, {
    method,
    ...(value === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value)
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '操作失败。');
  return data;
}

function showError(message) {
  const error = $('error');
  error.textContent = message || '';
  error.hidden = !message;
}

function dirty() {
  return Boolean(draft && JSON.stringify(draft) !== JSON.stringify(saved));
}

function writable() {
  return Boolean(state && !state.configError && !saving);
}

function sync(message) {
  $('save').disabled = !writable() || !dirty();
  $('discard').disabled = saving || (!dirty() && !state?.configError);
  $('refresh').disabled = !writable() || refreshing;
  $('refresh').textContent = refreshing ? '检查中…' : '检查官方版本';
  $('status').dataset.state = dirty() ? 'draft' : 'saved';
  $('status').textContent = message || (state?.configError ? '只读 · 计划文件无效' :
    dirty() ? '有未保存草稿' : state?.persisted ? '计划已载入' : state ? '尚无保存的计划' : '正在读取工程…');
}

function install(next) {
  state = next;
  saved = structuredClone(next.draft);
  draft = structuredClone(next.draft);
  groupById = new Map(next.dialogue.groups.map(group => [group.id, group]));
  lineById = new Map(next.dialogue.lines.map(line => [line.id, line]));
  itemById = new Map(next.catalog.map(item => [item.id, item]));
  showError(next.configError);
  sync();
  render();
}

function switchTab(value, focus = false) {
  currentTab = value;
  for (const tab of tabs) {
    const panel = tab.getAttribute('aria-controls');
    const selected = panel === currentTab;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(panel).hidden = !selected;
    if (selected && focus) tab.focus();
  }
  render();
}

function render() {
  if (!state) return;
  if (currentTab === 'upstreams') renderUpstreams();
  if (currentTab === 'dialogue') renderDialogue();
  if (currentTab === 'store') renderStore();
}

function setCurrent(list, id) {
  for (const button of list.querySelectorAll('button[data-id]')) {
    button.setAttribute('aria-current', String(button.dataset.id === id));
  }
}

function renderUpstreams() {
  if (!state.upstreams.some(project => project.id === projectId)) projectId = state.upstreams[0]?.id;
  const list = $('upstream-list');
  replaceList(list, state.upstreams.map(project => {
    const row = listButton('wb-project-row', project.id === projectId, () => {
      projectId = project.id;
      setCurrent(list, projectId);
      renderProject();
    });
    row.dataset.id = project.id;
    const label = element('span', 'wb-row-name');
    const local = project.reference ? '仅调研 · ' + project.reference : '已用 ' + usedText(project);
    const followedSet = new Set(draft.plans[project.id]?.followed || []);
    const pendingCount = (project.unfollowed || []).filter(u => !followedSet.has(u.tag)).length;
    const sub = pendingCount > 0 ? local + ' · 未跟进 ' + pendingCount : local;
    label.append(element('strong', '', project.name), element('small', '', sub));
    const status = element('span', 'wb-row-status', CHECK_STATUS[project.status]);
    status.dataset.state = project.status;
    const version = project.latest?.tag || (project.checkedAt ? '暂无稳定记录' : '—');
    row.append(label, element('span', 'wb-row-version', version), status);
    return row;
  }), '暂无上游记录。');
  renderProject();
}

function renderUpstreamUpdates(project) {
  const box = $('upstream-updates');
  const summary = $('updates-summary');
  if (!box) return;
  const items = project.unfollowed || [];
  const followed = new Set(draft.plans[project.id]?.followed || []);
  const pending = items.filter(item => !followed.has(item.tag)).length;
  if (summary) {
    summary.textContent = items.length ? ('未跟进 ' + pending + ' / 共 ' + items.length) : '已与上游对齐';
  }
  if (!items.length) {
    box.replaceChildren(element('p', 'wb-empty', project.checkedAt ? '当前没有未跟进的新版本条目。' : '点击上方「检查官方版本」拉取最新条目。'));
    return;
  }
  box.replaceChildren(...items.map(item => {
    const isFollowed = followed.has(item.tag);
    const card = element('div', 'wb-update-card' + (isFollowed ? ' is-followed' : ''));
    const left = element('div', 'wb-update-info');
    const title = element('a', 'wb-update-tag', item.tag);
    title.href = item.url;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
    const metaText = (item.kind === 'release' ? '稳定发布' : '标签') + (item.publishedAt ? ' · ' + dateText(item.publishedAt) : '');
    left.append(title, element('small', '', metaText));
    const btn = element('button', 'wb-update-toggle', isFollowed ? '已划掉 · 撤销' : '标记已参考/合并');
    btn.type = 'button';
    btn.disabled = !writable();
    btn.setAttribute('aria-pressed', String(isFollowed));
    btn.addEventListener('click', () => toggleFollowedTag(project.id, item.tag));
    card.append(left, btn);
    return card;
  }));
}

function toggleFollowedTag(id, tag) {
  if (!writable()) return;
  const prev = draft.plans[id] || {};
  const set = new Set(prev.followed || []);
  if (!set.delete(tag)) set.add(tag);
  const followed = [...set];
  const scope = prev.scope || '';
  const reason = prev.reason || '';
  const next = {};
  if (scope || reason) { next.scope = scope; next.reason = reason; }
  if (followed.length) next.followed = followed;
  if (Object.keys(next).length) draft.plans[id] = next;
  else delete draft.plans[id];
  renderUpstreams();
  showError(null);
  sync();
}

function renderProject() {
  const project = state.upstreams.find(item => item.id === projectId);
  if (!project) return;
  const plan = draft.plans[project.id];
  $('project-name').textContent = project.name;
  $('project-plan').hidden = !plan;
  $('project-detail').textContent = project.detail;
  meta('project-meta', [
    ['已用版本', usedText(project)],
    ...(project.reference ? [['调研基线', project.reference]] : []),
    ['依据', project.evidence.join(' · ')],
    ['检查时间', dateText(project.checkedAt)],
    ...(project.failedAt ? [['失败时间', dateText(project.failedAt)]] : []),
    ...(project.latest ? [['官方记录', project.latest.kind === 'release' ? '稳定发布' : '稳定标签'],
      ...(project.latest.publishedAt ? [['发布时间', dateText(project.latest.publishedAt)]] : [])] : [])
  ]);
  $('project-repo').href = project.repositoryUrl;
  $('project-release').hidden = !project.latest;
  if (project.latest) $('project-release').href = project.latest.url;
  else $('project-release').removeAttribute('href');
  renderUpstreamUpdates(project);
  setValue($('plan-scope'), plan?.scope || '');
  setValue($('plan-reason'), plan?.reason || '');
  $('plan-scope').disabled = $('plan-reason').disabled = !writable();
  $('clear-plan').disabled = !writable() || !plan;
}

function updatePlan() {
  if (!writable() || !projectId) return;
  const scope = $('plan-scope').value;
  const reason = $('plan-reason').value;
  const followed = draft.plans[projectId]?.followed || [];
  const next = {};
  if (scope || reason) { next.scope = scope; next.reason = reason; }
  if (followed.length) next.followed = followed;
  if (Object.keys(next).length) draft.plans[projectId] = next;
  else delete draft.plans[projectId];
  $('clear-plan').disabled = !draft.plans[projectId];
  $('project-plan').hidden = !draft.plans[projectId];
  showError(null);
  sync();
}

function effectiveLine(line) {
  return { ...line, ...draft.dialogue[line.id] };
}

function search(value) { return value.trim().toLocaleLowerCase(); }

function lineTags(line) {
  const grp = groupById.get(line.group);
  const auto = [];
  if (grp) {
    const shortLabel = grp.label.replace(/^[^·]+·\s*/, '').trim();
    auto.push({ key: 'group:' + shortLabel, label: shortLabel, kind: 'group' });
  }
  const tokensFound = [...new Set((line.text.match(/\{[^{}]+\}/g) || []).map(t => t.startsWith('{user:') ? '{user}' : t))];
  for (const tok of tokensFound) {
    auto.push({ key: 'token:' + tok, label: tok, kind: 'token' });
  }
  if (Array.isArray(line.forms) && line.forms.length) {
    const FORM_NAMES = { violet: '[violet] 紫毛', pink: '[pink] 粉毛', neon: '[neon] 霓音', rainbow: '[rainbow] 彩虹', 'lin-cat': '[pink] 粉毛', 'gemini-star-v1': '[violet] 紫毛' };
    for (const f of line.forms) {
      auto.push({ key: 'form:' + f, label: FORM_NAMES[f] || ('[' + f + ']'), kind: 'custom' });
    }
  }
  const custom = (draft.dialogue[line.id]?.tags || []).map(tag => ({
    key: 'custom:' + tag.toLocaleLowerCase(),
    label: tag,
    kind: 'custom'
  }));
  return [...auto, ...custom];
}

function renderTagBar() {
  const locale = $('locale').value;
  const bar = $('dialogue-tags-bar');
  if (!bar) return;
  const tagMap = new Map();
  const customSuggestions = new Set();
  for (const rawLine of state.dialogue.lines) {
    const line = effectiveLine(rawLine);
    if (line.locale !== locale) continue;
    for (const tag of lineTags(line)) {
      const existing = tagMap.get(tag.key);
      if (existing) existing.count++;
      else tagMap.set(tag.key, { ...tag, count: 1 });
      if (tag.kind === 'custom') customSuggestions.add(tag.label);
    }
  }
  for (const key of [...selectedTags]) {
    if (!tagMap.has(key)) selectedTags.delete(key);
  }
  const datalist = $('tag-suggestions');
  if (datalist) {
    datalist.replaceChildren(...[...customSuggestions].sort().map(label => {
      const opt = document.createElement('option');
      opt.value = label;
      return opt;
    }));
  }
  const order = { custom: 0, group: 1, token: 2 };
  const sorted = [...tagMap.values()].sort((a, b) =>
    order[a.kind] - order[b.kind] || b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'));
  const nodes = [];
  const allBtn = element('button', 'wb-tag-pill wb-tag-all', '全部标签');
  allBtn.type = 'button';
  allBtn.setAttribute('aria-pressed', String(selectedTags.size === 0));
  allBtn.addEventListener('click', () => {
    selectedTags.clear();
    renderTagBar();
    renderLineList();
    renderLine();
  });
  nodes.push(allBtn);
  for (const tag of sorted) {
    const btn = element('button', 'wb-tag-pill');
    btn.type = 'button';
    btn.dataset.kind = tag.kind;
    btn.setAttribute('aria-pressed', String(selectedTags.has(tag.key)));
    btn.title = '点击单选 · 按住 Ctrl 点击多选';
    btn.append(element('span', 'wb-tag-dot'), element('span', '', tag.label), element('span', 'wb-tag-num', String(tag.count)));
    btn.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey) {
        if (!selectedTags.delete(tag.key)) selectedTags.add(tag.key);
      } else {
        if (selectedTags.size === 1 && selectedTags.has(tag.key)) selectedTags.clear();
        else { selectedTags.clear(); selectedTags.add(tag.key); }
      }
      renderTagBar();
      renderLineList();
      renderLine();
    });
    nodes.push(btn);
  }
  nodes.push(element('span', 'wb-tag-hint', '点击单选 · Ctrl+点击多选'));
  bar.replaceChildren(...nodes);
}

function renderDialogue() {
  const groups = state.dialogue.groups;
  const locales = [...new Set(groups.map(group => group.locale))];
  choose($('locale'), locales.map(locale => [locale, locale]), $('locale').value || locales[0]);
  renderGroupFilter();
  renderTagBar();
  renderLineList();
  renderLine();
}

function renderGroupFilter() {
  const locale = $('locale').value;
  choose($('dialogue-group'), [['', '全部分组'], ...state.dialogue.groups
    .filter(group => group.locale === locale).map(group => [group.id, group.label])], $('dialogue-group').value);
}

function renderLineList(reselect = true) {
  const locale = $('locale').value;
  const group = $('dialogue-group').value;
  const query = search($('dialogue-search').value);
  const visible = state.dialogue.lines.map(effectiveLine).filter(line => {
    if (line.locale !== locale) return false;
    if (group && line.group !== group) return false;
    const tags = lineTags(line);
    if (selectedTags.size > 0) {
      const keys = new Set(tags.map(t => t.key));
      for (const req of selectedTags) if (!keys.has(req)) return false;
    }
    if (query) {
      const hay = search(line.text + ' ' + (line.note || '') + ' ' + tags.map(t => t.label).join(' '));
      if (!hay.includes(query)) return false;
    }
    return true;
  });
  if (reselect && !visible.some(line => line.id === lineId)) lineId = visible[0]?.id;
  $('line-count').textContent = visible.length + ' 条台词';
  const list = $('dialogue-list');
  replaceList(list, visible.map(line => {
    const patch = draft.dialogue[line.id];
    const isRemoved = patch?.action === 'remove';
    const row = listButton('wb-line-row' + (isRemoved ? ' is-removed' : ''), line.id === lineId, () => {
      lineId = line.id;
      setCurrent(list, lineId);
      renderLine();
    });
    row.dataset.id = line.id;
    const label = element('span', 'wb-row-name');
    const tagsWrap = element('span', 'wb-row-tags');
    for (const tag of lineTags(line)) {
      const chip = element('span', 'wb-chip', tag.label);
      chip.dataset.kind = tag.kind;
      tagsWrap.append(chip);
    }
    if (patch?.note) {
      const noteChip = element('span', 'wb-chip', '📝 备注');
      noteChip.dataset.kind = 'note';
      tagsWrap.append(noteChip);
    }
    label.append(element('strong', '', line.text), tagsWrap);
    const statusText = isRemoved ? '待移除' : (patch ? '已修改' : '');
    const statusEl = element('span', 'wb-row-status', statusText);
    if (isRemoved) statusEl.dataset.state = 'remove';
    else if (patch) statusEl.dataset.state = 'edited';
    row.append(label, statusEl);
    return row;
  }), '没有符合筛选的台词。');
}

function renderLine() {
  const line = lineById.get(lineId);
  const available = Boolean(line && writable());
  const patch = draft.dialogue[lineId];
  const isRemoved = patch?.action === 'remove';
  $('line-text').disabled = $('line-group').disabled = !available;
  if ($('line-tag-input')) $('line-tag-input').disabled = !available;
  if ($('add-tag')) $('add-tag').disabled = !available;
  if ($('line-note')) $('line-note').disabled = !available;
  if ($('toggle-remove-line')) {
    $('toggle-remove-line').disabled = !available;
    $('toggle-remove-line').setAttribute('aria-pressed', String(isRemoved));
    $('toggle-remove-line').textContent = isRemoved ? '取消待移除' : '标记待移除';
  }
  $('reset-line').disabled = !available || !patch;
  $('line-edited').hidden = !patch;
  $('line-edited').textContent = isRemoved ? '待移除' : '已修改';
  $('line-edited').dataset.state = isRemoved ? 'remove' : 'edited';
  setValue($('line-text'), line ? effectiveLine(line).text : '');
  if ($('line-note')) setValue($('line-note'), patch?.note || '');
  if (!line) {
    choose($('line-group'), []);
    $('line-source').textContent = '选择一条台词开始编辑。';
    $('line-tokens').textContent = '';
    if ($('line-tags')) $('line-tags').replaceChildren();
    return;
  }
  const eff = effectiveLine(line);
  const sourceGroup = groupById.get(line.group);
  const options = sourceGroup.family === 'chatter'
    ? state.dialogue.groups.filter(group => group.family === 'chatter' && group.source === sourceGroup.source)
    : [sourceGroup];
  choose($('line-group'), options.map(group => [group.id, group.label]), eff.group);
  $('line-group').disabled = !available || options.length < 2;
  $('line-source').textContent = line.locale + ' · ' + sourceGroup.label + (line.sourceId ? ' · ' + line.sourceId : '');
  const tokens = line.text.match(/\{[^{}]+\}/g);
  $('line-tokens').textContent = tokens ? '保留占位符 ' + tokens.join('、') : '';
  const tagBox = $('line-tags');
  if (tagBox) {
    tagBox.replaceChildren(...lineTags(eff).map(tag => {
      const chip = element('span', 'wb-chip');
      chip.dataset.kind = tag.kind;
      chip.append(element('span', '', tag.label));
      if (tag.kind === 'custom' && available) {
        const rm = element('button', 'wb-chip-rm', '×');
        rm.type = 'button';
        rm.setAttribute('aria-label', '移除标签 ' + tag.label);
        rm.addEventListener('click', () => removeLineTag(tag.label));
        chip.append(rm);
      }
      return chip;
    }));
  }
}

function updateLine(overrides = {}) {
  const line = lineById.get(lineId);
  if (!line || !writable()) return;
  const prev = draft.dialogue[line.id] || {};
  const patch = {};
  if ($('line-text').value !== line.text) patch.text = $('line-text').value;
  if ($('line-group').value !== line.group) patch.group = $('line-group').value;
  const tags = Array.isArray(overrides.tags) ? overrides.tags : (prev.tags || []);
  if (tags.length) patch.tags = tags;
  const action = Object.hasOwn(overrides, 'action') ? overrides.action : prev.action;
  if (action === 'remove') patch.action = 'remove';
  const noteVal = ($('line-note')?.value || '').trim();
  if (noteVal) patch.note = noteVal;
  const changed = Object.keys(patch).length !== 0;
  if (changed) draft.dialogue[line.id] = patch;
  else delete draft.dialogue[line.id];
  renderTagBar();
  renderLineList(false);
  renderLine();
  showError(null);
  sync();
}

function addLineTag() {
  const line = lineById.get(lineId);
  const input = $('line-tag-input');
  if (!line || !input || !writable()) return;
  const val = input.value.trim();
  if (!val) return;
  const current = [...(draft.dialogue[line.id]?.tags || [])];
  if (current.length >= 12) { showError('每条台词最多 12 个自定义标签。'); return; }
  if (!current.some(t => t.toLocaleLowerCase() === val.toLocaleLowerCase())) {
    current.push(val.slice(0, 24));
    updateLine({ tags: current });
  }
  input.value = '';
}

function removeLineTag(tag) {
  const line = lineById.get(lineId);
  if (!line || !writable()) return;
  const next = (draft.dialogue[line.id]?.tags || []).filter(t => t !== tag);
  updateLine({ tags: next });
}

function visibleAssets() {
  const kind = $('store-kind').value;
  const onlyFeatured = $('recommended-only').checked;
  const query = search($('store-search').value);
  return draft.store.order.map(id => itemById.get(id)).filter(item =>
    (!kind || item.kind === kind) &&
    (!onlyFeatured || draft.store.featured.includes(item.id)) &&
    search(item.name + ' ' + item.id).includes(query));
}

function preview(item) {
  const tile = element('div', 'wb-preview');
  tile.dataset.kind = item.kind;
  if (item.preview) {
    const image = element('img');
    image.src = item.preview;
    image.alt = '';
    image.loading = 'lazy';
    tile.append(image);
  } else {
    if (item.theme) tile.dataset.palette = item.theme.palette;
    tile.append(element('span', '', item.theme ? '✦' : '◇'));
  }
  return tile;
}

function renderStore(focusSelected = false) {
  const visible = visibleAssets();
  if (!visible.some(item => item.id === assetId)) assetId = visible[0]?.id;
  const list = $('store-list');
  $('store-count').textContent = visible.length + ' 个素材';
  replaceList(list, visible.map(item => {
    const button = listButton('wb-asset', item.id === assetId, () => {
      assetId = item.id;
      setCurrent(list, assetId);
      renderAsset(visible);
    });
    button.dataset.id = item.id;
    const label = element('span', 'wb-row-name');
    const recommended = draft.store.featured.includes(item.id);
    label.append(element('strong', '', item.name), element('small', '', KINDS[item.kind] + (recommended ? ' · 推荐' : '')));
    button.append(preview(item), label);
    return button;
  }), '没有符合筛选的素材。');
  renderAsset(visible);
  if (focusSelected) (list.querySelector('[aria-current="true"]') || $('store-kind')).focus();
}

function stagePreview(item) {
  const stage = element('div', 'wb-stage');
  stage.dataset.kind = item.kind;
  if (item.theme) stage.dataset.palette = item.theme.palette;
  if (item.kind === 'wallpaper' && item.preview) {
    const bg = element('img', 'wb-stage-bg');
    bg.src = item.preview;
    bg.alt = '';
    stage.append(bg);
  }
  const chrome = element('div', 'wb-stage-chrome');
  chrome.append(element('span', 'wb-stage-sidebar'), element('span', 'wb-stage-body'));
  const body = chrome.lastChild;
  const userBubble = element('div', 'wb-stage-user', '帮我看一下这套主题效果喵～');
  const aiCard = element('div', 'wb-stage-ai', '唔姆！毛玻璃叠层与可读性已就位 ✨');
  const composer = element('div', 'wb-stage-composer', '有问必答，@ 提及，/ 唤起操作');
  body.append(userBubble, aiCard, composer);
  stage.append(chrome);
  if (item.kind === 'character' && item.preview) {
    const petWrap = element('div', 'wb-stage-pet');
    const bubble = element('div', 'wb-stage-pet-bubble', '杂鱼君，这套立绘怎么样喵？');
    const sprite = element('img', 'wb-stage-pet-img');
    sprite.src = item.preview;
    sprite.alt = '';
    petWrap.append(bubble, sprite);
    stage.append(petWrap);
  }
  return stage;
}

function renderAsset(visible) {
  const item = itemById.get(assetId);
  const index = visible.findIndex(asset => asset.id === assetId);
  const enabled = Boolean(item && writable());
  const recommended = Boolean(item && draft.store.featured.includes(item.id));
  $('asset-preview').replaceChildren(...(item ? [stagePreview(item)] : []));
  $('asset-name').textContent = item?.name || '选择素材';
  $('asset-kind').textContent = KINDS[item?.kind] || '';
  $('asset-kind').hidden = !item;
  $('asset-description').textContent = item?.description || '';
  meta('asset-meta', item ? [
    ['ID', item.id],
    ...(item.credit ? [['署名', item.credit]] : []),
    ...(item.updatedAt ? [['素材日期', item.updatedAt]] : []),
    ...(item.theme ? [['预览配色', item.theme.palette + ' · ' + item.theme.opacity + '%']] : []),
    ...(item.pack ? [['系列', item.pack]] : [])
  ] : []);
  $('feature').disabled = !enabled;
  $('feature').textContent = recommended ? '撤销推荐' : '设为推荐';
  $('feature').setAttribute('aria-pressed', String(recommended));
  $('asset-up').disabled = !enabled || index <= 0;
  $('asset-down').disabled = !enabled || index < 0 || index >= visible.length - 1;
  $('asset-position').textContent = index < 0 ? '' : '当前筛选顺序 ' + (index + 1) + ' / ' + visible.length;
}

function updateFeatured() {
  if (!writable() || !assetId) return;
  const selected = new Set(draft.store.featured);
  if (!selected.delete(assetId)) selected.add(assetId);
  draft.store.featured = draft.store.order.filter(id => selected.has(id));
  renderStore($('recommended-only').checked);
  showError(null);
  sync();
}

function moveAsset(delta) {
  if (!writable()) return;
  const visible = visibleAssets();
  const index = visible.findIndex(item => item.id === assetId);
  const neighbor = visible[index + delta];
  if (index < 0 || !neighbor) return;
  const order = draft.store.order;
  const from = order.indexOf(assetId);
  const to = order.indexOf(neighbor.id);
  [order[from], order[to]] = [order[to], order[from]];
  renderStore();
  showError(null);
  sync();
}

async function save() {
  if (!writable() || !dirty()) return;
  saving = true;
  sync('正在保存…');
  render();
  let message = null;
  try {
    install(await api('/api/draft', 'PUT', { revision: state.revision, draft }));
    message = '计划已保存';
  } catch (error) {
    showError(error.message);
  } finally {
    saving = false;
    sync(message);
    render();
  }
}

async function discard() {
  if (saving) return;
  saving = true;
  sync('正在重新载入…');
  render();
  let message = null;
  try {
    install(await api('/api/state'));
    if (!state.configError) message = '已重新载入保存内容';
  } catch (error) {
    showError(error.message);
  } finally {
    saving = false;
    sync(message);
    render();
  }
}

async function refresh() {
  if (refreshing || !writable()) return;
  refreshing = true;
  showError(null);
  sync('正在检查上游…');
  let message = null;
  try {
    const next = await api('/api/upstreams/refresh', 'POST', {});
    if (dirty() || saving) {
      state.upstreams = next.upstreams;
      state.persisted = next.persisted;
      render();
    } else {
      install(next);
    }
    const offline = state.upstreams.filter(project => project.status === 'offline').length;
    message = offline ? '检查完成 · ' + offline + ' 个来源未能读取' : '官方记录已检查';
  } catch (error) {
    showError(error.message);
  } finally {
    refreshing = false;
    sync(message);
  }
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => switchTab(tab.getAttribute('aria-controls')));
  tab.addEventListener('keydown', event => {
    const next = { ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    switchTab(tabs[next].getAttribute('aria-controls'), true);
  });
}
$('theme').addEventListener('click', () => {
  const html = document.documentElement;
  html.dataset.mode = html.dataset.mode === 'dark' ? 'light' : 'dark';
});
$('plan-scope').addEventListener('input', updatePlan);
$('plan-reason').addEventListener('input', updatePlan);
$('clear-plan').addEventListener('click', () => {
  if (!writable()) return;
  delete draft.plans[projectId];
  showError(null);
  renderProject();
  sync();
});
$('locale').addEventListener('change', renderDialogue);
$('dialogue-group').addEventListener('change', () => { renderLineList(); renderLine(); });
$('dialogue-search').addEventListener('input', () => { renderLineList(); renderLine(); });
$('line-text').addEventListener('input', () => updateLine());
$('line-group').addEventListener('change', () => updateLine());
$('line-note').addEventListener('input', () => updateLine());
$('toggle-remove-line').addEventListener('click', () => {
  if (!writable() || !lineId) return;
  const isRemoved = draft.dialogue[lineId]?.action === 'remove';
  updateLine({ action: isRemoved ? null : 'remove' });
});
$('add-tag').addEventListener('click', addLineTag);
$('line-tag-input').addEventListener('keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); addLineTag(); }
});
$('reset-line').addEventListener('click', () => {
  if (!writable()) return;
  delete draft.dialogue[lineId];
  showError(null);
  renderTagBar();
  renderLineList(false);
  renderLine();
  sync();
});
$('store-kind').addEventListener('change', () => renderStore());
$('recommended-only').addEventListener('change', () => renderStore());
$('store-search').addEventListener('input', () => renderStore());
$('feature').addEventListener('click', updateFeatured);
$('asset-up').addEventListener('click', () => moveAsset(-1));
$('asset-down').addEventListener('click', () => moveAsset(1));
$('save').addEventListener('click', save);
$('discard').addEventListener('click', discard);
$('refresh').addEventListener('click', refresh);
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void save();
  }
});
window.addEventListener('beforeunload', event => {
  if (dirty()) { event.preventDefault(); event.returnValue = true; }
});

sync();
api('/api/state').then(install).catch(error => {
  showError(error.message);
  sync('无法载入工程');
});

