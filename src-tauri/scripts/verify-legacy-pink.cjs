// Supply old binaries as inert fixtures: --png=.../Catstella.exe --webp=.../catstella-tauri.exe.
// Only the newly built binary runs. Its one-shot importer is isolated from the desktop.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const sharp = require('sharp');

const exe = path.resolve(__dirname,'../target/release/catstella-tauri.exe');
const vaultFrames = path.resolve(__dirname,'../../archive/pink-kimino-vault/desktop/character-packs/genai-pink/frames');
const legacyFrames = path.resolve(__dirname,'../../Antigravity-Cat-Widget/assets/character-packs/genai-pink/frames');
const archive = fs.existsSync(vaultFrames) ? vaultFrames : legacyFrames;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function verify() {
  assert.equal(process.platform,'win32');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'catstella-test-pink-'));
  const source = path.join(tmp,'catstella-legacy-pink.dat');
  const run = (data,expected) => {
    const result = spawnSync(exe,['--preserve-legacy-pink','--isolated','--data-dir=' + data],
      {cwd:tmp,windowsHide:true,encoding:'utf8',timeout:10000,env:{...process.env,USERPROFILE:tmp,HOME:tmp}});
    if (result.error) throw result.error;
    assert.equal(result.status,expected,result.stderr || 'migration exit status');
  };
  try {
    fs.copyFileSync(exe,source);
    run(path.join(tmp,'fresh'),2);
    assert.ok(!fs.existsSync(path.join(tmp,'fresh','character-packs')));
    console.log('PASS: the new executable alone cannot seed a pink pack.');
    for (const ext of ['png','webp']) {
      const prefix = '--' + ext + '=';
      const old = process.argv.find(arg => arg.startsWith(prefix))?.slice(prefix.length);
      if (!old) { console.log('SKIP: provide ' + prefix + '<previous executable>'); continue; }
      const data = path.join(tmp,ext);
      const base = path.join(data,'character-packs');
      const pack = path.join(base,'genai-pink');
      const settings = path.join(data,'settings.json');
      fs.mkdirSync(data);
      const selection = JSON.stringify({characterPack: ext === 'png' ? 'lin-cat' : 'gemini-star-v1'});
      fs.writeFileSync(settings,selection);
      fs.copyFileSync(old,source);
      run(data,0);
      assert.equal(fs.readFileSync(settings,'utf8'),selection);
      const manifest = JSON.parse(fs.readFileSync(path.join(pack,'manifest.json'),'utf8'));
      assert.equal(manifest.id,'genai-pink');
      assert.equal(manifest.name,'霓音');
      assert.equal(manifest.frames.idle.src,'frames/idle.' + ext);
      const names = ['angry','blink','idle','proud','sad','shy'];
      assert.deepEqual(fs.readdirSync(path.join(pack,'frames')).sort(),names.map(name => name + '.' + ext));
      for (const name of names) {
        const png = fs.readFileSync(path.join(archive,name + '.png'));
        const expected = ext === 'png' ? png : await sharp(png)
          .resize(640,640,{fit:'contain',background:{r:0,g:0,b:0,alpha:0}})
          .webp({quality:90,alphaQuality:95,effort:5}).toBuffer();
        assert.equal(hash(fs.readFileSync(path.join(pack,'frames',name + '.' + ext))),hash(expected),name);
      }
      fs.writeFileSync(path.join(pack,'manifest.json'),'custom');
      run(data,0);
      assert.equal(fs.readFileSync(path.join(pack,'manifest.json'),'utf8'),'custom');
      fs.renameSync(pack,path.join(base,'lin-cat'));
      run(data,0);
      assert.deepEqual(fs.readdirSync(base),['lin-cat']);
      const corrupt = fs.readFileSync(source);
      const marker = Buffer.from(ext === 'png' ? '9bac33170794dd0e' : 'abc6970852494646','hex');
      const offset = corrupt.indexOf(marker);
      assert.ok(offset > 0);
      corrupt[offset+123] ^= 1;
      fs.writeFileSync(source,corrupt);
      const bad = path.join(tmp,'corrupt-' + ext);
      run(bad,2);
      assert.ok(!fs.existsSync(path.join(bad,'character-packs')));
      console.log('PASS: ' + ext + ' six frames match, original selection and existing packs preserved, damaged input rejected.');
    }
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
verify().catch(e => {console.error(e);process.exitCode=1;});
