const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "../..");
const widgetRoot = path.join(repoRoot, "Antigravity-Cat-Widget");
const tauriRoot = path.resolve(__dirname, "..");
const outDir = path.join(tauriRoot, "frontend-dist");
const optimizeArt = process.argv.includes("--optimize-art");
const BUNDLED_CHARACTERS = {
  "gemini-star-v1": new Set(["idle.png", "blink.png", "proud-v3.png", "sad.png", "shy.png"])
};

function copyFileRel(srcBase, relPath) {
  const src = path.join(srcBase, relPath);
  const dst = path.join(outDir, relPath);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function copyDirRel(srcBase, relDir) {
  const src = path.join(srcBase, relDir);
  const dst = path.join(outDir, relDir);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

async function optimizeCharacterPacks() {
  const sharp = require("sharp");
  const packsRoot = path.join(outDir, "assets/character-packs");

  for (const packId of Object.keys(BUNDLED_CHARACTERS)) {
    const framesDir = path.join(packsRoot, packId, "frames");
    if (!fs.existsSync(framesDir)) continue;
    const keep = BUNDLED_CHARACTERS[packId];
    for (const entry of fs.readdirSync(framesDir)) {
      const full = path.join(framesDir, entry);
      if (!keep.has(entry)) {
        fs.rmSync(full, { force: true });
        continue;
      }
      const webpPath = full.replace(/\.png$/i, ".webp");
      await sharp(full)
        .resize(640, 640, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 90, alphaQuality: 95, effort: 5 })
        .toFile(webpPath);
      fs.rmSync(full, { force: true });
    }
  }

  // Only update the staged frontend-dist copy so renderer.cjs and widgetApi load the .webp frames.
  const stagedRenderer = path.join(outDir, "src/renderer/renderer.cjs");
  let code = fs.readFileSync(stagedRenderer, "utf8");
  code = replaceRequired(code,
    'const files={idle:"idle.png",blink:"blink.png",proud:"proud-v3.png",sad:"sad.png",shy:"shy.png"};',
    'const files={idle:"idle.webp",blink:"blink.webp",proud:"proud-v3.webp",sad:"sad.webp",shy:"shy.webp"};'
  );
  fs.writeFileSync(stagedRenderer, code, "utf8");

  const stagedApiPath = path.join(outDir, "src/renderer/tauri-widget-api.js");
  let stagedApi = fs.readFileSync(stagedApiPath, "utf8").replace(/\r\n/g, "\n");
  stagedApi = replaceRequired(
    stagedApi,
    "const USE_OPTIMIZED_PACK_WEBP = false;",
    "const USE_OPTIMIZED_PACK_WEBP = true;",
    "tauri-widget-api.js USE_OPTIMIZED_PACK_WEBP"
  );
  fs.writeFileSync(stagedApiPath, stagedApi, "utf8");
}

function patchStagedIndexHtml() {
  const htmlPath = path.join(outDir, "src/renderer/index.html");
  let html = fs.readFileSync(htmlPath, "utf8");
  html = replaceRequired(html,
    "connect-src 'none'",
    "connect-src 'self' ipc: http://ipc.localhost"
  );
  html = replaceRequired(html,
    "img-src 'self' file:;",
    "img-src 'self' data: http://127.0.0.1:*;"
  );
  html = replaceRequired(html, "</head>",
    '<link rel="stylesheet" href="hud-base.css"><link rel="stylesheet" href="usage.css"></head>');
  html = replaceRequired(html, '<script src="renderer.cjs"></script>',
    '<script src="i18n.js"></script><script src="usage-metrics.js"></script><script src="usage.js"></script><script src="renderer.cjs"></script>');
  if (!html.includes('src="tauri-widget-api.js"')) {
    html = replaceRequired(html,
      '<script src="personality.js"></script>',
      '<script src="tauri-widget-api.js"></script><script src="personality.js"></script>'
    );
  }
  fs.writeFileSync(htmlPath, html, "utf8");
}

function replaceRequired(text, target, replacement, label = target) {
  if (!text.includes(target)) {
    throw new Error(`Expected pattern (${label}) was not found during frontend staging`);
  }
  return text.replace(target, replacement);
}

function stageHudSettingsFiles() {
  const hudRoot = path.join(tauriRoot, "settings-hud");
  for (const name of ["hud-base.css", "settings.html", "settings.css", "settings.js", "i18n.js", "wallpaper-light.js", "usage.css", "usage.js", "usage-metrics.js", "pie-presets-catalog.js"]) {
    const src = path.join(hudRoot, name);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing HUD settings asset: ${src}`);
    }
    const dst = path.join(outDir, "src/renderer", name);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function patchStagedPetScripts() {
  const personalityPath = path.join(outDir, "src/renderer/personality.js");
  const personality = replaceRequired(
    fs.readFileSync(personalityPath, "utf8"),
    'mode==="zayu"?"杂鱼君":custom',
    'custom',
    "personality.js honorific migration"
  );
  fs.writeFileSync(personalityPath, personality, "utf8");
  const sideQuotaPath = path.join(outDir, "src/renderer/side-quota.js");
  const sideQuota = replaceRequired(
    fs.readFileSync(sideQuotaPath, "utf8"),
    "const supportArgon = true;",
    "const supportArgon = false;",
    "side-quota.js Argon availability"
  );
  fs.writeFileSync(sideQuotaPath, sideQuota, "utf8");

  const rendererPath = path.join(outDir, "src/renderer/renderer.cjs");
  let renderer = fs.readFileSync(rendererPath, "utf8").replace(/\r\n/g, "\n");
  renderer = replaceRequired(
    renderer,
` const getPages=()=>{
  const list=["quota"];
  if(hasWebData())list.push("webQuota");
/* @byok-dev-start */
  if(snapshot?.byok?.available)list.push("claudeGpt");
/* @byok-dev-end */
  list.push("talk","today","latest");
  return list;
 };`,
` const hasClaudeGptQuota=()=>{
  const cg=snapshot?.quotaWindows?.claudeGpt;
  return Boolean(cg&&(typeof cg.fiveHour==="number"||typeof cg.weekly==="number"));
 };
 const getPages=()=>{
  const list=["quota"];
  if(hasWebData())list.push("webQuota");
  if(hasClaudeGptQuota()||snapshot?.byok?.available)list.push("claudeGpt");
  list.push("talk","today","latest");
  return list;
 };`,
    "renderer.cjs getPages claudeGpt"
  );
  renderer = replaceRequired(
    renderer,
`/* @byok-dev-start */
  }else if(selected==="claudeGpt"){
   const b=snapshot.byok||{},ap=b.activeProvider,choices=Array.isArray(b.enabledModelChoices)?b.enabledModelChoices:[];`,
`  }else if(selected==="claudeGpt"&&hasClaudeGptQuota()){
   $("quota").hidden=false;
   $("title").textContent="Claude / GPT";
   const q=snapshot.quotaWindows,cg=q?.claudeGpt||{};
   const tag=$("model-tag");if(tag)tag.hidden=true;
   const runEl=$("run-status");if(runEl)runEl.hidden=true;
   const oldHost=q?.online===false||q?.stale===true||q?.cached===true;
   const fiveVal=oldHost||q?.fiveHourStale===true?null:cg.fiveHour;
   const weekVal=oldHost||q?.weeklyStale===true?null:cg.weekly;
   const fiveReset=oldHost||q?.fiveHourStale===true?"":(cg.fiveHourReset||"");
   const weekReset=oldHost||q?.weeklyStale===true?"":(cg.weeklyReset||"");
   if($("label-5h"))$("label-5h").textContent="5 小时";
   if($("label-week"))$("label-week").textContent="1 周";
   for(const [suffix,value,resetStr] of [["",fiveVal,fiveReset],["-week",weekVal,weekReset]]){
    const known=typeof value==="number"&&Number.isFinite(value);
    $("percent"+suffix).textContent=known?Math.round(value)+"%":"—";
    $("fill"+suffix).style.width=known?value+"%":"100%";
    $("track"+suffix).dataset.known=String(known);
    $("track"+suffix).dataset.level=!known?"unknown":value<=15?"critical":value<=30?"low":"normal";
    $("percent"+suffix).dataset.level=$("track"+suffix).dataset.level;
    if(known)$("track"+suffix).setAttribute("aria-valuenow",value);else $("track"+suffix).removeAttribute("aria-valuenow");
    const rEl=$(suffix===""?"reset-5h":"reset-week");
    if(rEl)rEl.textContent=resetStr;
   }
   $("caption").textContent=q?.online===false?"宿主已断连 · 待重连":q?.stale?"读数已过期 · 待更新":q?.cached?"上次读取 · 待更新":"共享配额池 · Antigravity";
   $("meta").textContent="";
/* @byok-dev-start */
  }else if(selected==="claudeGpt"){
   const b=snapshot.byok||{},ap=b.activeProvider,choices=Array.isArray(b.enabledModelChoices)?b.enabledModelChoices:[];`,
    "renderer.cjs claudeGpt render"
  );
  fs.writeFileSync(rendererPath, renderer, "utf8");
}

function dirSizeBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const rendererFiles = [
    "src/renderer/index.html",
    "src/renderer/widget.css",
    "src/renderer/side-quota.css",
    "src/renderer/personality.js",
    "src/renderer/pet-behavior.js",
    "src/renderer/ambient.js",
    "src/renderer/side-quota.js",
    "src/renderer/renderer.cjs"
  ];
  for (const rel of rendererFiles) copyFileRel(widgetRoot, rel);

  copyFileRel(widgetRoot, "assets/motions/gemini-widget.css");
  for (const fx of ["thinking-dots.svg", "sparkle.svg", "teardrop.svg", "heart.svg"]) {
    copyFileRel(widgetRoot, `assets/ui/effects/${fx}`);
  }
  copyFileRel(widgetRoot, "assets/audio/codex-maid-widget/manifest.json");
  copyDirRel(widgetRoot, "assets/audio/codex-maid-widget/files");

  for (const pack of Object.keys(BUNDLED_CHARACTERS)) {
    copyFileRel(widgetRoot, `assets/character-packs/${pack}/manifest.json`);
    const framesDir = path.join(widgetRoot, `assets/character-packs/${pack}/frames`);
    for (const file of BUNDLED_CHARACTERS[pack]) {
      copyFileRel(widgetRoot, "assets/character-packs/" + pack + "/frames/" + file);
      if (optimizeArt) continue;
      const sharp = require("sharp");
      for (const size of [384, 768]) {
        await sharp(path.join(framesDir, file))
          .resize(size, size, { fit: "inside", withoutEnlargement: true })
          .webp({ lossless: true, effort: 3 })
          .toFile(path.join(outDir, "assets/character-packs", pack, "frames", file.replace(".png", "." + size + ".webp")));
      }
    }
  }
  if (!optimizeArt) {
    const staged = path.join(outDir, "src/renderer/renderer.cjs");
    fs.writeFileSync(staged, replaceRequired(fs.readFileSync(staged, "utf8"),
      "const frameSizes=[];", "const frameSizes=[384,768];"));
  }

  fs.copyFileSync(
    path.join(__dirname, "tauri-widget-api.js"),
    path.join(outDir, "src/renderer/tauri-widget-api.js")
  );
  patchStagedIndexHtml();
  stageHudSettingsFiles();
  const notes = JSON.parse(fs.readFileSync(path.join(widgetRoot, "assets/release-notes.json"), "utf8"));
  if (typeof notes.banner === "string" && /^[a-z0-9][a-z0-9-]{0,79}\.(?:webp|png|jpg|jpeg|avif)$/.test(notes.banner)) {
    const from = path.join(widgetRoot, "assets/release-banners", notes.banner);
    const to = path.join(outDir, "src/renderer/release-banners", notes.banner);
    if (fs.existsSync(from)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
  }
  patchStagedPetScripts();

  if (optimizeArt) {
    await optimizeCharacterPacks();
  }

  const totalBytes = dirSizeBytes(outDir);
  const artBytes = dirSizeBytes(path.join(outDir, "assets/character-packs"));
  console.log(JSON.stringify({
    ok: true,
    optimizeArt,
    frontendDist: outDir,
    totalMB: Math.round((totalBytes / (1024 * 1024)) * 100) / 100,
    characterPacksMB: Math.round((artBytes / (1024 * 1024)) * 100) / 100
  }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
