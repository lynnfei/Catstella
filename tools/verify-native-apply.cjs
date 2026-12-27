'use strict';
// Synthetic Antigravity controls and native wallpaper nodes only. No debug port.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.join(__dirname, '..', 'src-tauri');
(async () => {
  const browser = await chromium.launch({channel:process.env.SKIN_BROWSER_CHANNEL || 'msedge',headless:true});
  try {
    const page = await browser.newPage();
    await page.route('https://theme.test/**', route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
    await page.goto('https://theme.test/');
    for (const file of ['settings-hud/wallpaper-light.js','src/native-light.js','src/native-apply.js'])
      await page.addScriptTag({path:path.join(root,file)});
    const inspect = fs.readFileSync(path.join(root,'src/host_orchestrator.rs'),'utf8')
      .match(/const INSPECT_SKIN_JS: &str = r#"([\s\S]*?)"#;/)[1];
    await page.evaluate(()=>{
      document.body.innerHTML = `
        <div id="root"></div>
        <button id="open" data-testid="settings-button">Settings</button>
        <button hidden id="closeSettings" data-testid="settings-close-button">Close</button>
        <button hidden id="nav" data-testid="settings-nav-item-Appearance">Appearance</button>
        <section hidden id="panel">
          <div id="theme"><div data-slot="toggle-group"><button aria-pressed="true">light_mode</button>
            <button aria-pressed="false">dark_mode</button></div></div>
          <div id="theme-dark-preset"><button id="select" class="agy-select-trigger" role="combobox"
            aria-controls="choices" aria-expanded="false"><span id="dropdown-value-1">Default</span></button></div>
        </section>
        <div id="choices" role="listbox" hidden>
          <div role="option"><span class="truncate">Default Dark</span></div>
          <div role="option"><span class="truncate">Plain</span></div>
          <div role="option"><span class="truncate">Aurora</span><span data-testid="theme-preset-plugin-icon">Plugin</span></div>
        </div>
        <div data-plugin-theme-wallpaper="chat"><img id="wall" data-testid="plugin-theme-chat-wallpaper" style="opacity:0.85"></div>
        <img id="other" style="opacity:0.9">`;
      window.__settingsOpens = 0;
      window.__settingsCloses = 0;
      const get = id => document.getElementById(id);
      get("open").onclick = () => { window.__settingsOpens++; get("nav").hidden = false; get("closeSettings").hidden = false; };
      get("closeSettings").onclick = () => { window.__settingsCloses++; get("nav").hidden = true; get("panel").hidden = true; get("closeSettings").hidden = true; };
      get("nav").onclick = () => get("panel").hidden = false;
      const modes = document.querySelectorAll('#theme button');
      for (const mode of modes) mode.onclick = () => {
        for (const m of modes) m.setAttribute("aria-pressed",String(m===mode));
        document.body.classList.toggle("dark",mode===modes[1]);
      };
      const menu = show => {
        get("choices").hidden = !show;
        get("select").setAttribute("aria-expanded",String(show));
      };
      get("select").onkeydown = e => menu(e.key === "ArrowDown");
      for (const opt of document.querySelectorAll('[role="option"]')) opt.onclick = () => {
        get("dropdown-value-1").textContent = opt.firstChild.textContent;
        menu(false);
      };
    });
    const apply = label => page.evaluate(label => applyNativePreset({label,mode:'dark'}),label);
    assert.equal((await apply("Plain")).ok,false);
    assert.equal(await page.evaluate(()=>document.body.classList.contains("dark")),false);
    // Plan A fallback should auto-close Settings after opening it.
    assert.equal(await page.evaluate(()=>window.__settingsOpens),1);
    assert.equal(await page.evaluate(()=>window.__settingsCloses),1);
    assert.equal(await page.evaluate(()=>document.getElementById("nav").hidden),true);

    assert.equal((await apply("Aurora")).ok,true);
    assert.equal(await page.evaluate(()=>window.__settingsOpens),2);
    assert.equal(await page.evaluate(()=>window.__settingsCloses),2);
    assert.equal(await page.evaluate(()=>document.getElementById("nav").hidden),true);
    assert.equal(await page.evaluate(()=>localStorage.length),0);
    const revert = await page.evaluate(() => applyNativePreset({ label: 'Default', mode: 'current', builtin: true }));
    assert.equal(revert.ok, true);
    assert.equal(revert.builtin, true);
    assert.equal(await page.evaluate(() => document.getElementById('dropdown-value-1').textContent.trim()), 'Default Dark');
    const reapply = await apply("Aurora");
    assert.equal(reapply.ok, true);
    await page.evaluate(()=>{
      localStorage.setItem("theme-preset-dark","Aurora");
      localStorage.setItem("jetski.pluginThemePresetCache.v1",JSON.stringify({dark:{name:"Aurora"}}));
    });
    assert.deepEqual((await page.evaluate(inspect)).nativePreset,{mode:'dark',themeMode:null,lightPreset:'',darkPreset:'Aurora',name:'Aurora',id:'Aurora',plugin:null,active:true,lit:false});
    const toLight = await page.evaluate(() => applyNativePreset({ mode: 'light', modeOnly: true }));
    assert.equal(toLight.ok, true);
    assert.equal(toLight.mode, 'light');
    assert.equal(await page.evaluate(() => document.body.classList.contains('dark')), false);
    // Both controls are visible without a provider. Editing dark must not switch out of light.
    const fallbackSlot = await page.evaluate(() => applyNativePreset({
      mode:'dark', builtin:true, keepMode:true, desiredThemeMode:'light'
    }));
    assert.equal(fallbackSlot.ok,true);
    assert.equal(fallbackSlot.mode,'light');
    assert.equal(fallbackSlot.slot,'dark');
    assert.equal(fallbackSlot.keepMode,true);
    assert.equal(await page.evaluate(()=>document.body.classList.contains('dark')),false);
    assert.equal(await page.locator('#dropdown-value-1').textContent(),'Default Dark');
    await page.evaluate(()=>{
      const group=document.querySelector('#theme [data-slot]');
      const sys=document.createElement('button');
      sys.textContent='computer';sys.setAttribute('aria-pressed','true');
      group.querySelector('button').setAttribute('aria-pressed','false');
      group.append(sys);
    });
    const autoFallback = await page.evaluate(()=>applyNativePreset({
      mode:'dark',label:'Aurora',keepMode:true,desiredThemeMode:'system'
    }));
    assert.equal(autoFallback.ok,true);
    assert.equal(autoFallback.themeMode,'system');
    assert.equal(autoFallback.mode,'light');
    await page.evaluate(()=>document.querySelector('#theme button:last-child').remove());
    await page.evaluate(()=>document.querySelector('#theme button').setAttribute('aria-pressed','true'));
    const backDark = await page.evaluate(() => applyNativePreset({ mode: 'dark', modeOnly: true }));
    assert.equal(backDark.ok, true);
    assert.equal(await page.evaluate(() => document.body.classList.contains('dark')), true);
    await page.evaluate(()=>localStorage.setItem("theme-preset-dark","Default Dark"));
    assert.equal((await page.evaluate(inspect)).nativePreset.active,false);

    // Strategy B (silent React provider switch) — zero Settings UI clicks & preserves System (Auto) mode!
    await page.evaluate(() => {
      localStorage.clear();
      delete window.__catstellaHostThemeProviders;
      window.__settingsOpens = 0;
      window.__settingsCloses = 0;
      let modeState = 1; // 1 = System (Auto), currently dark in DOM
      document.body.classList.add("dark");
      let pluginTheme = { light: { $typeName: "jetbox_state_pb.CustomThemeSeeds", background: "", primary: "" }, dark: { $typeName: "jetbox_state_pb.CustomThemeSeeds", background: "", primary: "" } };
      let customSeeds = { light: { $typeName: "jetbox_state_pb.CustomThemeSeeds", background: "", primary: "" }, dark: { $typeName: "jetbox_state_pb.CustomThemeSeeds", background: "", primary: "" } };
      const storeMap = new Map();
      const themeCtx = {
        themeModeProvider: {
          getState: () => modeState,
          pushUpdate: next => {
            modeState = next;
            if (next === 3 || next === 1) document.body.classList.add("dark"); // Synthetic OS preference is dark.
            else if (next === 2) document.body.classList.remove("dark");
          }
        },
        pluginThemeProvider: {
          getState: () => pluginTheme,
          pushUpdate: next => { pluginTheme = { ...pluginTheme, ...next }; }
        },
        customThemeSeedsProvider: {
          getState: () => customSeeds,
          pushUpdate: next => { customSeeds = { ...customSeeds, ...next }; }
        },
        pushRegularThemeUpdate: (m, seeds) => {
          customSeeds = { ...customSeeds, [m]: seeds };
          pluginTheme = { ...pluginTheme, [m]: { $typeName: "jetbox_state_pb.CustomThemeSeeds", background: "", primary: "" } };
        }
      };
      const storageService = {
        get: k => storeMap.get(k),
        store: (k, v) => storeMap.set(k, v)
      };
      const pluginsProvider = {
        getState: () => ({
          installedPlugins: [{
            id: "aurora-pack",
            disabled: false,
            themes: [
              {
                label: "Aurora",
                mode: "dark",
                seeds: { background: "#1a1828", foreground: "#f4f0ff", primary: "#b48aff", primaryForeground: "#120e1e", codeForeground: "#7dd3fc" }
              },
              {
                label: "Aurora",
                mode: "light",
                seeds: { background: "#f4f0ff", foreground: "#1a1828", primary: "#6c3ec2", primaryForeground: "#ffffff", codeForeground: "#2563eb" }
              }
            ]
          }]
        })
      };
      const rootEl = document.getElementById("root");
      rootEl["__reactContainer$test"] = {
        memoizedProps: { value: themeCtx },
        child: {
          memoizedProps: { value: { core: { storageService } } },
          child: {
            memoizedProps: { value: { provider: pluginsProvider } },
            child: null,
            sibling: null
          },
          sibling: null
        },
        sibling: null
      };
      window.__getModeState = () => modeState;
      window.__getPluginTheme = () => pluginTheme;
    });
    // The initial store has no keys and exposes get/store only. The second write fails.
    const failedPair = await page.evaluate(async()=>{
      const storage=document.getElementById('root')['__reactContainer$test'].child.memoizedProps.value.core.storageService;
      const write=storage.store;
      storage.store=(key,value)=>{
        if(key==='theme-preset-light' && value==='Aurora') throw Error('second slot failed');
        write(key,value);
      };
      try {
        const result=await applyNativePreset({mode:'current',label:'Aurora',desiredThemeMode:'light'});
        return {ok:result.ok,mode:__getModeState(),dark:storage.get('theme-preset-dark')??null,
          light:storage.get('theme-preset-light')??null,preset:__getPluginTheme().dark.preset||''};
      } finally { storage.store=write; }
    });
    assert.deepEqual(failedPair,{ok:false,mode:1,dark:null,light:null,preset:''});
    assert.equal(await page.evaluate(()=>document.body.classList.contains('dark')),true);
    const dirty = await page.evaluate(async()=>{
      const storage=window.__catstellaHostThemeProviders.storageService;
      const write=storage.store;
      storage.store=(key,value)=>{
        if(key==='theme-preset-light' && value==='Aurora') throw Error('second slot failed');
        if(value!=null)write(key,value); // Cannot remove the first write.
      };
      try { return await applyNativePreset({mode:'current',label:'Aurora'}); }
      finally { storage.store=write; write('theme-preset-dark',undefined); }
    });
    assert.equal(dirty.ok,false);
    assert.match(dirty.message,/未能完整恢复/);
    const silentApply = await apply("Aurora");
    assert.equal(silentApply.ok, true);
    assert.equal(silentApply.silent, true);
    assert.equal(silentApply.dual, true);
    assert.equal(await page.evaluate(() => window.__settingsOpens), 0);
    // Switching a dual-mode theme MUST preserve System (Auto) mode (1) and populate both dark & light!
    assert.equal(await page.evaluate(() => window.__getModeState()), 1);
    assert.equal(await page.evaluate(() => window.__getPluginTheme().dark.preset), "Aurora");
    assert.equal(await page.evaluate(() => window.__getPluginTheme().light.preset), "Aurora");
    // INSPECT_SKIN_JS detects pluginThemeProvider preset even with empty localStorage and no wallpaper img!
    assert.deepEqual((await page.evaluate(inspect)).nativePreset, { mode: 'dark', themeMode: 'system', lightPreset: 'Aurora', darkPreset: 'Aurora', name: 'Aurora', id: 'Aurora', plugin: null, active: true, lit: false });

    // Reverting to Default with mode:'current' also preserves System (Auto) mode (1) and clears both slots!
    const silentDefault = await page.evaluate(() => applyNativePreset({ label: 'Default', mode: 'current', builtin: true }));
    assert.equal(silentDefault.ok, true);
    assert.equal(silentDefault.silent, true);
    assert.equal(await page.evaluate(() => window.__settingsOpens), 0);
    assert.equal(await page.evaluate(() => window.__getModeState()), 1);
    assert.equal(await page.evaluate(() => window.__getPluginTheme().dark.preset || ""), "");
    assert.equal(await page.evaluate(() => window.__getPluginTheme().light.preset || ""), "");
    assert.equal((await page.evaluate(inspect)).nativePreset.active, false);

    // Explicit manual mode toggle still works silently via modeOnly: true
    const silentLight = await page.evaluate(() => applyNativePreset({ mode: 'light', modeOnly: true }));
    assert.equal(silentLight.ok, true);
    assert.equal(silentLight.silent, true);
    assert.equal(await page.evaluate(() => document.body.classList.contains('dark')), false);
    assert.equal(await page.evaluate(() => window.__getModeState()), 2);
    assert.equal(await page.evaluate(() => window.__settingsOpens), 0);

    const silentBackDark = await page.evaluate(() => applyNativePreset({ mode: 'dark', modeOnly: true }));
    assert.equal(silentBackDark.ok, true);
    assert.equal(silentBackDark.silent, true);
    assert.equal(await page.evaluate(() => document.body.classList.contains('dark')), true);
    assert.equal(await page.evaluate(() => window.__getModeState()), 3);

    const silentSystem = await page.evaluate(() => applyNativePreset({ mode: 'system', modeOnly: true }));
    assert.equal(silentSystem.ok, true);
    assert.equal(silentSystem.silent, true);
    assert.equal(await page.evaluate(() => window.__getModeState()), 1);

    // Slot-only write (keepMode: true): set Light slot while staying in Dark + Auto (1)
    const slotLightOnly = await page.evaluate(() => applyNativePreset({ label: 'Aurora', mode: 'light', keepMode: true, desiredThemeMode: 'system' }));
    assert.equal(slotLightOnly.ok, true);
    assert.equal(slotLightOnly.silent, true);
    assert.equal(slotLightOnly.keepMode, true);
    assert.equal(slotLightOnly.slot, 'light');
    assert.equal(await page.evaluate(() => window.__getModeState()), 1);
    assert.equal(await page.evaluate(() => document.body.classList.contains('dark')), true);
    assert.equal(await page.evaluate(() => window.__getPluginTheme().light.preset), 'Aurora');
    assert.equal(await page.evaluate(() => window.__getPluginTheme().dark.preset || ''), '');

    // If user manually locked Antigravity to Dark (3), Catstella's desiredThemeMode:'system' overrides it back to Auto (1)
    await page.evaluate(() => window.__catstellaHostThemeProviders.themeCtx.themeModeProvider.pushUpdate(3));
    assert.equal(await page.evaluate(() => window.__getModeState()), 3);
    const overrideToAuto = await page.evaluate(() => applyNativePreset({ label: 'Aurora', mode: 'dark', keepMode: true, desiredThemeMode: 'system' }));
    assert.equal(overrideToAuto.ok, true);
    assert.equal(overrideToAuto.themeMode, 'system');
    assert.equal(await page.evaluate(() => window.__getModeState()), 1);
    assert.equal(await page.evaluate(() => window.__getPluginTheme().dark.preset), 'Aurora');
    assert.equal(await page.evaluate(() => window.__getPluginTheme().light.preset), 'Aurora');

    // Slot-only Default reset clears ONLY the Light slot while preserving Dark slot & Auto mode (1)
    const resetLightOnly = await page.evaluate(() => applyNativePreset({ label: 'Default', mode: 'light', builtin: true, keepMode: true, desiredThemeMode: 'system' }));
    assert.equal(resetLightOnly.ok, true);
    assert.equal(resetLightOnly.keepMode, true);
    assert.equal(await page.evaluate(() => window.__getModeState()), 1);
    assert.equal(await page.evaluate(() => window.__getPluginTheme().light.preset || ''), '');
    assert.equal(await page.evaluate(() => window.__getPluginTheme().dark.preset), 'Aurora');
    await page.evaluate(() => applyNativePreset({ label: 'Default', mode: 'dark', builtin: true, keepMode: true }));

    // Equal labels in unrelated plugins are not a dual-mode preset.
    await page.evaluate(()=>{
      const {pluginsProvider,themeCtx} = window.__catstellaHostThemeProviders;
      const [dark,light] = pluginsProvider.getState().installedPlugins[0].themes;
      pluginsProvider.getState = () => ({installedPlugins:[{id:"night",themes:[dark]},{id:"day",themes:[light]}]});
      themeCtx.pluginThemeProvider.pushUpdate({light:{preset:"Prior Light"}});
    });
    const single = await apply("Aurora");
    assert.equal(single.ok,true);
    assert.equal(await page.evaluate(()=>window.__getPluginTheme().light.preset),"Prior Light","cross-plugin variant replaced inactive slot");
    const back = await page.evaluate(()=>applyNativePreset({mode:"current",builtin:true}));
    assert.equal(back.ok,true);
    assert.equal(await page.evaluate(()=>window.__getPluginTheme().light.preset),"Prior Light","Default erased an unrelated preset");

    // A failing provider must not look successful via a second, unrelated UI click.
    await page.evaluate(()=>{
      const {storageService} = window.__catstellaHostThemeProviders;
      const save = storageService.store;
      storageService.store = (k,v) => { if(v==="Aurora") throw Error("fixture"); save(k,v); };
    });
    assert.equal((await apply("Aurora")).ok,false);
    assert.equal(await page.evaluate(()=>window.__getPluginTheme().dark.preset || ""),"");
    assert.equal(await page.evaluate(()=>window.__getPluginTheme().light.preset),"Prior Light");
    assert.equal(await page.evaluate(()=>window.__settingsOpens),0);

    // Clean up synthetic React container so remaining native-light tests inspect clean state
    await page.evaluate(() => {
      delete document.getElementById("root")["__reactContainer$test"];
      delete window.__catstellaHostThemeProviders;
    });
    await page.evaluate(async ()=>{
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d');
      ctx.fillStyle = 'white'; ctx.fillRect(0,0,c.width,c.height);
      const img = document.querySelector('#wall');
      img.src = URL.createObjectURL(await new Promise(resolve=>c.toBlob(resolve)));
      await img.decode();
      installNativeLight(); installNativeLight();
    });
    const opacity = () => page.evaluate(()=>Number(getComputedStyle(document.querySelector("#wall")).opacity));
    await page.evaluate(()=>{
      document.body.classList.remove('dark');
      document.getElementById('root').innerHTML = '<main class="dark"></main>';
      window.__catstellaNativeLight.renew();
    });
    assert.equal((await page.evaluate(inspect)).nativePreset.mode,'dark');
    assert.ok(await opacity() < 0.6);
    assert.equal((await page.evaluate(inspect)).nativePreset.active,true);
    assert.equal(await page.evaluate(()=>document.querySelector("#wall").getAnimations().length),1);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector("#other")).opacity),"0.9");
    await page.evaluate(()=>{
      window.__catstellaLocalVisualTheme = {};
      window.__catstellaNativeLight.renew();
    });
    assert.equal(await opacity(),0.85);
    await page.evaluate(()=>{
      delete window.__catstellaLocalVisualTheme;
      window.__catstellaNativeLight.renew();
    });
    assert.ok(await opacity() < 0.6);
    await page.evaluate(()=>window.__catstellaNativeLight.remove());
    assert.equal(await opacity(),0.85);
    assert.equal((await page.evaluate(inspect)).nativePreset.lit,false);
    console.log("PASS: isolated preset selection, mode restoration, current-mode detection, native light cleanup");
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
