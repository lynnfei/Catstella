'use strict';
// Validate exactly what the Windows updater will consume, without running Setup.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const version = require('../package.json').version;
const out = process.env.CATSTELLA_TAURI_INSTALLER_OUT || path.join(root, 'dist/installers');

async function verify() {
  assert.equal(require('../src-tauri/tauri.conf.json').version, version);
  const cargo = fs.readFileSync(path.join(root, 'src-tauri/Cargo.toml'), 'utf8');
  assert.equal(cargo.match(/^version\s*=\s*"([^"]+)"/m)?.[1], version);
  const name = 'Catstella-Setup-' + version + '-x64.exe';
  const file = path.join(out, name);
  const size = fs.statSync(file).size;
  assert.ok(size > 64 && size <= 150 * 1024 * 1024, 'outside updater size limit');
  const hash = createHash('sha256');
  let first = true;
  for await (const chunk of fs.createReadStream(file)) {
    if (first) assert.equal(chunk.toString('hex', 0, 2), '4d5a', 'missing MZ signature');
    first = false;
    hash.update(chunk);
  }
  const digest = hash.digest('hex');
  assert.equal(fs.readFileSync(file + '.sha256', 'ascii').trim(), digest + '  ' + name);
  console.log('PASS Windows updater package', name, size, digest);
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
