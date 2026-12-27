#!/usr/bin/env node
'use strict';
/**
 * Catstella Read-Only Pre-Release Gate (tools/release-preflight.cjs, R2 hardened)
 * Performs fail-closed static & artifact checks without modifying files, creating tags,
 * committing, pushing, or triggering releases.
 *
 * Exit code: 0 = READY_FOR_PUBLIC_RELEASE, 1 = BLOCKED_FOR_PUBLIC_RELEASE.
 *
 * Key guarantees (R2):
 *  - Fail-closed on ANY Git command failure or unparseable output (distinguishes GIT_QUERY_ERROR/UNKNOWN from DIRTY_WORKING_TREE).
 *  - Enforces required remotes (origin, upstream) and valid Catstella-web worktree linkage in blocking git check.
 *  - Public release mode NEVER auto-falls back to historical migration/validation directories.
 *  - Inspects INSIDE the actual .zip and .xpi extension archives (manifest.json version, debug-probe exclusion, personal path scan).
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const SHA40_RE = /^[0-9a-f]{40}$/i;
const PERSONAL_PATH_RE = /C:\\Users|C:\/Users|\/Users\/|\/home\/|D:\\Catstella|D:\/Catstella|D:\\Projects\\Catstella|D:\/Projects\/Catstella/i;
const TEXT_EXT_RE = /\.(?:m?js|cjs|json|html?|css|txt|md|svg)$/i;
const VALIDATION_DIR_RE = /[\\/]_Migration[\\/]|[\\/]Validation[\\/]|catstella-installer-test|catstella-web-dist/i;

function defaultGit(dir, gitArgs) {
  try {
    const out = execFileSync('git', ['-C', dir, ...gitArgs], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    return { ok: true, out: out.replace(/\r\n/g, '\n').trimEnd(), error: null };
  } catch (e) {
    return {
      ok: false,
      out: '',
      error: ((e.stderr || e.stdout || e.message || '') + '').trim() || 'git command failed'
    };
  }
}

function sha256File(filePath) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

function readZipEntries(zipPath) {
  // Parse ZIP central directory + extract entry bytes natively (method 0 Store & method 8 Deflate)
  const buf = fs.readFileSync(zipPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Invalid ZIP EOCD: ' + zipPath);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const cdSize = buf.readUInt32LE(eocd + 12);
  if (cdOffset + cdSize > buf.length) throw new Error('Corrupt ZIP central directory bounds: ' + zipPath);

  const entries = [];
  let pos = cdOffset;
  while (pos < cdOffset + cdSize) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Corrupt ZIP central directory header at ' + pos + ': ' + zipPath);
    }
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) {
      entries.push({ name, isDir: true, data: Buffer.alloc(0) });
      continue;
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error('Corrupt ZIP local file header for ' + name + ': ' + zipPath);
    }
    const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      throw new Error('Truncated ZIP entry payload for ' + name + ': ' + zipPath);
    }
    const compData = buf.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = compData;
    } else if (method === 8) {
      data = zlib.inflateRawSync(compData);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name} in ${zipPath}`);
    }
    if (data.length !== uncompSize) {
      throw new Error(`Uncompressed size mismatch for ${name}: expected ${uncompSize}, got ${data.length}`);
    }
    entries.push({ name, isDir: false, data });
  }
  return entries;
}

function normPath(p) {
  return path.resolve(p).replace(/\\/g, '/').toLowerCase();
}

function parseWorktreePorcelain(out) {
  const blocks = out.split(/\n\n+/).map(b => b.trim()).filter(Boolean);
  const wts = [];
  for (const b of blocks) {
    const wt = {};
    for (const line of b.split('\n')) {
      if (line.startsWith('worktree ')) wt.path = line.slice(9).trim();
      else if (line.startsWith('HEAD ')) wt.head = line.slice(5).trim();
      else if (line.startsWith('branch ')) wt.branch = line.slice(7).trim();
      else if (line === 'prunable' || line.startsWith('prunable ')) wt.prunable = true;
    }
    if (wt.path) wts.push(wt);
  }
  return wts;
}

function parsePorcelainStatus(res) {
  if (!res || !res.ok) return { state: 'UNKNOWN', lines: [], error: (res && res.error) || 'git status failed' };
  const rawLines = res.out ? res.out.split('\n').filter(Boolean) : [];
  for (const l of rawLines) {
    // Porcelain v1 lines are at least 4 chars: XY<space><path>
    if (l.length < 4 || l[2] !== ' ') {
      return { state: 'UNKNOWN', lines: [], error: `unparseable git status line: ${JSON.stringify(l)}` };
    }
  }
  return { state: rawLines.length === 0 ? 'CLEAN' : 'DIRTY', lines: rawLines, error: null };
}

function parseSha256SumsFile(filePath) {
  const map = new Map();
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  for (const l of lines) {
    const m = l.match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (!m) throw new Error(`Invalid SHA256SUMS line in ${filePath}: ${l}`);
    map.set(m[2].trim(), m[1].toLowerCase());
  }
  return map;
}

function runPreflight(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || path.resolve(__dirname, '..'));
  const familyRoot = path.resolve(options.familyRoot || path.resolve(repoRoot, '..'));
  const webWorktreeRoot = path.resolve(options.webWorktreeRoot || path.join(familyRoot, 'Catstella-web'));
  const webExtRoot = path.resolve(options.webExtRoot || path.join(webWorktreeRoot, 'Gemini-Web-Companion'));
  const gitFn = options.gitFn || defaultGit;

  // STRICT public release mode: NO automatic fallback to _Migration/Validation directories!
  const installerDir = path.resolve(options.installerDir || path.join(repoRoot, 'dist/installers'));
  const webDistDir = path.resolve(options.webDistDir || path.join(webExtRoot, 'dist'));
  const expectedRemotes = options.expectedRemotes || ['origin', 'upstream'];

  const checks = [];
  function addCheck(id, title, status, blocking, detail, extra = {}) {
    // status: PASS | FAIL | WARN
    checks.push({ id, title, status, blocking, detail, ...extra });
  }

  // 1. Desktop & Web versions & package names
  let dtPkg, tauriConf, cargoVer, webPkg, webManifest;
  try {
    dtPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    tauriConf = JSON.parse(fs.readFileSync(path.join(repoRoot, 'src-tauri/tauri.conf.json'), 'utf8'));
    const cargoToml = fs.readFileSync(path.join(repoRoot, 'src-tauri/Cargo.toml'), 'utf8');
    cargoVer = (cargoToml.match(/^version\s*=\s*"([^"]+)"/m) || [])[1] || '';
    webPkg = JSON.parse(fs.readFileSync(path.join(webExtRoot, 'package.json'), 'utf8'));
    webManifest = JSON.parse(fs.readFileSync(path.join(webExtRoot, 'manifest.json'), 'utf8'));
    const verOk = dtPkg.name === 'catstella' &&
      dtPkg.version === tauriConf.version &&
      dtPkg.version === cargoVer &&
      webPkg.version === webManifest.version &&
      dtPkg.version !== webPkg.version;
    addCheck('version-identity', 'Desktop 与 Web 版本/包名一致性', verOk ? 'PASS' : 'FAIL', true,
      `Desktop=${dtPkg.name}@${dtPkg.version} (tauri=${tauriConf.version}, cargo=${cargoVer}) | Web=${webPkg.name}@${webPkg.version} (manifest=${webManifest.version})`);
  } catch (e) {
    addCheck('version-identity', 'Desktop 与 Web 版本/包名一致性', 'FAIL', true, `读取版本配置失败: ${e.message}`);
    dtPkg = { name: '?', version: '?' };
    webPkg = { name: '?', version: '?' };
  }

  // 2. Workflow fixed Web tag vs expected Web source & uncommitted state (FAIL-CLOSED)
  let wfText = '';
  const wfPath = path.join(repoRoot, '.github/workflows/build-cross-platform.yml');
  try { wfText = fs.readFileSync(wfPath, 'utf8'); } catch {}
  const tagMatches = [...wfText.matchAll(/refs\/tags\/(web-source-v[^\s'"]+)/g)].map(m => m[1]);
  const uniqueTags = [...new Set(tagMatches)];

  const dtHead = gitFn(repoRoot, ['rev-parse', 'HEAD']);
  const webHead = gitFn(webWorktreeRoot, ['rev-parse', 'HEAD']);
  const webStatusRes = gitFn(webWorktreeRoot, ['status', '--porcelain=v1']);
  const webStatus = parsePorcelainStatus(webStatusRes);
  const dtStatusRes = gitFn(repoRoot, ['status', '--porcelain=v1']);
  const dtStatus = parsePorcelainStatus(dtStatusRes);

  const dtHeadValid = dtHead.ok && SHA40_RE.test(dtHead.out.trim());
  const webHeadValid = webHead.ok && SHA40_RE.test(webHead.out.trim());

  let tagSha = { ok: false, out: '', error: 'missing single workflow web-source tag' };
  if (uniqueTags.length === 1) {
    tagSha = gitFn(repoRoot, ['rev-list', '-n', '1', uniqueTags[0]]);
  }
  const tagShaValid = tagSha.ok && SHA40_RE.test(tagSha.out.trim());

  let webTagStatus = 'FAIL';
  let webTagReason = '';
  let webTagCode = 'UNKNOWN';
  if (uniqueTags.length !== 1) {
    webTagCode = 'WORKFLOW_TAG_MISSING_OR_AMBIGUOUS';
    webTagReason = `Workflow 中未找到唯一 refs/tags/web-source-v* 标签（实际: ${uniqueTags.join(', ') || '无'}）`;
  } else if (!tagShaValid || !webHeadValid || webStatus.state === 'UNKNOWN') {
    webTagCode = 'GIT_QUERY_ERROR';
    const errs = [];
    if (!tagShaValid) errs.push(`tag(${uniqueTags[0]}): ${tagSha.error || 'invalid SHA'}`);
    if (!webHeadValid) errs.push(`web HEAD: ${webHead.error || 'invalid SHA'}`);
    if (webStatus.state === 'UNKNOWN') errs.push(`web status: ${webStatus.error}`);
    webTagReason = `Git 状态未知（查询失败，按 fail-closed 阻断发布）：${errs.join('; ')}`;
  } else if (tagSha.out.trim() !== webHead.out.trim()) {
    webTagCode = 'TAG_HEAD_MISMATCH';
    webTagReason = `Workflow 固定标签 ${uniqueTags[0]} (${tagSha.out.trim().slice(0, 8)}) 与本地 Web HEAD (${webHead.out.trim().slice(0, 8)}) 不一致`;
  } else if (webStatus.state === 'DIRTY') {
    webTagCode = 'DIRTY_WORKING_TREE';
    webTagReason = `发布阻止：Workflow 固定检出 ${uniqueTags[0]} (${tagSha.out.trim().slice(0, 8)})，但本地 Web 工作树存在 ${webStatus.lines.length} 项未提交修改，直接打桌面标签将遗漏这些 Web 修复`;
  } else {
    webTagStatus = 'PASS';
    webTagCode = 'SYNCED';
    webTagReason = `Workflow 固定标签 ${uniqueTags[0]} (${tagSha.out.trim().slice(0, 8)}) 与干净 Web HEAD 一致`;
  }
  addCheck('web-tag-sync', 'Workflow 固定 Web 标签与实际 Web 源码一致性', webTagStatus, true, webTagReason, { code: webTagCode });

  // 3. Git uncommitted status + worktree + remotes (ALL ENFORCED, FAIL-CLOSED)
  const remotesRes = gitFn(repoRoot, ['remote']);
  const wtListRes = gitFn(repoRoot, ['worktree', 'list', '--porcelain']);

  const gitBlockReasons = [];
  let gitStateCode = 'CLEAN';
  let remoteList = [];
  if (!dtHeadValid) {
    gitStateCode = 'GIT_QUERY_ERROR';
    gitBlockReasons.push(`Desktop HEAD 查询失败或无效 (${dtHead.error || dtHead.out})`);
  }
  if (!webHeadValid) {
    gitStateCode = 'GIT_QUERY_ERROR';
    gitBlockReasons.push(`Web HEAD 查询失败或无效 (${webHead.error || webHead.out})`);
  }
  if (dtStatus.state === 'UNKNOWN') {
    gitStateCode = 'GIT_QUERY_ERROR';
    gitBlockReasons.push(`Desktop git status 查询失败 (UNKNOWN): ${dtStatus.error}`);
  } else if (dtStatus.state === 'DIRTY') {
    if (gitStateCode === 'CLEAN') gitStateCode = 'DIRTY_WORKING_TREE';
    gitBlockReasons.push(`Desktop 存在 ${dtStatus.lines.length} 项未提交修改`);
  }
  if (webStatus.state === 'UNKNOWN') {
    gitStateCode = 'GIT_QUERY_ERROR';
    gitBlockReasons.push(`Web git status 查询失败 (UNKNOWN): ${webStatus.error}`);
  } else if (webStatus.state === 'DIRTY') {
    if (gitStateCode === 'CLEAN') gitStateCode = 'DIRTY_WORKING_TREE';
    gitBlockReasons.push(`Web 存在 ${webStatus.lines.length} 项未提交修改`);
  }

  if (!remotesRes.ok) {
    gitStateCode = 'GIT_QUERY_ERROR';
    gitBlockReasons.push(`git remote 查询失败 (UNKNOWN): ${remotesRes.error}`);
  } else {
    remoteList = remotesRes.out.split('\n').map(s => s.trim()).filter(Boolean);
    const missingRemotes = expectedRemotes.filter(r => !remoteList.includes(r));
    if (missingRemotes.length > 0) {
      if (gitStateCode === 'CLEAN') gitStateCode = 'MISSING_REMOTES';
      gitBlockReasons.push(`缺少预期远端 [${missingRemotes.join(', ')}]（当前仅 [${remoteList.join(', ')}]）`);
    }
  }

  let hasValidWebWt = false;
  if (!wtListRes.ok) {
    gitStateCode = 'GIT_QUERY_ERROR';
    gitBlockReasons.push(`git worktree list 查询失败 (UNKNOWN): ${wtListRes.error}`);
  } else {
    const parsedWts = parseWorktreePorcelain(wtListRes.out);
    const expectedNorm = normPath(webWorktreeRoot);
    const matchedWt = parsedWts.find(w => normPath(w.path) === expectedNorm);
    if (!matchedWt) {
      if (gitStateCode === 'CLEAN') gitStateCode = 'INVALID_WORKTREE';
      gitBlockReasons.push(`worktree 列表未注册预期路径 ${webWorktreeRoot}`);
    } else if (matchedWt.prunable) {
      if (gitStateCode === 'CLEAN') gitStateCode = 'INVALID_WORKTREE';
      gitBlockReasons.push(`worktree ${webWorktreeRoot} 处于 prunable 损坏状态`);
    } else if (!matchedWt.head || !SHA40_RE.test(matchedWt.head)) {
      if (gitStateCode === 'CLEAN') gitStateCode = 'INVALID_WORKTREE';
      gitBlockReasons.push(`worktree ${webWorktreeRoot} HEAD 无效 (${matchedWt.head || 'none'})`);
    } else if (webHeadValid && matchedWt.head.toLowerCase() !== webHead.out.trim().toLowerCase()) {
      if (gitStateCode === 'CLEAN') gitStateCode = 'INVALID_WORKTREE';
      gitBlockReasons.push(`worktree 登记 HEAD (${matchedWt.head.slice(0, 8)}) 与目录内 HEAD (${webHead.out.trim().slice(0, 8)}) 不一致`);
    } else {
      hasValidWebWt = true;
    }
  }

  const gitAllOk = gitBlockReasons.length === 0;
  addCheck('git-working-tree', 'Desktop / Web Git 状态、工作树与远端完整（fail-closed）',
    gitAllOk ? 'PASS' : 'FAIL', true,
    gitAllOk
      ? `CLEAN | Desktop HEAD=${dtHead.out.trim().slice(0, 8)}, Web HEAD=${webHead.out.trim().slice(0, 8)}, remotes=[${remoteList.join(', ')}], worktree(Catstella-web)=OK`
      : `[${gitStateCode}] ${gitBlockReasons.join('；')}`,
    { code: gitStateCode });

  // 4. Web extension build artifacts (public candidate check + archive integrity + manifest version)
  const zipPath = path.join(webDistDir, 'kimino-gemini-companion-edge-chrome.zip');
  const xpiPath = path.join(webDistDir, 'kimino-gemini-companion.xpi');
  const cssPath = path.join(webDistDir, 'kimino-dream.user.css');
  const webDistIsValidation = VALIDATION_DIR_RE.test(webDistDir);

  let zipEntries = null;
  let xpiEntries = null;
  const webArtIssues = [];
  if (webDistIsValidation) {
    webArtIssues.push(`公开发行模式禁止使用历史迁移验收目录: ${webDistDir}`);
  }
  if (!fs.existsSync(zipPath)) webArtIssues.push('缺少 kimino-gemini-companion-edge-chrome.zip');
  if (!fs.existsSync(xpiPath)) webArtIssues.push('缺少 kimino-gemini-companion.xpi');
  if (!fs.existsSync(cssPath)) webArtIssues.push('缺少 kimino-dream.user.css');

  // Verify WEB-SHA256SUMS.txt or SHA256SUMS.txt if present in webDistDir
  const webSumFile = fs.existsSync(path.join(webDistDir, 'WEB-SHA256SUMS.txt'))
    ? path.join(webDistDir, 'WEB-SHA256SUMS.txt')
    : (fs.existsSync(path.join(webDistDir, 'SHA256SUMS.txt')) ? path.join(webDistDir, 'SHA256SUMS.txt') : null);
  if (webSumFile && fs.existsSync(zipPath) && fs.existsSync(xpiPath)) {
    try {
      const sums = parseSha256SumsFile(webSumFile);
      for (const [fname, fpath] of [
        ['kimino-gemini-companion-edge-chrome.zip', zipPath],
        ['kimino-gemini-companion.xpi', xpiPath],
        ['kimino-dream.user.css', cssPath]
      ]) {
        if (sums.has(fname)) {
          const actual = sha256File(fpath);
          if (actual !== sums.get(fname)) {
            webArtIssues.push(`${path.basename(webSumFile)} 哈希不匹配: ${fname}`);
          }
        }
      }
    } catch (e) {
      webArtIssues.push(`哈希清单解析失败: ${e.message}`);
    }
  }

  let zipManifestVer = null;
  let xpiManifestVer = null;
  if (fs.existsSync(zipPath)) {
    try {
      zipEntries = readZipEntries(zipPath);
      const mf = zipEntries.find(e => e.name === 'manifest.json');
      if (!mf) webArtIssues.push('.zip 内缺少 manifest.json');
      else {
        const parsed = JSON.parse(mf.data.toString('utf8'));
        zipManifestVer = parsed.version;
        if (zipManifestVer !== webPkg.version) {
          webArtIssues.push(`.zip 内 manifest.json 版本(${zipManifestVer}) != package.json(${webPkg.version})`);
        }
      }
    } catch (e) {
      webArtIssues.push(`.zip 解析失败: ${e.message}`);
    }
  }
  if (fs.existsSync(xpiPath)) {
    try {
      xpiEntries = readZipEntries(xpiPath);
      const mf = xpiEntries.find(e => e.name === 'manifest.json');
      if (!mf) webArtIssues.push('.xpi 内缺少 manifest.json');
      else {
        const parsed = JSON.parse(mf.data.toString('utf8'));
        xpiManifestVer = parsed.version;
        if (xpiManifestVer !== webPkg.version) {
          webArtIssues.push(`.xpi 内 manifest.json 版本(${xpiManifestVer}) != package.json(${webPkg.version})`);
        }
      }
    } catch (e) {
      webArtIssues.push(`.xpi 解析失败: ${e.message}`);
    }
  }

  addCheck('web-artifacts', '浏览器扩展构建产物完整性与包内 manifest 版本', webArtIssues.length === 0 ? 'PASS' : 'FAIL', true,
    webArtIssues.length === 0
      ? `目录=${webDistDir} | zip(v${zipManifestVer}, ${zipEntries.length}项), xpi(v${xpiManifestVer}, ${xpiEntries.length}项), user.css=OK`
      : `目录=${webDistDir} | 问题: ${webArtIssues.join('；')}`);

  // 5. Windows Inno installer resources
  const issPath = path.join(repoRoot, 'src-tauri/installer/catstella.iss');
  const isccPath = path.join(repoRoot, 'tools/vendor/InnoSetup/ISCC.exe');
  const idlePng = path.join(repoRoot, 'Antigravity-Cat-Widget/assets/character-packs/gemini-star-v1/frames/idle.png');
  const innoResOk = fs.existsSync(issPath) && fs.existsSync(isccPath) && fs.existsSync(idlePng);
  addCheck('inno-resources', 'Windows Inno 安装脚本与打包资源', innoResOk ? 'PASS' : 'FAIL', true,
    `catstella.iss=${fs.existsSync(issPath)}, ISCC.exe=${fs.existsSync(isccPath)}, star-pack=${fs.existsSync(idlePng)}`);

  // 6. Auto-updater required files
  const onlineRs = path.join(repoRoot, 'src-tauri/src/online.rs');
  const verifyInno = path.join(repoRoot, 'tools/verify-inno-update.cjs');
  const updaterOk = fs.existsSync(onlineRs) && fs.existsSync(verifyInno) && wfText.includes('SHA256SUMS.txt');
  addCheck('auto-updater', '自动更新校验链路所需文件', updaterOk ? 'PASS' : 'FAIL', true,
    `online.rs=${fs.existsSync(onlineRs)}, verify-inno-update.cjs=${fs.existsSync(verifyInno)}, workflow SHA256SUMS=${wfText.includes('SHA256SUMS.txt')}`);

  // 7. Release installer candidate check (NO fallback to historical validation packages!)
  const setupName = `Catstella-Setup-${dtPkg.version}-x64.exe`;
  const setupExe = path.join(installerDir, setupName);
  const setupShaFile = setupExe + '.sha256';
  const sumsFile = path.join(installerDir, 'SHA256SUMS.txt');
  const metaFile = path.join(installerDir, 'release-meta.json');
  const instIssues = [];

  if (VALIDATION_DIR_RE.test(installerDir)) {
    instIssues.push(`公开发行模式禁止回退或指向历史验收包目录: ${installerDir}`);
  }
  if (!fs.existsSync(installerDir)) {
    instIssues.push(`候选安装包目录不存在: ${installerDir}`);
  } else if (!fs.existsSync(setupExe)) {
    const others = fs.readdirSync(installerDir).filter(f => /^Catstella-Setup-.*\.exe$/i.test(f));
    instIssues.push(`未找到当前版本 ${setupName}（目录 ${installerDir} 内仅有: ${others.join(', ') || '无'}）`);
  } else {
    const st = fs.statSync(setupExe);
    const head = Buffer.alloc(2);
    const fd = fs.openSync(setupExe, 'r');
    try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); }
    const isMz = head.toString('hex') === '4d5a';
    const sizeOk = st.size > 64 && st.size <= 150 * 1024 * 1024;
    if (!isMz) instIssues.push(`${setupName} 缺少有效 PE MZ 头`);
    if (!sizeOk) instIssues.push(`${setupName} 文件体积异常 (${st.size} B)`);

    const digest = sha256File(setupExe);
    let hasVerifiedSum = false;
    if (fs.existsSync(setupShaFile)) {
      const expectedLine = fs.readFileSync(setupShaFile, 'ascii').trim();
      if (expectedLine !== `${digest}  ${setupName}`) {
        instIssues.push(`${setupName}.sha256 哈希不匹配`);
      } else {
        hasVerifiedSum = true;
      }
    }
    if (fs.existsSync(sumsFile)) {
      try {
        const sums = parseSha256SumsFile(sumsFile);
        if (!sums.has(setupName)) {
          instIssues.push(`SHA256SUMS.txt 未包含 ${setupName}`);
        } else if (sums.get(setupName) !== digest) {
          instIssues.push(`SHA256SUMS.txt 中 ${setupName} 哈希不匹配`);
        } else {
          hasVerifiedSum = true;
        }
      } catch (e) {
        instIssues.push(`SHA256SUMS.txt 解析失败: ${e.message}`);
      }
    }
    if (!hasVerifiedSum) {
      instIssues.push(`缺少 ${setupName}.sha256 或 SHA256SUMS.txt 校验清单`);
    }
    if (fs.existsSync(metaFile)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        if (meta.version && meta.version !== dtPkg.version) {
          instIssues.push(`release-meta.json 版本(${meta.version}) != Desktop 版本(${dtPkg.version})`);
        }
        if (meta.commit && dtHeadValid && meta.commit.toLowerCase() !== dtHead.out.trim().toLowerCase()) {
          instIssues.push(`release-meta.json 来源提交(${meta.commit.slice(0, 8)}) != Desktop HEAD(${dtHead.out.trim().slice(0, 8)})`);
        }
        if (meta.channel === 'validation-test' || meta.isHistoricalValidation === true) {
          instIssues.push(`release-meta.json 标记为历史/测试构建(${meta.channel || 'validation'})，禁止公开发行`);
        }
      } catch (e) {
        instIssues.push(`release-meta.json 解析失败: ${e.message}`);
      }
    }
  }
  addCheck('installer-sha256', 'Windows 安装包候选目录、来源版本、MZ 头与 SHA-256 校验',
    instIssues.length === 0 ? 'PASS' : 'FAIL', true,
    instIssues.length === 0
      ? `${setupExe} 校验通过 (MZ=true, sha256=${sha256File(setupExe).slice(0, 16)}...)`
      : instIssues.join('；'));

  // 8. Open-source licenses & asset declarations
  const legalFiles = ['LICENSE', 'NOTICE.md', 'ASSETS.md', 'PRIVACY.md'];
  const missingLegal = legalFiles.filter(f => !fs.existsSync(path.join(repoRoot, f)));
  addCheck('legal-notices', '开源许可证、隐私与素材声明', missingLegal.length === 0 ? 'PASS' : 'FAIL', true,
    missingLegal.length === 0 ? `齐备: ${legalFiles.join(', ')}` : `缺失: ${missingLegal.join(', ')}`);

  // 9. debug-probe exclusion inside BOTH .zip and .xpi archives
  if (!zipEntries || !xpiEntries) {
    addCheck('exclude-debug-probe', '正式扩展压缩包 (.zip/.xpi) 排除 debug-probe', 'FAIL', true,
      '无法读取 .zip 或 .xpi 压缩包，无法验证 debug-probe 排除');
  } else {
    const badZip = zipEntries.filter(e => /debug-probe|probe\.js/i.test(e.name)).map(e => 'zip:' + e.name);
    const badXpi = xpiEntries.filter(e => /debug-probe|probe\.js/i.test(e.name)).map(e => 'xpi:' + e.name);
    const bad = [...badZip, ...badXpi];
    addCheck('exclude-debug-probe', '正式扩展压缩包 (.zip/.xpi) 排除 debug-probe', bad.length === 0 ? 'PASS' : 'FAIL', true,
      bad.length === 0
        ? `zip(${zipEntries.length}项) + xpi(${xpiEntries.length}项) | debug-probe 命中=0`
        : `发现禁止调试探针条目: ${bad.join(', ')}`);
  }

  // 10. Personal path exclusion INSIDE BOTH .zip and .xpi archives (+ user.css)
  if (!zipEntries || !xpiEntries || !fs.existsSync(cssPath)) {
    addCheck('exclude-personal-paths', '扩展压缩包 (.zip/.xpi) 与 user.css 排除个人路径', 'FAIL', true,
      '缺少 .zip / .xpi / user.css 产物，无法完成包内个人路径扫描');
  } else {
    const hits = [];
    let scannedCount = 0;
    for (const [label, entries] of [['zip', zipEntries], ['xpi', xpiEntries]]) {
      for (const e of entries) {
        if (e.isDir || !TEXT_EXT_RE.test(e.name)) continue;
        scannedCount++;
        const txt = e.data.toString('utf8');
        if (PERSONAL_PATH_RE.test(txt)) hits.push(`${label}:${e.name}`);
      }
    }
    scannedCount++;
    if (PERSONAL_PATH_RE.test(fs.readFileSync(cssPath, 'utf8'))) hits.push('user.css:kimino-dream.user.css');
    addCheck('exclude-personal-paths', '扩展压缩包 (.zip/.xpi) 与 user.css 排除个人路径', hits.length === 0 ? 'PASS' : 'FAIL', true,
      hits.length === 0
        ? `已扫描 .zip + .xpi + user.css 共 ${scannedCount} 个包内文本文件，个人路径命中=0`
        : `包内命中个人路径 (${hits.length} 处): ${hits.join(', ')}`);
  }

  // 11. Archived pink-hair & retired store asset consistency across Desktop, Web, and archives
  try {
    const retiredIds = ['lin-cat', 'genai-pink', 'aica-clouds', 'aica-starship'];
    const retiredDigests = [
      '155257df313a86fcd8e53282781407cf80848641bcb120a36e0e674d63c2308c',
      '007c9fd09bd952e0fc2ee9641c3d0b5aa89278ee6d6bcee868703a155f53b09d',
      '7f8c969c652e95b50fcd81167eb073aa84fc797af80d2c83d6d52e5713bd4c5a',
      '0ae2ebf8a30efd6b8996764a578ffdd92b0f4d8555f0c8fe5a24ffdd73101f66'
    ];
    const catalog = JSON.parse(fs.readFileSync(path.join(repoRoot, 'online-assets/catalog.json'), 'utf8'));
    const catItems = [...(catalog.items || []), ...(catalog.characters || [])];
    const catIds = catItems.map(x => x.id);
    const catShas = catItems.map(x => String(x.sha256 || '').toLowerCase());
    const noRetiredCatalog = retiredIds.every(id => !catIds.includes(id)) && retiredDigests.every(d => !catShas.includes(d));
    const noActiveLinDir = !fs.existsSync(path.join(repoRoot, 'Antigravity-Cat-Widget/assets/character-packs/lin-cat'));
    const personalitySrc = fs.readFileSync(path.join(repoRoot, 'Antigravity-Cat-Widget/src/renderer/personality.js'), 'utf8');
    const hasPinkCompat = personalitySrc.includes('"genai-pink"') && personalitySrc.includes('"lin-cat"');
    const onlineRs = fs.readFileSync(path.join(repoRoot, 'src-tauri/src/online.rs'), 'utf8');
    const webClientJs = fs.readFileSync(path.join(webExtRoot, 'online/client.js'), 'utf8');
    const guardsAligned = retiredDigests.every(d => onlineRs.includes(d) && webClientJs.includes(d));
    const webManifestAssets = fs.readFileSync(path.join(webExtRoot, 'assets/manifest.json'), 'utf8');
    const webGalleryAssets = fs.readFileSync(path.join(webExtRoot, 'assets/gallery.json'), 'utf8');
    const webAssetsClean = retiredIds.every(id => !webManifestAssets.includes(id) && !webGalleryAssets.includes(id));
    let webArchivesClean = true;
    if (zipEntries && xpiEntries) {
      for (const entries of [zipEntries, xpiEntries]) {
        for (const e of entries) {
          if (e.isDir) continue;
          if (/assets\/(?:manifest|gallery)\.json$/i.test(e.name)) {
            const txt = e.data.toString('utf8');
            if (retiredIds.some(id => txt.includes(id))) webArchivesClean = false;
          } else if (e.name.startsWith('assets/') && retiredDigests.includes(crypto.createHash('sha256').update(e.data).digest('hex'))) {
            webArchivesClean = false;
          }
        }
      }
    }
    const archiveExpected = ['idle-chatter', 'pie-menu', 'quota-visibility', 'windows-update', 'workbench'];
    const archivePresent = archiveExpected.filter(d => fs.existsSync(path.join(familyRoot, 'Archive', d)));
    const pinkOk = noRetiredCatalog && noActiveLinDir && hasPinkCompat && guardsAligned && webAssetsClean && webArchivesClean && archivePresent.length === 5;
    addCheck('archived-assets-compat', '退役商店资产一致性、旧 ID 兼容与 5 份归档副本', pinkOk ? 'PASS' : 'FAIL', true,
      `catalog 无退役项=${noRetiredCatalog}, 双端 4 散列阻断对齐=${guardsAligned}, Web 资源/包体无退役项=${webAssetsClean && webArchivesClean}, 无活跃 lin-cat 目录=${noActiveLinDir}, 对白兼容保留=${hasPinkCompat}, Archive 副本=${archivePresent.length}/5`);
  } catch (e) {
    addCheck('archived-assets-compat', '退役商店资产一致性、旧 ID 兼容与 5 份归档副本', 'FAIL', true, `检查失败: ${e.message}`);
  }

  const blockers = checks.filter(c => c.blocking && c.status !== 'PASS');
  const releaseReady = blockers.length === 0;
  return {
    timestamp: new Date().toISOString(),
    repoRoot,
    webWorktreeRoot,
    installerDir,
    webDistDir,
    releaseReady,
    verdict: releaseReady ? 'READY_FOR_PUBLIC_RELEASE' : 'BLOCKED_FOR_PUBLIC_RELEASE',
    passedCount: checks.filter(c => c.status === 'PASS').length,
    failedCount: checks.filter(c => c.status === 'FAIL').length,
    blockers: blockers.map(b => ({ id: b.id, title: b.title, code: b.code || null, detail: b.detail })),
    checks
  };
}

module.exports = { runPreflight, readZipEntries, parsePorcelainStatus, parseWorktreePorcelain };

if (require.main === module) {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const argVal = (prefix) => {
    const hit = args.find(a => a.startsWith(prefix + '='));
    return hit ? hit.slice(prefix.length + 1) : '';
  };
  const report = runPreflight({
    installerDir: argVal('--installer-dir') || undefined,
    webDistDir: argVal('--web-dist') || undefined
  });

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`=== Catstella Pre-Release Gate (R2) ===`);
    console.log(`Verdict: ${report.verdict} (${report.passedCount}/${report.checks.length} passed, ${report.blockers.length} blocker(s))\n`);
    for (const c of report.checks) {
      console.log(`[${c.status}] ${c.id} — ${c.title}`);
      console.log(`       ${c.detail}`);
    }
    if (!report.releaseReady) {
      console.log(`\nRELEASE BLOCKED (${report.blockers.length} blocking issue(s)):`);
      for (const b of report.blockers) console.log(`  - [${b.id}] ${b.detail}`);
    }
  }
  process.exitCode = report.releaseReady ? 0 : 1;
}
