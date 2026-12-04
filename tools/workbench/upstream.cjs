'use strict';

const DAY = 24 * 60 * 60 * 1000;
const API = 'https://api.github.com/repos/';
const TAG_MAX = 80;
const PROJECTS = [
  { id: 'tauri', name: 'Tauri', repo: 'tauri-apps/tauri', prefix: 'tauri-v',
    evidence: ['src-tauri/Cargo.lock'], detail: '桌面运行时' },
  { id: 'ws', name: 'ws', repo: 'websockets/ws',
    evidence: ['NOTICE.md', 'shared/vendor/ws/package.json'], detail: '仓库内的 WebSocket 库' },
  { id: 'localization', name: 'Antigravity Chinese Localization',
    repo: 'antigravity-cn-community/Antigravity-Chinese-Localization', evidence: ['NOTICE.md', 'docs/REFERENCES.md'],
    detail: '已筛选合入词条。采用的上游版本或提交缺少精确记录。' },
  { id: 'star-suite', name: 'Antigravity Star Suite', repo: 'Monokumakuki/Antigravity-Star-Suite',
    evidence: ['docs/ROADMAP.md'], detail: '路线图记录借鉴过 v0.2.14 的窗口跟随。当前采用的提交未知。' },
  { id: 'codex-maid', name: 'Codex Maid Widget', repo: 'Feeesack/codex-maid-widget',
    evidence: ['NOTICE.md', 'Antigravity-Cat-Widget/assets/audio/codex-maid-widget/upstream/NOTICE'],
    detail: '版本记录适用于复用的音效。' },
  { id: 'agy-hub', name: 'Antigravity Chinese · AGY Hub', repo: '3169657175/Antigravity-Chinese',
    evidence: ['docs/REFERENCES.md'], detail: '仅有调研记录，参考基线 v1.4.7。', reference: 'v1.4.7' }
];

function readProjects(read) {
  const lock = read('src-tauri/Cargo.lock');
  const notice = read('NOTICE.md');
  const versions = {
    tauri: lock.match(/^\[\[package\]\]\r?\nname = "tauri"\r?\nversion = "([^"]+)"/m)?.[1],
    ws: JSON.parse(read('shared/vendor/ws/package.json')).version,
    'codex-maid': notice.match(/\*\*Codex Maid Widget ([0-9]+\.[0-9]+\.[0-9]+)\*\*/)?.[1]
  };
  return PROJECTS.map(project => ({
    ...project,
    used: versions[project.id] || null,
    repositoryUrl: 'https://github.com/' + project.repo
  }));
}

function versionParts(project, tag) {
  if (typeof tag !== 'string' || tag.length > TAG_MAX) return null;
  if (project.prefix && !tag.startsWith(project.prefix)) return null;
  const version = project.prefix ? tag.slice(project.prefix.length) : tag.replace(/^v/, '');
  if (!/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/.test(version)) return null;
  return version.split('.').map(Number);
}

function canonicalDate(value) {
  if (typeof value !== 'string' || value.length > 30) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value ? value : null;
}

function releaseLink(project, kind, tag) {
  const path = kind === 'release' ? '/releases/tag/' : '/tree/';
  return project.repositoryUrl + path + encodeURIComponent(tag);
}

function compareParts(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function baselineParts(project) {
  const raw = project.used || project.reference;
  if (!raw) return null;
  const cleaned = raw.replace(/^v/, '');
  if (!/^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/.test(cleaned)) return null;
  return cleaned.split('.').map(Number);
}

function pickStableList(project, entries, kind) {
  if (!Array.isArray(entries)) throw new Error('Invalid upstream response');
  const seen = new Set();
  const releases = entries.flatMap(entry => {
    const tag = kind === 'release' ? entry?.tag_name : entry?.name;
    const parts = versionParts(project, tag);
    if (!parts || seen.has(tag) || (kind === 'release' && (entry.draft !== false || entry.prerelease !== false))) return [];
    seen.add(tag);
    const published = typeof entry.published_at === 'string' ? Date.parse(entry.published_at) : NaN;
    return [{
      tag, kind, parts,
      publishedAt: Number.isFinite(published) ? new Date(published).toISOString() : null
    }];
  });
  releases.sort((left, right) => compareParts(right.parts, left.parts));
  if (!releases.length) return null;
  const base = baselineParts(project);
  const newer = base ? releases.filter(item => compareParts(item.parts, base) > 0) : releases;
  const recent = newer.slice(0, 8).map(({ tag, kind: source, publishedAt }) => ({ tag, kind: source, publishedAt }));
  const { tag, kind: source, publishedAt } = releases[0];
  return { latest: { tag, kind: source, publishedAt }, recent };
}

async function fetchList(url, fetchImpl) {
  const response = await fetchImpl(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'Catstella-local-workbench' }
  });
  if (!response.ok) throw new Error('Upstream HTTP ' + response.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error('Upstream response too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function inspectProjectWithRecent(project, fetchImpl = fetch) {
  const endpoint = API + project.repo;
  const releases = await fetchList(endpoint + '/releases?per_page=25', fetchImpl);
  const release = pickStableList(project, releases, 'release');
  if (release) return release;
  return pickStableList(project, await fetchList(endpoint + '/tags?per_page=25', fetchImpl), 'tag');
}

async function inspectProject(project, fetchImpl = fetch) {
  const result = await inspectProjectWithRecent(project, fetchImpl);
  return result ? result.latest : null;
}

function validReleaseRecord(project, item) {
  return Boolean(item && typeof item === 'object' && !Array.isArray(item) &&
    Object.keys(item).length === 3 &&
    ['release', 'tag'].includes(item.kind) && versionParts(project, item.tag) &&
    (item.publishedAt === null || canonicalDate(item.publishedAt)));
}

function validCache(project, entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      Object.keys(entry).some(key => !['checkedAt', 'failedAt', 'latest', 'recent'].includes(key))) return false;
  if (entry.checkedAt !== null && !canonicalDate(entry.checkedAt)) return false;
  if (entry.failedAt !== null && !canonicalDate(entry.failedAt)) return false;
  if (!entry.checkedAt && !entry.failedAt) return false;
  if (entry.recent !== undefined) {
    if (!Array.isArray(entry.recent) || entry.recent.length > 8 ||
        entry.recent.some(item => !validReleaseRecord(project, item))) return false;
  }
  const latest = entry.latest;
  return latest === null || Boolean(entry.checkedAt && validReleaseRecord(project, latest));
}

function cacheView(project, entry, now) {
  if (!entry) return { status: 'unchecked', checkedAt: null, failedAt: null, latest: null, unfollowed: [] };
  const checkedAt = entry.checkedAt;
  const status = entry.failedAt ? 'offline' : now - Date.parse(checkedAt) >= DAY ? 'stale' : 'cached';
  const latest = entry.latest && { ...entry.latest, url: releaseLink(project, entry.latest.kind, entry.latest.tag) };
  let sourceList = Array.isArray(entry.recent) ? entry.recent : null;
  if (!sourceList) {
    const base = baselineParts(project);
    const latestParts = entry.latest ? versionParts(project, entry.latest.tag) : null;
    if (entry.latest && (!base || (latestParts && compareParts(latestParts, base) > 0))) {
      sourceList = [entry.latest];
    } else {
      sourceList = [];
    }
  }
  const unfollowed = sourceList.map(item => ({ ...item, url: releaseLink(project, item.kind, item.tag) }));
  return { status, checkedAt, failedAt: entry.failedAt, latest, unfollowed };
}

module.exports = { readProjects, inspectProject, inspectProjectWithRecent, validCache, cacheView };

