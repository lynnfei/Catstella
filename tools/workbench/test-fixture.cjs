'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SOURCE_ROOT = path.resolve(__dirname, '../..');

function fixture() {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'catstella-workbench-test-'));
  for (const entry of [
    'NOTICE.md', 'src-tauri/Cargo.lock', 'shared/vendor/ws/package.json',
    'Antigravity-Cat-Widget/assets/dialogue', 'online-assets/catalog.json', 'online-assets/themes'
  ]) {
    const target = path.join(root, entry);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(path.join(SOURCE_ROOT, entry), target, { recursive: true });
  }
  return {
    root,
    remove() {
      const target = fs.realpathSync(root);
      if (path.dirname(target) !== parent || !path.basename(target).startsWith('catstella-workbench-test-')) {
        throw new Error('Unexpected fixture path');
      }
      fs.rmSync(target, { recursive: true, force: true });
    }
  };
}

module.exports = { fixture, SOURCE_ROOT };

