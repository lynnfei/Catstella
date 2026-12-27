'use strict';

const fs = require('node:fs');
const path = require('node:path');

const START_MARKER = '/* @locales-start */';
const END_MARKER = '/* @locales-end */';

function loadLocaleDirectory(localesDir) {
  const dictionaries = {};
  const meta = {};
  if (!fs.existsSync(localesDir)) return { dictionaries, meta };
  const files = fs.readdirSync(localesDir)
    .filter(name => /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*\.json$/.test(name))
    .sort();
  for (const file of files) {
    const fullPath = path.join(localesDir, file);
    const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const code = typeof raw.locale === 'string' && raw.locale.trim()
      ? raw.locale.trim()
      : file.replace(/\.json$/i, '');
    const messages = raw && typeof raw.messages === 'object' && !Array.isArray(raw.messages)
      ? raw.messages
      : {};
    dictionaries[code] = messages;
    meta[code] = {
      locale: code,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : code,
      nativeName: typeof raw.nativeName === 'string' && raw.nativeName.trim() ? raw.nativeName.trim() : code,
      count: Object.keys(messages).length
    };
  }
  return { dictionaries, meta };
}

function syncTarget(localesDir, targetJsPath) {
  const { dictionaries, meta } = loadLocaleDirectory(localesDir);
  if (!fs.existsSync(targetJsPath)) {
    throw new Error(`Target i18n runtime not found: ${targetJsPath}`);
  }
  const source = fs.readFileSync(targetJsPath, 'utf8');
  const startIdx = source.indexOf(START_MARKER);
  const endIdx = source.indexOf(END_MARKER);
  if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) {
    throw new Error(`Locale markers missing in ${targetJsPath}`);
  }
  const payload = JSON.stringify(dictionaries, null, 2)
    .split('\n')
    .map((line, idx) => (idx === 0 ? line : '  ' + line))
    .join('\n');
  const next = source.slice(0, startIdx + START_MARKER.length) + '\n  ' + payload + '\n  ' + source.slice(endIdx);
  if (next !== source) {
    const tmp = `${targetJsPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, next, 'utf8');
    fs.renameSync(tmp, targetJsPath);
  }
  return { targetJsPath, locales: Object.values(meta) };
}

function syncAll(root = path.resolve(__dirname, '..'), { includeWeb = true } = {}) {
  const results = [];
  results.push(syncTarget(
    path.join(root, 'locales'),
    path.join(root, 'src-tauri', 'settings-hud', 'i18n.js')
  ));
  if (includeWeb) {
    const webRoot = path.resolve(root, '..', 'Catstella-web', 'Gemini-Web-Companion');
    const webLocales = path.join(webRoot, 'locales');
    const webTarget = path.join(webRoot, 'content', 'i18n.js');
    if (fs.existsSync(webLocales) && fs.existsSync(webTarget)) {
      results.push(syncTarget(webLocales, webTarget));
    }
  }
  return results;
}

if (require.main === module) {
  const includeWeb = !process.argv.includes('--desktop-only');
  const results = syncAll(path.resolve(__dirname, '..'), { includeWeb });
  console.log(JSON.stringify({ ok: true, results }, null, 2));
}

module.exports = { loadLocaleDirectory, syncTarget, syncAll, START_MARKER, END_MARKER };
