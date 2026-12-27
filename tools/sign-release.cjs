#!/usr/bin/env node
'use strict';
/**
 * Signs a Catstella release SHA256SUMS.txt file with Ed25519 and verifies that the
 * signing key matches the pinned public key in src-tauri/src/online.rs.
 *
 * Usage:
 *   CATSTELLA_RELEASE_SIGNING_KEY="<pem or path>" node tools/sign-release.cjs SHA256SUMS.txt
 *   node tools/sign-release.cjs SHA256SUMS.txt --key C:\Users\you\.catstella-release-signing.pem
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const args = process.argv.slice(2);
let targetFile = '';
let keyArg = '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--key' && args[i + 1]) {
    keyArg = args[++i];
  } else if (!targetFile) {
    targetFile = args[i];
  }
}

if (!targetFile) {
  console.error('Usage: node tools/sign-release.cjs <SHA256SUMS.txt> [--key <pem-file>]');
  process.exit(1);
}

const rawKeyInput = (keyArg || process.env.CATSTELLA_RELEASE_SIGNING_KEY || '').trim();
if (!rawKeyInput) {
  console.error('Missing signing key: set CATSTELLA_RELEASE_SIGNING_KEY or pass --key <pem-file>.');
  process.exit(1);
}

const pemText = rawKeyInput.includes('BEGIN PRIVATE KEY')
  ? rawKeyInput
  : fs.readFileSync(path.resolve(rawKeyInput), 'utf8');
const privateKey = crypto.createPrivateKey(pemText);
const publicKey = crypto.createPublicKey(privateKey);
const rawPubHex = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');

// Cross-check against pinned public key in src-tauri/src/online.rs so mismatched keys fail fast!
const onlineRsPath = path.resolve(__dirname, '..', 'src-tauri', 'src', 'online.rs');
if (fs.existsSync(onlineRsPath)) {
  const src = fs.readFileSync(onlineRsPath, 'utf8');
  const m = src.match(/TRUSTED_RELEASE_PUBKEY_HEX:\s*Option<&str>\s*=\s*Some\("([0-9a-f]{64})"\)/);
  if (!m) {
    console.error('Could not find pinned TRUSTED_RELEASE_PUBKEY_HEX in src-tauri/src/online.rs');
    process.exit(1);
  }
  if (m[1] !== rawPubHex) {
    console.error(`Signing key public hex (${rawPubHex}) does NOT match pinned key in online.rs (${m[1]})!`);
    process.exit(1);
  }
}

const payload = fs.readFileSync(path.resolve(targetFile));
const sig = crypto.sign(null, payload, privateKey);
if (!crypto.verify(null, payload, publicKey, sig)) {
  console.error('Ed25519 self-verification failed!');
  process.exit(1);
}

const sigPath = `${path.resolve(targetFile)}.sig`;
fs.writeFileSync(sigPath, `${sig.toString('base64')}\n`, 'ascii');
console.log(`Signed ${path.basename(targetFile)} -> ${path.basename(sigPath)} (pubkey ${rawPubHex.slice(0, 12)}...)`);
