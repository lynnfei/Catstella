(async function () {
  "use strict";

  const api = window.widgetApi;
  if (!api) return;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  const MODE_KEY = "catstella_hud_mode";
  const SNAP_TICKS = [1, 5, 10, 15, 30, 45, 60];
  const THEME_NAMES = {
    violet: "星语紫",
    pink: "樱雾粉",
    ocean: "晴空蓝",
    onyx: "黑曜石墨",
    nord: "极地 Nord",
    gruvbox: "暖炭 Gruvbox",
    tokyo: "东京霓虹",
    forest: "森语苔绿"
  };

  let data = await api.get();
  if (!data) return;

  const baseline = {
    settings: JSON.parse(JSON.stringify(data.settings || {})),
    dreamSkin: JSON.parse(JSON.stringify(data.dreamSkin || {}))
  };

  let startup = { supported: false, autoStart: false, hostLink: false, watcherRegistered: false };
  let catalogItems = [];
  let catalogOffline = true;
  let newCatalogIds = new Set();
  let storeNoticeDismissed = false;
  let updateNotice = null;
  let updateAutoState = "idle"; // idle | downloading | ready | error
  let updateAutoVer = "";
  let updateAutoMsg = "";
  let themePreviewCache = new Map();
  let hdPreviewCache = new Map();
  let hdPreviewPending = new Set();
  let activePage = "pet";
  let usagePreview;
  let activeStoreCat = "all";
  let activeDlgEntry = null;
  let activeDlgIndex = 0;
  let immEntry = null;
  let immIndex = 0;
  let immChatVisible = true;
  let immCompareCurrent = false;
  let immCustomOp = null;
  let immCustomScrim = null;
  let storeGridSignature = null;
  let storeHeroSignature = null;
  let faceTimer = 0;

  const systemDarkMq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  let hudModePref = "auto";
  try {
    const savedMode = localStorage.getItem(MODE_KEY);
    if (savedMode === "dark" || savedMode === "light" || savedMode === "auto") {
      hudModePref = savedMode;
    }
  } catch {}

  function resolveEffectiveHudMode(pref = hudModePref) {
    if (pref === "dark" || pref === "light") return pref;
    const skin = data?.skinStatus;
    if (skin?.connected && skin.nativeThemeMode === "system" && (skin.nativeMode === "dark" || skin.nativeMode === "light")) {
      return skin.nativeMode;
    }
    return systemDarkMq?.matches ? "dark" : "light";
  }

  function desiredHostThemeMode() {
    return hudModePref === "auto" ? "system" : hudModePref;
  }

  function renderModeButton() {
    const effective = resolveEffectiveHudMode(hudModePref);
    document.documentElement.dataset.mode = effective;
    const btn = $("#mode");
    if (!btn) return;
    btn.dataset.modePref = hudModePref;
    if (hudModePref === "auto") {
      btn.textContent = "◐";
      btn.title = "明暗模式：自动（跟随系统）· 点击切浅色";
      btn.setAttribute("aria-label", "明暗模式：自动（跟随系统）");
    } else if (hudModePref === "light") {
      btn.textContent = "☀";
      btn.title = "明暗模式：浅色 · 点击切深色";
      btn.setAttribute("aria-label", "明暗模式：浅色");
    } else {
      btn.textContent = "☾";
      btn.title = "明暗模式：深色 · 点击切自动";
      btn.setAttribute("aria-label", "明暗模式：深色");
    }
  }

  renderModeButton();
  systemDarkMq?.addEventListener?.("change", () => {
    if (hudModePref !== "auto") return;
    renderModeButton();
    if (activePage === "skin") {
      syncVeilControls();
      renderThemeGallery(resolveActiveHostPreset());
    }
  });

  function say(txt) {
    if ($("#dockTxt") && txt) $("#dockTxt").title = $("#dockTxt").textContent = txt;
  }

  function normalizePage(raw) {
    const p = String(raw || "").replace(/^#/, "").trim();
    if (p === "skin" || p === "wallpaper") return "skin";
    if (p === "quota" || p === "byok" || p === "models") return "quota";
    if (p === "link" || p === "agy" || p === "about") return "link";
    if (p === "store") return "store";
    return "pet";
  }

  function showPage(rawPage, { renderPage = true } = {}) {
    const p = normalizePage(rawPage);
    activePage = p;
    usagePreview?.close();
    $$("#side-nav .tab").forEach((t) => {
      const on = t.dataset.p === p;
      t.classList.toggle("on", on);
      if (on) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    });
    $$(".page").forEach((pg) => pg.classList.toggle("on", pg.dataset.p === p));
    if ($("#main-scroll")) $("#main-scroll").scrollTop = 0;
    if (renderPage) renderActivePage(p);
  }

  function initSwitchFallback() {
    const native = "switch" in HTMLInputElement.prototype;
    $$('input[type="checkbox"][switch]').forEach((el) => {
      if (!native) {
        el.setAttribute("role", "switch");
        el.setAttribute("aria-checked", String(el.checked));
      }
      el.addEventListener("change", () => {
        if (!native) el.setAttribute("aria-checked", String(el.checked));
      });
    });
  }

  function syncSwitchState(el, checked) {
    if (!el) return;
    el.checked = Boolean(checked);
    if (!("switch" in HTMLInputElement.prototype)) {
      el.setAttribute("aria-checked", String(el.checked));
    }
  }

  function attachDialogLightDismiss(dlg) {
    if (!dlg || "closedBy" in HTMLDialogElement.prototype) return;
    let out = false;
    dlg.addEventListener("pointerdown", (e) => {
      if (e.target !== dlg) { out = false; return; }
      const r = dlg.getBoundingClientRect();
      out = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    });
    dlg.addEventListener("pointerup", (e) => {
      if (!out || e.target !== dlg) return;
      out = false;
      const r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
    });
  }

  function selectedWallpaper() {
    const walls = data?.wallpapers || [];
    const ds = data?.dreamSkin || {};
    const norm = (v) => String(v || "").replace(/\\/g, "/").toLowerCase();
    const curFile = norm(ds.wallpaperFile);
    return (
      walls.find((w) => w.id === ds.wallpaperId) ||
      (curFile && walls.find((w) => norm(w.filePath) === curFile)) ||
      walls[0] ||
      null
    );
  }

  function resolveHonorific() {
    const s = data?.settings || {};
    if (s.userHonorificMode === "custom") return String(s.customHonorific || "").trim() || "人类";
    return "人类";
  }

  // Reuse the live gauge geometry, palette, unknown state and fill direction.
  function renderStamina(mount, pct5, pct1, variant, orch, scale = 1) {
    const s = data?.settings || {};
    mount.style.setProperty("--gauge-scale", String(scale));
    window.CatstellaSideQuota.applyGaugeAppearance(mount, {
      themePreset: data?.dreamSkin?.themePreset || "violet",
      palette: s.sideQuotaPalette || "theme",
      color: s.sideQuotaColor || "",
      style: s.sideQuotaStyle || "glass",
      opacity: s.sideQuotaOpacity ?? 100
    });
    window.CatstellaSideQuota.updateGaugeMount(mount, variant, mount.id, {
      fiveHour: pct5, weekly: pct1, ghost5h: pct5,
      quotaMode: s.sideQuotaMode === "used" ? "used" : "remaining",
      side: "left", orchestrator: orch, draining: false, surging: false
    });
  }

  function resolveQuotaPair() {
    const s = data?.settings || {};
    const q = data?.quotaWindows || {};
    const gData = q.gemini || q;
    const wq = data?.webCompanion?.quota || null;
    const manual = s.manualQuota === true;

    const oldHost = q.online === false || q.stale === true;
    const agy5 = manual ? s.manualPercent : oldHost ? null : gData?.fiveHour;
    const agy1 = manual ? s.manualWeeklyPercent : oldHost ? null : gData?.weekly;
    const remaining = (value, used) => !data?.webCompanion?.online ? null :
      Number.isFinite(value) ? value : Number.isFinite(used) ? Math.max(0, 100 - used) : null;
    const web5 = remaining(wq?.fiveHourRemainingPct, wq?.fiveHourUsedPct);
    const web1 = remaining(wq?.weeklyRemainingPct, wq?.weeklyUsedPct);

    const metrics = window.CatstellaSideQuota.resolveSideQuotaMetrics(data);
    return {
      agy5, agy1, web5, web1,
      raw5: metrics.fiveHour, raw1: metrics.weekly,
      isOrch: metrics.orchestrator,
      modelLabel: metrics.modelLabel,
      cg5: oldHost ? null : q.claudeGpt?.fiveHour,
      cg1: oldHost ? null : q.claudeGpt?.weekly,
      g5Reset: manual ? "" : gData?.fiveHourReset || "",
      g1Reset: manual ? "" : gData?.weeklyReset || "",
      cg5Reset: q.claudeGpt?.fiveHourReset || "",
      cg1Reset: q.claudeGpt?.weeklyReset || ""
    };
  }

  let previewPlayer = null;
  let previewRequest = 0;

  function stopPreview() {
    previewRequest++;
    previewPlayer?.pause();
    previewPlayer = null;
  }

  async function previewAudio(force = false) {
    stopPreview();
    const request = previewRequest;
    if (!force && !data.settings?.sound) return;
    if (force && Number(data.settings?.volume ?? 0.35) <= 0) {
      say("当前音量为 0%，调高音量后再试听");
      return;
    }
    try {
      const clip = await api.audio("release", force);
      if (request !== previewRequest || !clip?.url || !clip.effectiveVolume) return;
      const player = new Audio(clip.url);
      previewPlayer = player;
      player.volume = clip.effectiveVolume;
      await player.play();
      if (request === previewRequest && force && !data.settings?.sound) {
        say("试听采样（互动音效开关当前关闭）");
      }
    } catch (error) {
      if (request === previewRequest) say("试听失败：" + (error?.message || error));
    }
  }

  window.addEventListener("pagehide", stopPreview);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPreview();
  });

  async function save(patch, notice) {
    try {
      const updated = await api.save(patch);
      if (updated) {
        data = updated;
        render();
        if (notice) say(notice);
      }
      return updated;
    } catch (e) {
      say("保存失败: " + (e?.message || e));
      return null;
    }
  }

  function syncSliderVisual(el, fmt) {
    if (!el) return;
    const min = Number(el.min || 0);
    const max = Number(el.max || 100);
    const val = Number(el.value || 0);
    const p = ((val - min) / Math.max(0.0001, max - min)) * 100;
    el.style.setProperty("--p", p + "%");
    const flt = $("#" + el.id + "F");
    if (flt) {
      flt.style.left = `calc(${p}% + ${(50 - p) * 0.08}px)`;
      flt.textContent = fmt(val);
    }
  }

  function setGroupActive(groupName, val) {
    const g = $(`.pillrow[data-group="${groupName}"]`);
    if (!g) return;
    g.querySelectorAll(".pill").forEach((btn) => {
      const selected = btn.dataset.val === String(val);
      btn.classList.toggle("on", selected);
      if (groupName === "lang") btn.setAttribute("aria-pressed", String(selected));
    });
  }

  function renderHudAndHeader() {
    const s = data.settings || {};
    const ds = data.dreamSkin || {};
    const packs = data.characterPacks || [];
    const activePack = packs.find((p) => p.id === s.characterPack) || packs[0];
    const isPink = ["lin-cat", "genai-pink"].includes(activePack?.id);
    document.documentElement.dataset.skin = isPink ? "pink" : "violet";

    const skinShort = isPink ? "粉毛基米" : activePack?.id === "gemini-star-v1" || !activePack ? "紫毛基米" : activePack.name;
    if ($("#hudSkinBadge")) $("#hudSkinBadge").textContent = skinShort;
    if ($("#hudThemeBadge")) $("#hudThemeBadge").textContent = THEME_NAMES[ds.themePreset] || "星语紫";

    const wall = selectedWallpaper();
    const bgImg = $("#hudWallBg");
    if (bgImg && wall?.preview) {
      if (bgImg.getAttribute("src") !== wall.preview) bgImg.src = wall.preview;
      const op = Number.isFinite(Number(ds.opacity)) ? Number(ds.opacity) : 72;
      const scrim = Number.isFinite(Number(ds.scrim)) ? Number(ds.scrim) : 6;
      const hideBg = resolveSkinMode() === "host" || op <= 0;
      bgImg.style.opacity = hideBg ? "0" : String(Math.max(0.10, Math.min(0.76, (op / 100) * (1 - (scrim / 100) * 0.65) + 0.08)));
      if ($("#hudWallScrim")) {
        $("#hudWallScrim").style.opacity = String(Math.max(0.28, 0.78 - (op / 220) + (scrim / 160)));
      }
    }

    const petImg = $("#hud-pet-img");
    if (petImg && activePack?.preview && petImg.getAttribute("src") !== activePack.preview) {
      petImg.src = activePack.preview;
    }
    const scale = Number(s.scale || 220);
    if ($("#cat")) {
      $("#cat").style.width = `${44 + ((scale - 140) / 220) * 30}%`;
    }

    const qp = resolveQuotaPair();
    const themePreset = ds.themePreset || "violet";
    const sqVariant = s.sideQuotaVariant || "arc";
    const hudSq = $("#hudSq");
    if (hudSq) {
      hudSq.dataset.theme = themePreset;
      hudSq.hidden = s.sideQuotaEnabled === false;
      if (!hudSq.hidden) {
        renderStamina(hudSq, qp.raw5, qp.raw1, sqVariant, qp.isOrch, 1.0);
      }
    }
    const sqPrev = $("#sqPreview");
    if (sqPrev) {
      sqPrev.dataset.theme = themePreset;
      if (s.sideQuotaEnabled === false) sqPrev.textContent = "已隐藏";
      else renderStamina(sqPrev, qp.raw5, qp.raw1, sqVariant, qp.isOrch, 0.95);
    }

    if ($("#bubble")) $("#bubble").hidden = s.bubbleOn === false;
    if ($("#bubbleModel")) $("#bubbleModel").textContent = qp.modelLabel;
    if ($("#steps")) $("#steps").textContent = String(data.settings?.headPatTotal ?? 0).padStart(5, "0");

    const switcher = $("#hud-char-switcher");
    if (switcher) {
      const sig = JSON.stringify(packs.map(({ id, name, preview }) => [id, name, preview]));
      if (switcher.dataset.sig !== sig) {
        switcher.dataset.sig = sig;
        switcher.innerHTML = '<div class="char-list">' + packs.map((p) => {
          const shortDesc = ["lin-cat", "genai-pink"].includes(p.id) ? "粉毛 · 本地" : (p.id === "gemini-star-v1" ? "紫毛基米" : "自定义");
          return `<button type="button" class="char" data-c="${esc(p.id)}" aria-pressed="false"><img src="${esc(p.preview)}" alt=""><span><b>${esc(p.name)}</b><small>${esc(shortDesc)}</small></span></button>`;
        }).join("") + '</div><button type="button" class="char-more" aria-label="自定义角色" title="自定义角色" aria-haspopup="dialog">…</button>';
        switcher.querySelector(".char-more").onclick = () => $("#characterHelpDlg").showModal();
        $$("#hud-char-switcher .char").forEach((btn) => {
          btn.onclick = () => {
            if (data.settings.characterPack !== btn.dataset.c) {
              void save({ characterPack: btn.dataset.c }, `已切换为「${btn.querySelector("b")?.textContent || btn.dataset.c}」`);
            }
          };
        });
      }
      $$("#hud-char-switcher .char").forEach((btn) => {
        const on = btn.dataset.c === s.characterPack;
        if (on && !btn.classList.contains("on")) btn.scrollIntoView({ block: "nearest", inline: "nearest" });
        btn.classList.toggle("on", on);
        btn.setAttribute("aria-pressed", String(on));
      });
    }

    // Header stats
    if ($("#hName")) $("#hName").title = $("#hName").textContent = activePack?.name || skinShort;
    const fmtPct = (v) => (typeof v === "number" && Number.isFinite(v) ? `${Math.round(v)}<em>%</em>` : "—");
    const hostPool = window.CatstellaSideQuota.resolveHostQuotaPool(data.quotaWindows);
    const expired = data.quotaWindows?.online === false || data.quotaWindows?.stale;
    if ($("#hAgy5")) $("#hAgy5").innerHTML = fmtPct(s.manualQuota ? s.manualPercent : expired ? null : hostPool.fiveHour);
    if ($("#hAgy1")) $("#hAgy1").innerHTML = fmtPct(s.manualQuota ? s.manualWeeklyPercent : expired ? null : hostPool.weekly);
    if ($("#hWeb5")) $("#hWeb5").innerHTML = fmtPct(qp.web5);
    if ($("#hModel")) $("#hModel").title = $("#hModel").textContent = qp.modelLabel;
  }

  function renderPetPage() {
    const s = data.settings || {};
    if ($("#scale") && document.activeElement !== $("#scale")) {
      $("#scale").value = String(s.scale || 220);
      syncSliderVisual($("#scale"), (v) => `${Math.round(v)} px`);
    }
    if ($("#scaleB")) $("#scaleB").textContent = String(s.scale || 220);

    setGroupActive("pres", s.desktopPresentation === "mini-dock" ? "mini-dock" : "pet");
    syncSwitchState($("#hostWindowOnly"), s.hostWindowOnly === true);
    syncSwitchState($("#standaloneDesktopMode"), s.standaloneDesktopMode !== false);
    syncSwitchState($("#alwaysOnTop"), s.alwaysOnTop !== false);
    syncSwitchState($("#reducedMotion"), s.reducedMotion === true);
    syncSwitchState($("#clickThrough"), s.clickThrough === true);

    setGroupActive("uiLocale", s.uiLocale || "auto");
    setGroupActive("dialogueLocale", s.dialogueLocale || "zh-CN");
    setGroupActive("hon", s.userHonorificMode || "none");
    if ($("#custom-hon-row")) $("#custom-hon-row").hidden = (s.userHonorificMode || "none") !== "custom";
    if ($("#customHonorific") && document.activeElement !== $("#customHonorific")) {
      $("#customHonorific").value = s.customHonorific || "";
    }
    setGroupActive("click", s.clickCatAction || "talk");
    syncSwitchState($("#easterEggs"), s.easterEggs !== false);

    syncSwitchState($("#bubbleOn"), s.bubbleOn !== false);
    syncSwitchState($("#ambientChatter"), s.ambientChatter === true);
    setGroupActive("dur", String(s.turnCostDurationMs ?? 5000));
    syncSwitchState($("#soundOn"), s.sound === true);
    setGroupActive("snd", s.soundSet || "bubble-pop");

    const volPct = Math.round((Number.isFinite(Number(s.volume)) ? Number(s.volume) : 0.35) * 100);
    if ($("#vol") && document.activeElement !== $("#vol")) {
      $("#vol").value = String(volPct);
      syncSliderVisual($("#vol"), (v) => `${Math.round(v)}%`);
    }
    if ($("#audio-note")) $("#audio-note").textContent = `${s.sound === true ? "已启用" : "已静音"} · ${volPct}%`;
  }

  function groupLocalWallpapers(walls) {
    const ordered = [];
    const groups = new Map();
    for (const wall of walls) {
      const id = wall.pack?.id;
      if (!id) {
        ordered.push({ wall });
        continue;
      }
      if (!groups.has(id)) {
        const series = { id, name: wall.pack.name || id, walls: [] };
        groups.set(id, series);
        ordered.push(series);
      }
      groups.get(id).walls.push(wall);
    }
    for (const series of groups.values()) {
      series.walls.sort((a, b) => (a.pack.position ?? Infinity) - (b.pack.position ?? Infinity));
    }
    return { ordered, groups };
  }

  function foldWalls() {
    const grid = $("#walls"), more = $("#wallMore");
    const cards = Array.from(grid.children);
    const limit = 4;
    more.hidden = cards.length <= limit;
    const expanded = !more.hidden && more.getAttribute("aria-expanded") === "true";
    const first = cards.slice(0,limit);
    const active = cards.find(card => card.matches(".on") || card.querySelector("summary.on"));
    if (active && !first.includes(active)) first[limit-1] = active;
    for (const card of cards) {
      const hide = !expanded && !first.includes(card);
      if (hide && card.open) card.open = false;
      if (card.hidden !== hide) card.hidden = hide;
    }
    const text = expanded ? "收起图库  ⌃" : "展开全部 · 另有 " + (cards.length-limit) + " 项  ⌄";
    if (more.textContent !== text) more.textContent = text;
  }

  function renderSkinPage() {
    const themeSig = (data.thirdPartyActive || "") + "|" + (data.skinStatus?.nativePreset || "") + "|" + (data.skinStatus?.nativePresetId || "") + "|" + (data.skinStatus?.reason || "") + "|" + (data.skinStatus?.nativeMode || "") + "|" + (data.skinStatus?.nativeThemeMode || "") + "|" + (data.skinStatus?.nativeLightPreset || "") + "|" + (data.skinStatus?.nativeDarkPreset || "");
    if (renderedThemeActive !== themeSig) {
      renderAgyNativeThemes();
    } else {
      updateAgyModeBadge();
      renderNativeSlotSelectors();
    }
    if (!agyNativeLoaded) void refreshLocalThemes(true);
    const s = data.settings || {};
    const ds = data.dreamSkin || {};
    const walls = data.wallpapers || [];
    const curWall = selectedWallpaper();

    if ($("#wallpaper-count")) $("#wallpaper-count").textContent = `${walls.length} 张`;
    syncSwitchState($("#syncWallpaper"), s.syncWallpaper !== false);

    const wallGrid = $("#walls");
    if (wallGrid) {
      const sig = JSON.stringify(walls.map(({ id, preview, revision, pack, title, filePath, fileName }) =>
        [id, preview, revision, pack, title, filePath, fileName]));
      const { ordered, groups } = groupLocalWallpapers(walls);
      if (wallGrid.dataset.sig !== sig) {
        const expanded = new Set($$("#walls details[open]").map((series) => series.dataset.pack));
        wallGrid.dataset.sig = sig;
        const card = (w) => '<button type="button" class="wall" data-wid="' + esc(w.id) +
          '" aria-pressed="false" title="' + esc(w.title || w.fileName || w.id) + '"><img loading="lazy" decoding="async" src="' +
          esc(w.preview || "") + '" alt=""><span>' + esc(w.title || w.fileName || w.id) + '</span></button>';
        wallGrid.innerHTML = ordered.map((entry) => {
          if (entry.wall) return card(entry.wall);
          return '<details name="local-wall-series" class="wall-series" data-pack="' + esc(entry.id) + '"' +
            (expanded.has(entry.id) ? " open" : "") + '><summary class="wall-series-head">' +
            '<i class="folder-layers" aria-hidden="true"></i><img loading="lazy" decoding="async" alt="">' +
            '<svg class="wall-folder" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2M2 10h20l-2 9H4Z"/></svg><span class="wall-series-title">' + esc(entry.name) +
            '</span><span class="count-chip">' + entry.walls.length + ' 张</span></summary>' +
            '<div class="wall-series-items">' + entry.walls.map(card).join("") + '</div></details>';
        }).join("");
        $$("#walls .wall").forEach((btn) => {
          btn.onclick = () => {
            const wall = data.wallpapers.find((item) => item.id === btn.dataset.wid);
            if (wall) {
              void save({ dreamSkin: { wallpaperId: wall.id, wallpaperFile: wall.filePath || "" } },
                "已切换壁纸「" + btn.title + "」").then(() => scheduleNativeThemeAutoSync());
            }
          };
        });
      }
      $$("#walls .wall").forEach((btn) => {
        const active = btn.dataset.wid === curWall?.id;
        btn.classList.toggle("on", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      $$("#walls .wall-series").forEach((series) => {
        const group = groups.get(series.dataset.pack);
        const selected = group.walls.find((wall) => wall.id === curWall?.id);
        const head = series.querySelector("summary");
        head.classList.toggle("on", Boolean(selected));
        head.setAttribute("aria-label", group.name + " · " + group.walls.length + " 张" +
          (selected ? " · 当前壁纸：" + (selected.title || selected.fileName || selected.id) : ""));
        const preview = (selected || group.walls[0])?.preview;
        const img = head.querySelector("img");
        if (!preview) img.removeAttribute("src");
        else if (img.getAttribute("src") !== preview) img.src = preview;
      });
      foldWalls();
    }

    const op = Number.isFinite(Number(ds.opacity)) ? Number(ds.opacity) : 72;
    const scrim = Number.isFinite(Number(ds.scrim)) ? Number(ds.scrim) : 6;
    const iv = Number.isFinite(Number(ds.slideshowIntervalMinutes)) ? Number(ds.slideshowIntervalMinutes) : 5;

    if ($("#op") && ![$("#op"),$("#nativeWall")].includes(document.activeElement)) {
      $("#op").value = String(op);
      syncSliderVisual($("#op"), (v) => `${Math.round(v)}%`);
    }
    if ($("#opB")) $("#opB").textContent = String(Math.round(op));
    if ($("#scrim") && document.activeElement !== $("#scrim")) {
      $("#scrim").value = String(scrim);
      syncSliderVisual($("#scrim"), (v) => `${Math.round(v)}%`);
    }
    if ($("#scrimB")) $("#scrimB").textContent = String(Math.round(scrim));
    if ($("#iv") && document.activeElement !== $("#iv")) {
      $("#iv").value = String(iv);
      syncSliderVisual($("#iv"), (v) => (Math.round(v) === 60 ? "1 小时" : `${Math.round(v)} 分钟`));
    }
    $$("#ivTicks button").forEach((b) => b.classList.toggle("on", Number(b.dataset.v) === Math.round(iv)));

    syncSwitchState($("#slideshow"), ds.slideshow !== false);
    syncSwitchState($("#agyFollowNative"), ds.followNativePreset !== false);
    syncSwitchState($("#smartLight"), ds.smartLight === true || ds.liveThemeLight === true);

    const palette = ds.themePreset || "violet";
    setGroupActive("theme", palette);

    if ($("#atelier-wall-img") && curWall?.preview) {
      $("#atelier-wall-img").src = curWall.preview;
    }

    const box = $("#atelier-preview");
    const isGlass = ds.outputMode === "glass";
    const tint = /^#[0-9a-f]{6}$/i.test(ds.chatTint || "") ? ds.chatTint : "#181224";
    const chatOp = Number.isFinite(Number(ds.chatOpacity)) ? Number(ds.chatOpacity) : 88;
    const rawReplyOp = Number.isFinite(Number(ds.replyOpacity)) ? Number(ds.replyOpacity) : (isGlass ? 22 : 0);
    const effectiveReplyOp = isGlass ? rawReplyOp : 0;
    if (box) {
      box.dataset.palette = palette;
      box.style.setProperty("--at-op", String(op / 100));
      box.style.setProperty("--at-scrim", String(scrim / 100));
      const rgb = [1, 3, 5].map((i) => parseInt(tint.slice(i, i + 2), 16)).join(",");
      box.style.setProperty("--at-rgb", rgb);
      box.style.setProperty("--at-chat-op", String(chatOp / 100));
      box.style.setProperty("--at-reply-op", String(effectiveReplyOp / 100));
    }
    syncVeilControls();
    if ($("#chatTint") && document.activeElement !== $("#chatTint")) $("#chatTint").value = tint;
    if ($("#chatOp") && document.activeElement !== $("#chatOp")) {
      $("#chatOp").value = String(chatOp);
      syncSliderVisual($("#chatOp"), (v) => `${Math.round(v)}%`);
    }
    if ($("#replyOp")) {
      const replyDisabled = resolveSkinMode() !== "cdp" || !isGlass;
      $("#replyOp").disabled = replyDisabled;
      $("#replyOpWrap")?.classList.toggle("is-disabled", replyDisabled);
      if (document.activeElement !== $("#replyOp")) {
        $("#replyOp").value = String(rawReplyOp);
        syncSliderVisual($("#replyOp"), (v) => (!replyDisabled ? `${Math.round(v)}%` : "0% (玻璃关闭)"));
      }
    }
    syncSkinModeControls();

    const customList = $("#custom-theme-list");
    if (customList) {
      const themes = Array.isArray(s.customThemes) ? s.customThemes : [];
      const ctSig = JSON.stringify(themes.map((t) => [t.id, t.name, t.palette, t.opacity]));
      if (customList.dataset.sig !== ctSig) {
        customList.dataset.sig = ctSig;
        customList.innerHTML = themes.map((t) =>
          `<span class="custom-theme-pill"><button type="button" data-use-ct="${esc(t.id)}">${esc(t.name)}</button><button type="button" data-del-ct="${esc(t.id)}" aria-label="删除">×</button></span>`
        ).join("");
        customList.querySelectorAll("[data-use-ct]").forEach((b) => {
          b.onclick = () => {
            const item = themes.find((t) => t.id === b.dataset.useCt);
            if (!item) return;
            void save({
              bubbleTint: item.bubbleTint || "",
              bubbleOpacity: item.bubbleOpacity ?? 98,
              dreamSkin: {
                themePreset: item.palette || "violet",
                opacity: item.opacity ?? 72,
                chatTint: item.chatTint || "",
                chatOpacity: item.chatOpacity ?? null,
                replyOpacity: item.replyOpacity ?? null
              }
            }, `已应用主题「${item.name}」`).then(() => scheduleNativeThemeAutoSync());
          };
        });
        customList.querySelectorAll("[data-del-ct]").forEach((b) => {
          b.onclick = () => {
            const next = themes.filter((t) => t.id !== b.dataset.delCt);
            void save({ customThemes: next }, "已删除自定义主题");
          };
        });
      }
    }
  }

  function renderQuotaForecast() {
    const pool = window.CatstellaSideQuota.resolveHostQuotaPool(data.quotaWindows);
    const active = pool.pool === "claudeGpt" ? "claudeGpt" : "gemini";
    const windows = data.quotaForecast?.[active];
    const now = Date.now();
    $("#quotaForecastPool").textContent = active === "claudeGpt" ? "Claude / GPT" : "Gemini";
    for (const [id, sample] of [["Five", windows?.fiveHour], ["Week", windows?.weekly]]) {
      const result = window.CatstellaUsage.forecast(sample, now, data.settings?.manualQuota);
      const label = $("#forecast" + id);
      label.textContent = result.caption;
      label.parentElement.dataset.level = window.CatstellaSideQuota.levelForPercent(result.remaining);
      $("#forecast" + id + "Detail").textContent = result.detail;
    }
    const ledger = data.ledger || {};
    $("#forecastToday").textContent = String(ledger.todaySteps ?? 0);
    $("#forecastTokens").textContent = window.CatstellaUsage.tokens(ledger.todayTokens?.total) + " Token";
    const counts = window.CatstellaUsage.hourly(ledger.activityBuckets);
    const grid = $("#forecastActivity");
    const signature = counts.join(",");
    if (grid.dataset.signature === signature) return;
    grid.dataset.signature = signature;
    const peak = Math.max(1, ...counts);
    const captions = counts.map((count, hour) => String(hour).padStart(2, "0") + ":00 " + count + " 步");
    grid.setAttribute("aria-label", "近 24 小时活动，本地时段。" + captions.join("，"));
    grid.replaceChildren(...counts.map((count, hour) => {
      const cell = document.createElement("span");
      cell.title = captions[hour];
      if (count) cell.style.setProperty("--activity-level", Math.round(16 + 68 * count / peak) + "%");
      return cell;
    }));
  }

  function bindUsagePreview() {
    const pet = $("#hudPetView"), overlay = $("#popupPreview"), mount = $("#popupMount");
    const selected = () => data.settings.usagePopup === "detail" ? "detail" : "compact";
    let view, controller, timer, generation = 0;
    let changes = Promise.resolve();

    function close() {
      if (!controller) return;
      ++generation;
      clearTimeout(timer);
      controller.abort();
      controller = null;
      if (overlay.contains(document.activeElement) && activePage === "quota") {
        $('[data-popup][aria-pressed="true"]')?.focus({ preventScroll: true });
      }
      overlay.inert = true;
      pet.inert = false;
      // Keep the old content intact until the outgoing layer has faded away.
      const outgoing = view;
      const animations = document.hidden ? [] : overlay.getAnimations();
      void Promise.allSettled(animations.map(a => a.finished)).then(() => {
        if (!overlay.inert || view !== outgoing) return;
        view?.close();
        view = null;
        mount.replaceChildren();
      });
    }

    function restartTimer() {
      clearTimeout(timer);
      timer = setTimeout(close, 6000);
    }

    function refresh() {
      if (overlay.inert) return;
      const detail = selected() === "detail";
      const label = detail ? "详细预览" : "简明预览";
      const title = $("#popupPreviewLabel");
      if (view && title.textContent !== label && !data.settings.reducedMotion &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        mount.animate([{ opacity: .45, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }],
          { duration: 190, easing: "ease-out" });
      }
      title.textContent = label;
      if (!view) {
        const tip = window.CatstellaSideQuota.createQuotaTooltip();
        tip.dataset.open = "true";
        tip.hidden = false;
        mount.append(tip);
        view = window.CatstellaUsage.createView(tip, { preview: true });
      }
      view.render(data, window.CatstellaSideQuota.resolveSideQuotaMetrics(data), detail);
    }

    function arm() {
      if (!controller) {
        controller = new AbortController();
        const { signal } = controller;
        for (const type of ["pointermove", "pointerdown", "wheel", "keydown"]) {
          overlay.addEventListener(type, restartTimer, { signal, passive: true });
        }
        // Cursor travel from the selector to the preview crosses the gauge controls.
        // Dismiss on actual editing, never just because the pointer passed over.
        for (const el of $$(".gauge-settings, .quota-manual, #hud-char-switcher")) {
          for (const type of ["pointerdown", "focusin", "input", "click"]) {
            el.addEventListener(type, close, { signal, capture: true });
          }
        }
        document.addEventListener("keydown", e => {
          if (e.key === "Escape" && !e.isComposing) close();
        }, { signal });
        document.addEventListener("visibilitychange", () => { if (document.hidden) close(); }, { signal });
        $("#returnPet").addEventListener("click", close, { signal });
      }
      restartTimer();
    }

    for (const button of $$("[data-popup]")) {
      button.onclick = () => {
        const mode = button.dataset.popup;
        const ticket = ++generation;
        arm();
        // Wait for persistence before asking for session data. A late save must
        // not bring the preview back after a page switch or gauge edit.
        changes = changes.then(async () => {
          if (mode !== selected() && !await save({ usagePopup: mode })) {
            if (ticket === generation) close();
            return;
          }
          if (ticket !== generation || activePage !== "quota") return;
          pet.inert = true;
          overlay.inert = false;
          refresh();
          restartTimer();
        });
      };
    }
    return { refresh, close };
  }

  function renderQuotaPage() {
    renderQuotaForecast();
    const s = data.settings || {};
    const qp = resolveQuotaPair();
    const time = ts => Number.isFinite(ts) && ts > 0 && ts <= Date.now() + 60_000
      ? new Date(ts).toLocaleString(window.CatstellaI18n?.getLocale() || "zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "未知";
    const fmt = (v, rst) => {
      if (typeof v !== "number" || !Number.isFinite(v)) return "—";
      const pct = `${Math.round(v)}%`;
      const resetAt = typeof rst === "string" && /^\d{4}-\d{2}-\d{2}T/.test(rst) ? Date.parse(rst) : NaN;
      const hint = Number.isFinite(resetAt) ? time(resetAt) + " 重置" : rst;
      return hint ? pct + " · " + hint : pct;
    };

    if ($("#ms-agy5")) $("#ms-agy5").textContent = typeof qp.agy5 === "number" ? `${Math.round(qp.agy5)}%` : "—";
    if ($("#ms-agy1")) $("#ms-agy1").textContent = typeof qp.agy1 === "number" ? `${Math.round(qp.agy1)}%` : "—";
    if ($("#ms-claude5")) $("#ms-claude5").textContent = typeof qp.cg5 === "number" ? `${Math.round(qp.cg5)}%` : "—";
    if ($("#ms-web5")) $("#ms-web5").textContent = typeof qp.web5 === "number" ? `${Math.round(qp.web5)}%` : "—";
    if ($("#ms-steps")) $("#ms-steps").textContent = String(data?.ledger?.todaySteps || 0);

    if ($("#q-gem-5h")) $("#q-gem-5h").textContent = fmt(qp.agy5, qp.g5Reset);
    if ($("#q-gem-1w")) $("#q-gem-1w").textContent = fmt(qp.agy1, qp.g1Reset);
    if ($("#q-cg-5h")) $("#q-cg-5h").textContent = fmt(qp.cg5, qp.cg5Reset);
    if ($("#q-cg-1w")) $("#q-cg-1w").textContent = fmt(qp.cg1, qp.cg1Reset);
    const q = data.quotaWindows || {};
    const wc = data.webCompanion || {};
    const w = wc.quota || {};
    const agyStatus = q.online === false ? "已断连" : q.stale ? "读数已过期" :
      q.cached ? "上次读数" : q.online ? "宿主读数" : "等待连接";
    $("#q-agy-meta").textContent = (s.manualQuota ? "Gemini 手动记录 · " : "") +
      agyStatus + (q.fetchedAt ? " · 更新 " + time(q.fetchedAt) : " · 采样 " + time(q.observedAt));
    const webStatus = !wc.online ? "已断连" : w.displaySource === "estimate" ? "5 小时为会话估算" :
      w.displaySource === "official" ? "网页读数" : "等待读数";
    const times = time(w.fiveSampleAt) === time(w.weekSampleAt) ? "更新 " + time(w.fiveSampleAt) :
      "5 小时更新 " + time(w.fiveSampleAt) + " · 周更新 " + time(w.weekSampleAt);
    $("#q-web-meta").textContent = webStatus + " · " + times;
    $("#q-web-5h").textContent = fmt(qp.web5, w.resetHint);
    $("#q-web-1w").textContent = fmt(qp.web1, w.weeklyResetHint);
    if ($("#q-today-tokens")) {
      const total = data?.ledger?.todayTokens?.total;
      $("#q-today-tokens").textContent = typeof total === "number" ? total.toLocaleString(window.CatstellaI18n?.getLocale() || "zh-CN") : "—";
    }

    syncSwitchState($("#sqOn"), s.sideQuotaEnabled !== false);
    const popup = s.usagePopup === "detail" ? "detail" : "compact";
    for (const button of $$("[data-popup]")) {
      button.setAttribute("aria-pressed", String(button.dataset.popup === popup));
    }
    $("#popupHint").textContent = s.sideQuotaEnabled === false
      ? "耐力条已隐藏，仍可选中样式在左侧预览。"
      : s.clickThrough ? "选中样式可在左侧预览。关闭鼠标穿透后可悬停查看。" : "选择样式在左侧预览，点击耐力条仍显示简明气泡。";
    usagePreview.refresh();
    const variant = s.sideQuotaVariant || "arc";
    $$("#sqCards .sq-card").forEach((c) => c.classList.toggle("on", c.dataset.val === variant));
    setGroupActive("sqMode", s.sideQuotaMode || "remaining");
    setGroupActive("sqSrc", s.sideQuotaSource || "auto");
    setGroupActive("sqSize", s.sideQuotaSize || "md");
    setGroupActive("sqDist", s.sideQuotaDistance || "normal");
    setGroupActive("sqStyle", s.sideQuotaStyle || "glass");

    const sqPalette = s.sideQuotaPalette || "theme";
    $$("#sqPalettes .sq-swatch").forEach((sw) => sw.classList.toggle("on", sw.dataset.sqp === sqPalette));
    const sqPick = $(".sq-color-pick");
    if (sqPick) sqPick.classList.toggle("on", sqPalette === "custom");
    if ($("#sqColor") && document.activeElement !== $("#sqColor")) {
      $("#sqColor").value = /^#[0-9a-f]{6}$/i.test(s.sideQuotaColor || "") ? s.sideQuotaColor : "#7a52db";
    }
    const sqOp = Number.isFinite(Number(s.sideQuotaOpacity)) ? Number(s.sideQuotaOpacity) : 100;
    if ($("#sqOpacity") && document.activeElement !== $("#sqOpacity")) {
      $("#sqOpacity").value = String(sqOp);
      syncSliderVisual($("#sqOpacity"), (v) => `${Math.round(v)}%`);
    }
    if ($("#sqOpacityB")) $("#sqOpacityB").textContent = String(Math.round(sqOp));

    syncSwitchState($("#manualQuota"), s.manualQuota === true);
    if ($("#manual5h") && document.activeElement !== $("#manual5h")) $("#manual5h").value = String(s.manualPercent ?? 84);
    if ($("#manual1w") && document.activeElement !== $("#manual1w")) $("#manual1w").value = String(s.manualWeeklyPercent ?? 91);
  }

  function renderLinkPage() {
    renderPieSettings();
    const s = data.settings || {};
    const ds = data.dreamSkin || {};
    const diag = data.hostDiagnostic || {};
    const skin = data.skinStatus || {};
    const q = data.quotaWindows || {};

    const connected = Boolean(skin.connected || diag.connected || q.online);
    const cdpDisabled = !connected && (skin.reason === "cdp-disabled" || diag.state === "running-no-cdp" || q.status === "cdp-disabled");

    if ($("#host-status-txt")) {
      if (connected) {
        const portTxt = diag.port ? ` (端口 ${diag.port})` : "";
        const skinTxt = skin.externalVisualConflict
          ? "已退让外部壁纸冲突（AGY Console）"
          : skin.reason === "native-preset-follow"
            ? "已避让原生 Preset" + (skin.nativePreset ? `「${skin.nativePreset}」` : "") + "，切回 Default 自动恢复"
            : skin.applied
              ? "皮肤已应用"
              : (ds.enabled === true ? "等待注入皮肤" : "皮肤未启用");
        $("#host-status-txt").textContent = `🟢 已连接${portTxt} · ${skinTxt}`;
      } else if (cdpDisabled) {
        $("#host-status-txt").textContent = "⚠️ 检测到 Antigravity 运行但未开调试端口 — 请点击下方“配置快捷方式”并重启 Antigravity";
      } else if (diag.running) {
        $("#host-status-txt").textContent = "🟡 Antigravity 正在启动或未发现目标窗口…";
      } else {
        $("#host-status-txt").textContent = "⚪ 未检测到 Antigravity 运行";
      }
    }

    if ($("#btnCfgShortcut")) {
      $("#btnCfgShortcut").textContent = diag.shortcutsConfigured ? "✓ 快捷方式已配置" : "配置快捷方式";
    }

    syncSwitchState($("#startupHostLink"), startup.hostLink === true);
    syncSwitchState($("#startupAutoStart"), startup.autoStart === true);
    if ($("#startupHostLink")) $("#startupHostLink").disabled = startup.supported === false;
    if ($("#startupAutoStart")) $("#startupAutoStart").disabled = startup.supported === false;

    const wc = data.webCompanion || {};
    if ($("#web-bridge-status")) {
      const pTxt = wc.port ? `127.0.0.1:${wc.port}` : "127.0.0.1";
      $("#web-bridge-status").textContent = wc.online
        ? `${pTxt} · 🟢 ${wc.active ? "浏览器活跃同步中" : "已连接"}`
        : `${pTxt} · ⚪ 监听就绪，打开 Gemini 网页自动联动`;
    }
    syncSwitchState($("#syncCharacter"), s.syncCharacter !== false);
    syncSwitchState($("#syncInteraction"), s.syncInteraction !== false);
    setGroupActive("dm", s.petDisplayMode || "both");

    syncSwitchState($("#autoUpdateCheck"), s.autoUpdateCheck !== false);
  }

  function isStoreItemInstalled(item) {
    const ledger = data?.onlineInstalls;
    const hasLedger = ledger && typeof ledger === "object";
    const key = `${item.kind}:online-${item.id}`;
    if (item.kind === "wallpaper") {
      if (hasLedger) return Boolean(ledger[key]) && (data.wallpapers || []).some((w) => w.id === "online-" + item.id);
      return (data.wallpapers || []).some((w) => w.id === item.id || w.id === "online-" + item.id);
    }
    if (item.kind === "character") {
      if (hasLedger) return Boolean(ledger[key]) && (data.characterPacks || []).some((p) => p.id === "online-" + item.id);
      return (data.characterPacks || []).some((p) => p.id === item.id || p.id === "online-" + item.id);
    }
    return false;
  }

  function isStoreItemActive(item) {
    if (item.kind === "wallpaper") {
      const w = selectedWallpaper();
      return Boolean(w && (w.id === item.id || w.id === "online-" + item.id));
    }
    if (item.kind === "character") {
      const cur = data?.settings?.characterPack;
      return Boolean(cur && (cur === item.id || cur === "online-" + item.id));
    }
    if (item.kind === "theme") {
      const ds = data?.dreamSkin || {};
      const map = { "violet-default": "violet", "midnight-blue": "ocean" };
      return map[item.id] ? ds.themePreset === map[item.id] : ds.onlineThemeId === item.id;
    }
    return false;
  }

  function storeCapabilities(entry) {
    const labels = new Map([
      ["visual","纯视觉"], ["static","纯视觉"], ["纯视觉","纯视觉"],
      ["wallpaper-pack","系列壁纸"], ["系列壁纸","系列壁纸"],
      ["animated","动态视觉"], ["dynamic-visual","动态视觉"], ["动态视觉","动态视觉"],
    ]);
    const capabilities = new Set(["纯视觉"]);
    if (entry.kind === "wallpaper" && entry.isPack) capabilities.add("系列壁纸");
    for (const item of entry.frames) {
      if (Array.isArray(item.tags)) {
        item.tags.forEach(tag => { if (labels.has(tag)) capabilities.add(labels.get(tag)); });
      }
    }
    return [...capabilities];
  }

  function groupStoreEntries(items) {
    const map = new Map();
    for (const item of items) {
      if (!item || !item.id) continue;
      const gid = item.pack?.id || item.id;
      let entry = map.get(gid);
      if (!entry) {
        entry = {
          id: gid,
          kind: item.kind,
          title: item.pack?.name || item.name || gid,
          source: item.pack?.source || "",
          frames: []
        };
        map.set(gid, entry);
      }
      entry.frames.push(item);
    }
    for (const entry of map.values()) {
      entry.frames.sort((a, b) => (a.pack?.position || 0) - (b.pack?.position || 0));
      entry.isPack = entry.frames.length > 1;
      entry.lead = entry.frames[0];
      entry.capabilities = storeCapabilities(entry);
      entry.preview = entry.lead?.preview || "";
      entry.updatedAt = entry.frames.reduce((latest, it) => ((it.updatedAt || "") > latest ? (it.updatedAt || "") : latest), "");
      entry.description = entry.isPack
        ? `系列图包 · 共 ${entry.frames.length} 张壁纸`
        : (entry.lead?.description || "Catstella 扩展内容资产");
      entry.searchText = [
        entry.title, ...entry.capabilities,
        ...entry.frames.flatMap((it) => [it.name || "", it.description || "", it.credit || "", it.author || ""])
      ].join(" ").toLowerCase();
    }
    return [...map.values()];
  }

  function getEntryInstallState(entry) {
    const total = entry.frames.length;
    const installedCount = entry.frames.filter((f) => isStoreItemInstalled(f)).length;
    const activeFrame = entry.frames.find((f) => isStoreItemActive(f)) || null;
    const active = Boolean(activeFrame);
    const allInstalled = total > 0 && installedCount === total;
    const partial = entry.isPack && installedCount > 0 && installedCount < total;

    let badgeTxt = "可安装";
    let stateClass = "";
    if (active) {
      badgeTxt = "使用中";
      stateClass = "on";
    } else if (entry.isPack) {
      if (allInstalled) {
        badgeTxt = `已安装 ${total}/${total}`;
        stateClass = "installed";
      } else if (partial) {
        badgeTxt = `已装 ${installedCount}/${total}`;
        stateClass = "partial";
      }
    } else if (allInstalled) {
      badgeTxt = "已安装";
      stateClass = "installed";
    }

    let btnTxt = entry.isPack ? "安装整套" : "安装并应用";
    if (entry.isPack) {
      if (active && allInstalled) btnTxt = "已应用";
      else if (allInstalled) btnTxt = "应用首张";
      else btnTxt = "安装整套";
    } else {
      if (active) btnTxt = "已应用";
      else if (allInstalled) btnTxt = "应用";
    }

    return { installedCount, total, allInstalled, partial, active, activeFrame, badgeTxt, stateClass, btnTxt };
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function parseCreditInfo(item, entry) {
    const raw = String(item?.credit || entry?.lead?.credit || item?.author || entry?.author || "Catstella").trim();
    const paren = raw.match(/^([^（(]+)[（(]([^）)]+)[）)](.*)$/);
    if (paren) {
      const author = paren[1].replace(/^原作[:：]\s*/, "").trim() || "Catstella";
      const license = [paren[2].trim(), paren[3].trim()].filter(Boolean).join(" · ");
      return { raw, author, short: author, license };
    }
    const author = raw.replace(/^原作[:：]\s*/, "").trim() || "Catstella";
    const parts = raw.split("·").map((x) => x.trim()).filter(Boolean);
    return {
      raw,
      author: parts[0] || author,
      short: parts[0] || author,
      license: parts.length > 1 ? parts.slice(1).join(" · ") : ""
    };
  }

  function resolveThemeSpec(item) {
    if (!item) return { palette: data?.dreamSkin?.themePreset || "violet", opacity: 75, live: false };
    const cached = themePreviewCache.get(item.id);
    if (cached) return { ...cached, live: true };
    if (item.id === "midnight-blue") return { palette: "ocean", opacity: 75, live: false };
    if (item.id === "violet-default") return { palette: "violet", opacity: 88, live: false };
    return { palette: item.palette || "violet", opacity: Number.isFinite(Number(item.opacity)) ? Number(item.opacity) : 75, live: false };
  }

  function ensureThemePreview(item, onLoaded) {
    if (!item || item.kind !== "theme" || themePreviewCache.has(item.id)) return;
    void api.online("preview-theme", item.id).then((res) => {
      if (res?.ok && res.palette) {
        themePreviewCache.set(item.id, {
          palette: res.palette,
          opacity: Number.isFinite(Number(res.opacity)) ? Number(res.opacity) : 75
        });
        onLoaded?.();
      }
    }).catch(() => {});
  }

  function resolveBestWallpaperSrc(item) {
    if (!item) return "";
    const alt = "online-" + item.id;
    const local = (data?.wallpapers || []).find((w) => w.id === item.id || w.id === alt);
    if (local?.preview) return { src: local.preview, badge: "✓ 本地原图", hd: true };
    const cachedUrl = hdPreviewCache.get(item.id);
    if (cachedUrl) return { src: cachedUrl, badge: "✦ HD 原图", hd: true };
    if (hdPreviewPending.has(item.id)) return { src: item.preview || "", badge: "◌ 加载高清…", hd: false };
    return { src: item.preview || "", badge: "缩略图", hd: false };
  }

  function ensureHdPreview(item, onLoaded) {
    if (!item || item.kind !== "wallpaper") return;
    const alt = "online-" + item.id;
    if ((data?.wallpapers || []).some((w) => (w.id === item.id || w.id === alt) && w.preview)) return;
    if (hdPreviewCache.has(item.id) || hdPreviewPending.has(item.id)) return;
    hdPreviewPending.add(item.id);
    void api.online("preview-image", item.id).then((res) => {
      hdPreviewPending.delete(item.id);
      // A failed request must not trigger an immediate render -> retry loop.
      if (!res?.ok || !res.url) return;
      hdPreviewCache.set(item.id, res.url);
      onLoaded?.();
      // A second viewer may have joined while the first request was pending.
      if ($("#immersiveDlg")?.open && immEntry?.frames?.[immIndex]?.id === item.id) renderImmersivePreview();
    }).catch(() => {
      hdPreviewPending.delete(item.id);
    });
  }

  function renderNoticeBar() {
    const bar = $("#hudNoticeBar");
    const dismissedVer = String(data?.settings?.dismissedUpdateVersion || "").trim();
    const showUpdate = Boolean(updateNotice?.latest && updateNotice.latest !== dismissedVer);
    const newCount = storeNoticeDismissed ? 0 : newCatalogIds.size;

    if ($("#dot-link")) $("#dot-link").hidden = !showUpdate;
    if ($("#dot-store")) $("#dot-store").hidden = newCatalogIds.size === 0;
    if (!bar) return;

    const sig = JSON.stringify([showUpdate ? updateNotice.latest : "", showUpdate && updateNotice.autoInstallSupported === true, newCount, updateAutoState, updateAutoVer, updateAutoMsg]);
    if (bar.dataset.sig === sig) return;
    bar.dataset.sig = sig;

    const pieces = [];
    if (showUpdate) {
      const autoReady = updateAutoState === "ready" && updateAutoVer === updateNotice.latest;
      const autoBusy = updateAutoState === "downloading";
      const autoLabel = autoBusy
        ? "正在下载校验…"
        : autoReady
          ? `立即重启安装 v${esc(updateNotice.latest)}`
          : "下载并校验更新";
      const subText = updateAutoMsg
        ? esc(updateAutoMsg)
        : `当前运行 v${esc(updateNotice.current || "")}`;
      const allowAuto = updateNotice.autoInstallSupported === true;
      pieces.push(`
        <div class="hud-notice-item">
          <div><strong>✨ 发现新版本 v${esc(updateNotice.latest)}</strong><span>${allowAuto ? subText : "未配置可信发布签名，请通过 Release 页面手动下载校验"}</span></div>
          <div class="pillrow">
            ${allowAuto ? `<button type="button" class="pill on" data-notice-auto-update ${autoBusy ? "disabled" : ""}>${autoLabel}</button>` : ""}
            <button type="button" class="pill ${allowAuto ? "" : "on"}" data-notice-download>Release 页面 ↗</button>
            <button type="button" class="pill" data-notice-dismiss-upd>忽略此版</button>
          </div>
        </div>`);
    }
    if (newCount > 0) {
      pieces.push(`
        <div class="hud-notice-item">
          <div><strong>🎁 内容商店上新 ${newCount} 项素材</strong><span>可一键试看与 SHA-256 校验安装</span></div>
          <div class="pillrow">
            <button type="button" class="pill on" data-notice-store>去看看</button>
            <button type="button" class="pill" data-notice-dismiss-store>知道了</button>
          </div>
        </div>`);
    }
    bar.innerHTML = pieces.join("");
    bar.hidden = pieces.length === 0;

    bar.querySelector("[data-notice-auto-update]")?.addEventListener("click", async () => {
      const ver = updateNotice?.latest;
      if (!ver || updateAutoState === "downloading") return;
      if (updateAutoState === "ready" && updateAutoVer === ver) {
        updateAutoState = "downloading";
        updateAutoMsg = "正在启动已校验安装器并退出旧版…";
        renderNoticeBar();
        const applied = await api.online("apply-update", ver).catch(() => null);
        if (applied?.ok && applied.launching) {
          say(`正在升级至 v${ver}…`);
          setTimeout(() => void api.command("quit"), 300);
        } else {
          updateAutoState = "error";
          updateAutoMsg = "启动安装器失败，可点右侧 Release 页面手动下载";
          renderNoticeBar();
        }
        return;
      }
      updateAutoState = "downloading";
      updateAutoMsg = "正在从 GitHub 下载安装包并校验 Ed25519 签名与 SHA-256…";
      renderNoticeBar();
      const prep = await api.online("prepare-update").catch(() => null);
      if (prep?.ok && prep.status === "ready") {
        updateAutoState = "ready";
        updateAutoVer = prep.version || ver;
        if (updateNotice?.latest === ver && updateAutoVer !== ver) {
          updateNotice = { ...updateNotice, latest: updateAutoVer };
        }
        updateAutoMsg = `v${updateAutoVer} 签名与 SHA-256 校验通过，点击即可静默升级`;
      } else {
        updateAutoState = "error";
        const errMap = {
          "unsupported-platform": "当前平台请点右侧 Release 页面手动下载",
          "unverified-publisher": "当前版本未启用受信任签名公钥，请手动下载",
          "signature-missing": "发布清单缺少 Ed25519 签名，已拒绝自动更新",
          "signature-invalid": "Ed25519 签名验证未通过，已自动拦截并清理",
          "downgrade-or-invalid": "版本校验未通过（禁止降级）",
          "sha256-mismatch": "SHA-256 校验未通过，已自动丢弃缓存",
          "connection": "下载超时或网络异常，请稍后重试",
          "checksum-unavailable": "校验清单下载失败（请检查网络/代理）",
          "checksum-missing": "校验清单中未匹配到安装包哈希",
          "up-to-date": "当前已是最新版本，无需升级",
          "write-failed": "更新目录或校验文件写入失败，请检查磁盘空间和权限",
          "failed": "安装包写入或 PE 头校验失败"
        };
        updateAutoMsg = errMap[prep?.reason] || `自动准备失败 (${prep?.reason || "unknown"})，可点右侧手动下载`;
      }
      renderNoticeBar();
    });
    bar.querySelector("[data-notice-download]")?.addEventListener("click", () => {
      void api.online("release");
    });
    bar.querySelector("[data-notice-dismiss-upd]")?.addEventListener("click", () => {
      const ver = updateNotice?.latest;
      updateNotice = null;
      if (ver) void save({ dismissedUpdateVersion: ver }, `已忽略 v${ver} 提醒`);
      else renderNoticeBar();
    });
    bar.querySelector("[data-notice-store]")?.addEventListener("click", () => {
      showPage("store");
    });
    bar.querySelector("[data-notice-dismiss-store]")?.addEventListener("click", () => {
      void markCatalogSeen();
    });
  }

  async function markCatalogSeen() {
    storeNoticeDismissed = true;
    const allIds = catalogItems.map((i) => i.id).filter(Boolean).slice(0, 128);
    newCatalogIds.clear();
    renderNoticeBar();
    storeGridSignature = null;
    if (activePage === "store") renderStore();
    if (allIds.length) {
      await api.save({ seenCatalogIds: allIds }).then((u) => { if (u) data = u; }).catch(() => {});
    }
  }

  function renderStore() {
    const q = ($("#storeSearch")?.value || "").trim().toLowerCase();
    const kindLabels = { wallpaper: "壁纸", character: "桌宠样式", theme: "主题配色" };
    const entries = groupStoreEntries(catalogItems);
    const entryById = new Map(entries.map((e) => [e.id, e]));

    const featured = entries.find((x) => x.id === "moriyama-catgirl-pack")
      || entries.find((x) => x.kind === "wallpaper" && x.isPack)
      || entries.find((x) => x.kind === "wallpaper")
      || entries[0];
    const heroSignature = JSON.stringify(featured ? [featured.id, featured.title, featured.description, featured.preview, featured.capabilities, featured.frames.length] : null);
    if (featured && storeHeroSignature !== heroSignature) {
      if ($("#storeHeroTitle")) $("#storeHeroTitle").textContent = featured.title || "精选资产";
      if ($("#storeHeroDesc")) $("#storeHeroDesc").textContent = featured.description || "Catstella 在线内容包";
      if ($("#storeHeroImg") && $("#storeHeroImg").getAttribute("src") !== (featured.preview || "")) {
        if (featured.preview) $("#storeHeroImg").src = featured.preview;
        else $("#storeHeroImg").removeAttribute("src");
      }
      $("#storeHeroUse").onclick = () => void applyStoreEntry(featured);
      $("#storeHeroDetail").onclick = () => openStoreDialog(featured);
      storeHeroSignature = heroSignature;
    }

    const list = entries.filter((entry) => {
      if (activeStoreCat === "recent") {
        // show items sorted or flagged recent
      } else if (activeStoreCat !== "all" && entry.kind !== activeStoreCat) {
        return false;
      }
      if (q && !entry.searchText.includes(q)) {
        return false;
      }
      return true;
    });
    if (activeStoreCat === "recent") {
      list.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    }

    const grid = $("#storeGrid");
    if (!grid) return;
    const signature = JSON.stringify([catalogOffline, activeStoreCat, q, [...newCatalogIds].sort(),
      list.map((entry) => [entry.id, entry.kind, entry.title, entry.description, entry.preview, entry.capabilities, entry.frames.map((f) => f.id)])]);
    if (storeGridSignature !== signature) {
      const focused = grid.contains(document.activeElement) ? document.activeElement : null;
      const focusedId = focused?.closest(".store-card")?.dataset.sid;
      const focusedAction = focused?.hasAttribute("data-apply") ? "[data-apply]" : "[data-detail]";
      const scroll = $("#main-scroll");
      const scrollTop = scroll?.scrollTop;
      storeGridSignature = signature;
      if (!entries.length) {
        grid.innerHTML = `<p class="desc">${catalogOffline ? "离线种子目录为空，可点击刷新目录重试～" : "正在加载内容目录…"}</p>`;
        return;
      }
      grid.innerHTML = list.map((entry) => {
        const st = getEntryInstallState(entry);
        const kindLbl = entry.isPack ? "系列图包" : (kindLabels[entry.kind] || entry.kind);
        const previewUrl = entry.preview || "";
        const credit = parseCreditInfo(entry.lead, entry);
        const isNew = entry.frames.some((f) => newCatalogIds.has(f.id));
        const zoomBtn = entry.kind === "wallpaper" || entry.kind === "theme"
          ? `<button type="button" class="store-cover-zoom" data-zoom="${esc(entry.id)}" title="沉浸预览" aria-label="沉浸预览">⛶</button>`
          : "";
        const coverInner = entry.kind === "theme"
          ? `<div class="store-cover"><div class="store-theme-swatch" style="background:linear-gradient(135deg,#1d1730,#382a5a)"><div class="store-swatch-pills"><span style="width:42px;background:var(--accent)"></span><span style="width:24px;background:var(--accent-2)"></span></div><small style="color:rgba(255,255,255,0.88);font-weight:700">${esc(entry.title)}</small></div>${zoomBtn}</div>`
          : `<div class="store-cover${entry.kind === "character" ? " is-char" : ""}"><img loading="lazy" decoding="async" src="${esc(previewUrl)}" alt="${esc(entry.title)}">${entry.isPack ? `<span class="store-pack-count">${entry.frames.length} 张合集</span>` : ""}${zoomBtn}</div>`;
        return `
          <article class="store-card${entry.isPack ? " is-pack" : ""}${st.active ? " active" : ""}" data-sid="${esc(entry.id)}">
            <div class="store-card-inner">
              ${coverInner}
              <div class="store-card-body">
                <div class="store-meta">
                  <div class="pillrow">
                    <span class="store-badge">${esc(kindLbl)}</span>
                    ${isNew ? '<span class="store-new-pill">NEW</span>' : ""}
                  </div>
                  <span class="store-state-pill${st.stateClass ? " " + st.stateClass : ""}">${esc(st.badgeTxt)}</span>
                </div>
                <h4>${esc(entry.title)}</h4>
                <p>${esc(entry.description)}</p>
                <div class="capability-tags">${entry.capabilities.map((tag) => '<span class="capability-tag">' + esc(tag) + '</span>').join("")}</div>
                <div class="store-credit-line" title="${esc(credit.raw)}">✦ ${esc(credit.short)}</div>
                <div class="store-actions">
                  <button type="button" class="pill" data-detail="${esc(entry.id)}">详情</button>
                  <button type="button" class="pill on" data-apply="${esc(entry.id)}">${esc(st.btnTxt)}</button>
                </div>
              </div>
            </div>
          </article>`;
      }).join("") || `<p class="desc">没有找到匹配「${esc(q)}」的内容素材～</p>`;

      grid.querySelectorAll("[data-apply]").forEach((b) => {
        b.onclick = () => {
          const entry = entryById.get(b.dataset.apply);
          if (entry) void applyStoreEntry(entry);
        };
      });
      grid.querySelectorAll("[data-detail]").forEach((b) => {
        b.onclick = () => {
          const entry = entryById.get(b.dataset.detail);
          if (entry) openStoreDialog(entry);
        };
      });
      grid.querySelectorAll("[data-zoom]").forEach((b) => {
        b.onclick = (e) => {
          e.stopPropagation();
          const entry = entryById.get(b.dataset.zoom);
          if (entry) openImmersivePreview(entry, 0);
        };
      });
      if (focusedId) {
        const card = [...grid.querySelectorAll(".store-card")].find((el) => el.dataset.sid === focusedId);
        card?.querySelector(focusedAction)?.focus({ preventScroll: true });
      }
      if (scroll) scroll.scrollTop = scrollTop;
    }
    // State-only snapshots update labels in place, preserving card/button/image nodes.
    const visibleById = new Map(list.map((entry) => [entry.id, entry]));
    for (const card of grid.querySelectorAll(".store-card")) {
      const entry = visibleById.get(card.dataset.sid);
      if (!entry) continue;
      const st = getEntryInstallState(entry);
      card.classList.toggle("active", st.active);
      const pill = card.querySelector(".store-state-pill");
      const apply = card.querySelector("[data-apply]");
      pill.classList.toggle("on", st.stateClass === "on");
      pill.classList.toggle("installed", st.stateClass === "installed");
      pill.classList.toggle("partial", st.stateClass === "partial");
      if (pill.textContent !== st.badgeTxt) pill.textContent = st.badgeTxt;
      if (apply.textContent !== st.btnTxt) apply.textContent = st.btnTxt;
    }
    if (activeDlgEntry && $("#storeDlg")?.open) {
      const latestEntry = entryById.get(activeDlgEntry.id);
      if (latestEntry) {
        activeDlgEntry = latestEntry;
        renderStoreDialog();
      }
    }
  }

  async function applyOnlineItem(item, { refreshDialog = false } = {}) {
    const msg = `正在应用「${item.name || item.id}」…`;
    say(msg);
    if ($("#dlgStatus") && $("#storeDlg")?.open) $("#dlgStatus").textContent = msg;
    const res = await api.online("install", item.id);
    if (res?.ok) {
      data = await api.get() || data;
      render();
      if (refreshDialog && activeDlgEntry && $("#storeDlg")?.open) renderStoreDialog();
      const doneMsg = `已应用「${item.name || item.id}」`;
      say(doneMsg);
      if ($("#dlgStatus") && $("#storeDlg")?.open) $("#dlgStatus").textContent = doneMsg;
    } else {
      const errMsg = res?.message || (res?.reason === "connection" ? "连接 GitHub 失败，请检查网络或代理" : "应用失败，请稍后重试");
      say(errMsg);
      if ($("#dlgStatus") && $("#storeDlg")?.open) $("#dlgStatus").textContent = errMsg;
    }
  }

  async function installPackEntry(entry) {
    const missing = entry.frames.filter((f) => !isStoreItemInstalled(f));
    if (!missing.length) {
      await applyOnlineItem(entry.frames[0], { refreshDialog: true });
      return;
    }
    let done = 0;
    for (const frame of missing) {
      const progMsg = `正在安装「${entry.title}」(${done + 1}/${missing.length})…`;
      say(progMsg);
      if ($("#dlgStatus") && $("#storeDlg")?.open) $("#dlgStatus").textContent = progMsg;
      const res = await api.online("download", frame.id);
      if (!res?.ok) {
        const errMsg = res?.message || (res?.reason === "connection" ? "连接 GitHub 失败，请检查网络或代理" : `安装失败（已完成 ${done}/${missing.length}）`);
        say(errMsg);
        if ($("#dlgStatus") && $("#storeDlg")?.open) $("#dlgStatus").textContent = errMsg;
        data = await api.get() || data;
        render();
        return;
      }
      done++;
    }
    const st = getEntryInstallState(entry);
    if (!st.active && entry.frames[0]) {
      const applied = await api.online("install", entry.frames[0].id);
      if (!applied?.ok) {
        const errMsg = applied?.message || "安装完成但应用失败，请稍后重试";
        say(errMsg);
        if ($("#dlgStatus") && $("#storeDlg")?.open) $("#dlgStatus").textContent = errMsg;
        data = await api.get() || data;
        render();
        return;
      }
    }
    data = await api.get() || data;
    render();
    if (activeDlgEntry && $("#storeDlg")?.open) renderStoreDialog();
    const okMsg = `已安装整套「${entry.title}」（${entry.frames.length} 张）`;
    say(okMsg);
    if ($("#dlgStatus") && $("#storeDlg")?.open) $("#dlgStatus").textContent = okMsg;
  }

  async function applyStoreEntry(entry) {
    if (!entry) return;
    if (entry.isPack) {
      const st = getEntryInstallState(entry);
      if (!st.allInstalled) {
        await installPackEntry(entry);
      } else {
        await applyOnlineItem(entry.frames[0]);
      }
      return;
    }
    await applyOnlineItem(entry.lead);
  }

  function renderStoreDialog() {
    const entry = activeDlgEntry;
    if (!entry || document.hidden) return;
    if (activeDlgIndex < 0 || activeDlgIndex >= entry.frames.length) activeDlgIndex = 0;
    const item = entry.frames[activeDlgIndex] || entry.lead;
    const kindLabels = { wallpaper: "壁纸", character: "桌宠样式", theme: "主题配色" };
    const credit = parseCreditInfo(item, entry);
    const srcUrl = item.source || entry.source || "";
    const installed = isStoreItemInstalled(item);
    const active = isStoreItemActive(item);

    if ($("#dlgKind")) $("#dlgKind").textContent = entry.isPack ? `系列图包 · ${kindLabels[entry.kind] || entry.kind}` : (kindLabels[entry.kind] || "素材详情");
    if ($("#dlgTitle")) $("#dlgTitle").textContent = entry.isPack ? `${entry.title} · ${item.name || item.id}` : (item.name || item.id);
    if ($("#dlgDesc")) $("#dlgDesc").textContent = item.description || entry.description || "Catstella 扩展内容资产";
    if ($("#dlgAuthor")) $("#dlgAuthor").textContent = `By ${credit.author}`;
    if ($("#dlgLicense")) {
      $("#dlgLicense").textContent = credit.license;
      $("#dlgLicense").hidden = !credit.license;
    }
    if ($("#dlgImmersive")) {
      $("#dlgImmersive").hidden = entry.kind !== "wallpaper" && entry.kind !== "theme";
    }
    const wallBest = entry.kind === "wallpaper" ? resolveBestWallpaperSrc(item) : null;
    if ($("#dlgHdBadge")) {
      $("#dlgHdBadge").hidden = entry.kind !== "wallpaper";
      if (wallBest) $("#dlgHdBadge").textContent = wallBest.badge;
    }

    const media = $("#dlgMedia");
    if (media) {
      if (entry.kind === "theme") {
        const targetSpec = resolveThemeSpec(item);
        const curWall = selectedWallpaper();
        const wallSrc = curWall?.preview || "";
        const curPalette = data?.dreamSkin?.themePreset || "violet";
        const curOpacity = Number.isFinite(Number(data?.dreamSkin?.opacity)) ? Number(data.dreamSkin.opacity) : 72;
        media.innerHTML = `
          <div class="dlg-theme-compare">
            <div class="dlg-compare-pane" data-palette="${esc(curPalette)}" style="--cmp-op:${(curOpacity / 100).toFixed(2)}">
              ${wallSrc ? `<img src="${esc(wallSrc)}" alt="">` : ""}
              <div class="dlg-cmp-scrim"></div>
              <div class="dlg-compare-head"><span>当前搭配</span><span>${esc(THEME_NAMES[curPalette] || curPalette)} · ${Math.round(curOpacity)}%</span></div>
              <div class="dlg-compare-chat"><span>提问气泡预览</span><p>当前 Antigravity 回复底色效果</p></div>
            </div>
            <div class="dlg-compare-pane" data-palette="${esc(targetSpec.palette)}" style="--cmp-op:${(targetSpec.opacity / 100).toFixed(2)}">
              ${wallSrc ? `<img src="${esc(wallSrc)}" alt="">` : ""}
              <div class="dlg-cmp-scrim"></div>
              <div class="dlg-compare-head"><span>✦ 此主题效果</span><span>${esc(THEME_NAMES[targetSpec.palette] || targetSpec.palette)} · ${Math.round(targetSpec.opacity)}%</span></div>
              <div class="dlg-compare-chat"><span>提问气泡预览</span><p>应用后对比效果${targetSpec.live ? "（已实时加载）" : ""}</p></div>
            </div>
          </div>`;
        ensureThemePreview(item, () => {
          if ($("#storeDlg")?.open && activeDlgEntry?.id === entry.id) renderStoreDialog();
        });
      } else {
        const imgSrc = wallBest ? wallBest.src : (item.preview || "");
        media.innerHTML = imgSrc
          ? `<img id="dlgImg" src="${esc(imgSrc)}" alt="${esc(item.name || "")}">`
          : `<small style="padding:24px;color:var(--soft)">无预览图像</small>`;
        $("#dlgImg")?.addEventListener("click", () => {
          if (entry.kind === "wallpaper") openImmersivePreview(entry, activeDlgIndex);
        });
        if (entry.kind === "wallpaper") {
          ensureHdPreview(item, () => {
            if ($("#storeDlg")?.open && activeDlgEntry?.id === entry.id) renderStoreDialog();
          });
        }
      }
    }

    const meta = $("#dlgMeta");
    if (meta) {
      const chips = [];
      chips.push(active ? "✓ 使用中" : (installed ? "已安装本地" : "在线待下载"));
      chips.push(...entry.capabilities);
      const sz = formatBytes(item.size);
      if (sz) chips.push(sz);
      if (item.updatedAt) chips.push(`更新 ${item.updatedAt}`);
      if (entry.isPack) chips.push(`合集 ${activeDlgIndex + 1}/${entry.frames.length}`);
      if (item.sha256) chips.push(`SHA-256 ${item.sha256.slice(0, 8)}…`);
      meta.innerHTML = chips.map((c) => `<span class="dlg-meta-chip">${esc(c)}</span>`).join("");
      meta.hidden = chips.length === 0;
    }

    const packNav = $("#dlgPackNav");
    const strip = $("#dlgStrip");
    if (packNav) packNav.hidden = !entry.isPack;
    if ($("#dlgCounter")) $("#dlgCounter").textContent = `${activeDlgIndex + 1} / ${entry.frames.length}`;
    if ($("#dlgSource")) {
      $("#dlgSource").hidden = !srcUrl;
      $("#dlgSource").dataset.url = srcUrl;
    }

    if (strip) {
      strip.hidden = !entry.isPack;
      if (entry.isPack) {
        strip.innerHTML = entry.frames.map((frame, i) => `
          <button type="button" class="dlg-strip-thumb${i === activeDlgIndex ? " on" : ""}" data-frame-idx="${i}" aria-label="${esc(frame.name || frame.id)}">
            <img loading="lazy" decoding="async" src="${esc(frame.preview || "")}" alt="">
            ${isStoreItemInstalled(frame) ? '<span class="dlg-strip-done">✓</span>' : ""}
          </button>`).join("");
        strip.querySelectorAll("[data-frame-idx]").forEach((btn) => {
          btn.onclick = () => {
            activeDlgIndex = Number(btn.dataset.frameIdx) || 0;
            renderStoreDialog();
          };
        });
      } else {
        strip.innerHTML = "";
      }
    }

    const missingCount = entry.isPack ? entry.frames.filter((f) => !isStoreItemInstalled(f)).length : 0;
    if ($("#dlgUninstall")) $("#dlgUninstall").hidden = !installed;
    if ($("#dlgInstallAll")) {
      $("#dlgInstallAll").hidden = !entry.isPack || missingCount === 0;
      $("#dlgInstallAll").textContent = `安装整套 (${missingCount})`;
    }
    if ($("#dlgUse")) {
      $("#dlgUse").textContent = active ? "已应用" : (installed ? "立即应用" : "安装并应用");
    }
  }

  function renderImmersivePreview() {
    const entry = immEntry;
    const dlg = $("#immersiveDlg");
    if (!entry || !dlg || document.hidden) return;
    if (immIndex < 0 || immIndex >= entry.frames.length) immIndex = 0;
    const item = entry.frames[immIndex] || entry.lead;
    const credit = parseCreditInfo(item, entry);
    const srcUrl = item.source || entry.source || "";
    const curWall = selectedWallpaper();
    const curPack = (data?.characterPacks || []).find((p) => p.id === data?.settings?.characterPack) || data?.characterPacks?.[0];

    const isTheme = entry.kind === "theme";
    const themeSpec = isTheme ? resolveThemeSpec(item) : null;
    const curPalette = data?.dreamSkin?.themePreset || "violet";
    const curOp = Number.isFinite(Number(data?.dreamSkin?.opacity)) ? Number(data.dreamSkin.opacity) : 72;
    const curScrim = Number.isFinite(Number(data?.dreamSkin?.scrim)) ? Number(data.dreamSkin.scrim) : 6;

    const activePalette = isTheme ? (immCompareCurrent ? curPalette : themeSpec.palette) : curPalette;
    const defaultOp = isTheme ? (immCompareCurrent ? curOp : themeSpec.opacity) : 100;
    const opVal = immCustomOp !== null ? immCustomOp : defaultOp;
    const scrimVal = immCustomScrim !== null ? immCustomScrim : (isTheme ? curScrim : 18);

    const stage = $("#immStage");
    if (stage) {
      stage.dataset.palette = activePalette;
      stage.style.setProperty("--imm-op", (opVal / 100).toFixed(2));
      stage.style.setProperty("--imm-scrim", (scrimVal / 100).toFixed(2));
    }
    const wallBest = isTheme ? null : resolveBestWallpaperSrc(item);
    if ($("#immHdBadge")) {
      $("#immHdBadge").hidden = isTheme;
      if (wallBest) $("#immHdBadge").textContent = wallBest.badge;
    }
    if ($("#immWall")) {
      const src = isTheme ? (curWall?.preview || "") : (wallBest ? wallBest.src : (item.preview || ""));
      if ($("#immWall").getAttribute("src") !== src) $("#immWall").src = src;
    }
    if (!isTheme) {
      ensureHdPreview(item);
    }
    if ($("#immMockPet") && curPack?.preview && $("#immMockPet").getAttribute("src") !== curPack.preview) {
      $("#immMockPet").src = curPack.preview;
    }
    if ($("#immMockChat")) $("#immMockChat").hidden = !immChatVisible;
    if ($("#immToggleChat")) $("#immToggleChat").classList.toggle("on", immChatVisible);
    if ($("#immCompare")) {
      $("#immCompare").hidden = !isTheme;
      $("#immCompare").classList.toggle("on", immCompareCurrent);
      $("#immCompare").textContent = immCompareCurrent ? "查看目标主题" : "对比当前搭配";
    }
    if ($("#immKind")) $("#immKind").textContent = isTheme ? "主题沉浸预览" : (entry.isPack ? `系列图包 · ${immIndex + 1}/${entry.frames.length}` : "壁纸沉浸预览");
    if ($("#immTitle")) $("#immTitle").textContent = entry.isPack ? `${entry.title} · ${item.name || item.id}` : (item.name || item.id);
    if ($("#immCredit")) $("#immCredit").textContent = `By ${credit.author}${credit.license ? ` · ${credit.license}` : ""}`;
    if ($("#immSource")) {
      $("#immSource").hidden = !srcUrl;
      $("#immSource").dataset.url = srcUrl;
    }
    if ($("#immNav")) $("#immNav").hidden = !entry.isPack;
    if ($("#immCounter")) $("#immCounter").textContent = `${immIndex + 1} / ${entry.frames.length}`;
    if ($("#immOp")) $("#immOp").value = String(Math.round(opVal));
    if ($("#immOpVal")) $("#immOpVal").textContent = `${Math.round(opVal)}%`;
    if ($("#immScrim")) $("#immScrim").value = String(Math.round(scrimVal));
    if ($("#immScrimVal")) $("#immScrimVal").textContent = `${Math.round(scrimVal)}%`;
    if ($("#immApply")) {
      const installed = isStoreItemInstalled(item);
      const active = isStoreItemActive(item);
      $("#immApply").textContent = active ? "✓ 已应用" : (installed ? "✦ 立即应用" : "✦ 安装并应用");
    }
    if (isTheme) {
      ensureThemePreview(item, () => {
        if ($("#immersiveDlg")?.open && immEntry?.id === entry.id) renderImmersivePreview();
      });
    }
  }

  function openImmersivePreview(entry, frameIdx = 0) {
    immEntry = entry;
    immIndex = frameIdx;
    immCompareCurrent = false;
    immCustomOp = null;
    immCustomScrim = null;
    immChatVisible = true;
    renderImmersivePreview();
    if (!$("#immersiveDlg")?.open) $("#immersiveDlg")?.showModal();
  }

  function openStoreDialog(entry, frameIdx = 0) {
    activeDlgEntry = entry;
    activeDlgIndex = frameIdx;
    if ($("#dlgStatus")) $("#dlgStatus").textContent = "";
    renderStoreDialog();
    $("#storeDlg")?.showModal();
  }

  function renderActivePage(page = activePage) {
    if (page === "pet") renderPetPage();
    else if (page === "skin") renderSkinPage();
    else if (page === "quota") renderQuotaPage();
    else if (page === "link") renderLinkPage();
    else if (page === "store") renderStore();
  }

  let lastSyncedHostMode = "";
  let modeSyncLockUntil = 0;

  function syncHudModeFromHost() {
    const skin = data?.skinStatus || {};
    if (!skin.connected) {
      renderModeButton();
      return;
    }
    if (hudModePref === "auto") {
      const hostMode = skin.nativeMode === "dark" || skin.nativeMode === "light" ? skin.nativeMode : "";
      if (hostMode && skin.nativeThemeMode === "system" && Date.now() >= modeSyncLockUntil) {
        lastSyncedHostMode = hostMode;
      }
    }
    renderModeButton();
  }

  function render() {
    window.CatstellaI18n?.applySettingsLocale(data);
    syncHudModeFromHost();
    document.documentElement.toggleAttribute("data-reduced-motion", data.settings?.reducedMotion === true);
    if (data.settings?.volume === 0) stopPreview();
    renderHudAndHeader();
    renderNoticeBar();
    renderActivePage(activePage);
  }

  // Read-only preview. The backend resolves the declared asset, never a path from the DOM.
  // Decode a single frame and discard the original so animated themes stay still in the grid.
  const thumbnails = new Map();
  let thumbnailQueue = Promise.resolve();
  let gallerySig = "";
  const themeObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      themeObserver.unobserve(entry.target);
      entry.target.loadArt?.();
    }
  }, { root: $("#main-scroll"), rootMargin: "100px" });

  async function themeThumbnail(payload) {
    const result = await api.host(payload.plugin ? "agy-theme-preview" : "themes-preview", payload);
    const match = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(result?.preview || "");
    if (!match) return "";
    const encoded = result.preview.slice(match[0].length);
    const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) : Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const frame = await createImageBitmap(new Blob([bytes], { type: match[1] }));
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 576;
      canvas.height = 360;
      const scale = Math.max(canvas.width / frame.width, canvas.height / frame.height);
      const w = frame.width * scale, h = frame.height * scale;
      canvas.getContext("2d").drawImage(frame, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      return canvas.toDataURL("image/webp", 0.84);
    } finally { frame.close(); }
  }

  function paintThemeArt(node, theme, immediate = false) {
    const valid = color => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color || "");
    const light = theme.mode === "light";
    node.style.setProperty("--theme-base", valid(theme.background) ? theme.background : light ? "#efeaf8" : "#242134");
    node.style.setProperty("--theme-key", valid(theme.primary) ? theme.primary : light ? "#7550b7" : "#bda1ff");
    const img = document.createElement("img");
    img.alt = "";
    img.hidden = true;
    node.replaceChildren(img);
    node.dataset.source = "配色示意";
    if (theme.request?.plugin && theme.surfaces && !immediate) {
      scene(node,theme,!theme.surfaces.includes("chat") && theme.surfaces.includes("home"));
      node.style.setProperty("--scene-wall", String((theme.surfaces.includes("chat") ? theme.chat : theme.home)/100));
      node.style.setProperty("--scene-alpha",String(theme.column/100));
    }
    if (!theme.request) return;
    const key = JSON.stringify(theme.request);
    node.loadArt = () => {
      if (!thumbnails.has(key)) {
        const task = thumbnailQueue.then(() => img.isConnected ? themeThumbnail(theme.request) : "").catch(() => "");
        thumbnails.set(key, task);
        thumbnailQueue = task.then(url => {
          if (!url && thumbnails.get(key) === task) thumbnails.delete(key);
        });
        if (thumbnails.size > 24) thumbnails.delete(thumbnails.keys().next().value);
      }
      thumbnails.get(key).then(url => {
        if (!img.isConnected || !url) return;
        img.src = url;
        img.hidden = false;
        node.dataset.source = "壁纸预览";
      });
    };
    if (immediate) node.loadArt();
    else themeObserver.observe(node);
  }

  function colorHex(s, fallback) {
    if (/^#[a-f0-9]{6}$/i.test(s)) return s;
    return /^#[a-f0-9]{3}$/i.test(s) ? "#" + [...s.slice(1)].map(c => c+c).join("") : fallback;
  }

  // A small workbench mock, assembled solely from filtered colours and local rasters.
  function scene(node, theme, home) {
    const light = theme.mode === "light";
    node.classList.add("simulated");
    node.classList.toggle("home-view", home);
    node.style.setProperty("--scene-ink", colorHex(theme.foreground, light ? "#241f30" : "#f8f6ff"));
    node.style.setProperty("--scene-card", colorHex(theme.card, light ? "#ffffff" : "#292738"));
    node.style.setProperty("--scene-side", colorHex(theme.sidebar, colorHex(theme.background,light?"#f0eff6":"#201e2a")));
    const work = document.createElement("div");
    work.className = "work-sample";
    work.setAttribute("aria-hidden", "true");
    work.innerHTML = '<div class="work-side"><b>✦</b> 新对话<i></i><i></i><i></i></div><div class="work-main"><div class="work-column"></div><div class="work-note">帮我整理今天的计划</div><div class="work-answer"><b>✦　</b>我们先从最重要的一件事开始。</div><div class="work-hello">✦　今天想做什么？</div><div class="work-prompt">输入消息 <b>↑</b></div></div>';
    node.append(work);
  }

  const pins = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem("catstella.themePins") || "[]");
    if (Array.isArray(saved)) for (const id of saved) if (typeof id === "string") pins.add(id);
  } catch {}
  let previewSession = 0;
  function openThemePreview(item) {
    const dialog = $("#themePreview"), art = $("#themePreviewArt"), variants = $("#themeVariants");
    const result = $("#editResult"), apply = $("#applyTheme"), pin = $("#pinTheme");
    $("#themePreviewTitle").textContent = item.name;
    const updatePin = () => {
      pin.textContent = pins.has(item.key) ? "取消置顶" : "置顶";
      pin.setAttribute("aria-pressed",String(pins.has(item.key)));
    };
    pin.onclick = () => {
      if (pins.has(item.key)) pins.delete(item.key); else pins.add(item.key);
      try { localStorage.setItem("catstella.themePins", JSON.stringify([...pins])); }
      catch { result.textContent = "置顶仅本次有效"; }
      updatePin();
      renderThemeGallery(resolveActiveHostPreset());
    };
    updatePin();
    dialog.onclose = () => { ++previewSession; };
    const select = theme => {
      const session = ++previewSession;
      for (const button of variants.children) {
        const active = button.variant === theme;
        button.classList.toggle("on", active);
        button.setAttribute("aria-pressed", String(active));
      }
      result.textContent = "";
      const name = theme.label || theme.id;
      const slotText = theme.mode === "light" ? "浅色" : "深色";
      $("#themePreviewHint").textContent = item.local ? "本地 CDP 主题仅预览图片，应用时会检查权限。"
        : theme.mode !== resolveEffectiveHudMode()
          ? `「${name}」将用于${slotText}槽位，保留当前明暗模式。原插件保持不变。`
          : `「${name}」将通过调试连接应用${slotText}预设并开启自动避让。原插件保持不变。`;
      $("#themeViews").hidden = !!item.local;
      let frame = 0;
      function show(home) {
        const current = ++frame;
        const slot = home ? "home" : "chat";
        art.style.removeProperty("--scene-column");
        art.classList.remove("simulated", "home-view");
        const request = theme.request && theme.surfaces?.includes(slot) ? {...theme.request,slot} : null;
        paintThemeArt(art, item.local ? theme : {...theme, request}, true);
        if (item.local) return;
        scene(art,theme,home);
        art.style.setProperty("--scene-wall",String((theme[slot] ?? 100)/100));
        art.style.setProperty("--scene-alpha",String(home ? 0 : (theme.column || 0)/100));
        if (!home && theme.request && theme.surfaces?.includes("chatColumn")) {
          themeThumbnail({...theme.request,slot:"chatColumn"}).then(url => {
            if (url && current === frame && previewSession === session) art.style.setProperty("--scene-column",'url("' + url + '")');
          }).catch(()=>{});
        }
        for (const [id,on] of [["viewHome",home],["viewChat",!home]]) {
          $("#"+id).classList.toggle("on",on);
          $("#"+id).setAttribute("aria-pressed",String(on));
        }
      }
      $("#viewHome").onclick = () => show(true);
      $("#viewChat").onclick = () => show(false);
      show(!theme.surfaces?.includes("chat") && !!theme.surfaces?.includes("home"));
      apply.disabled = !item.local && (!theme.request || !theme.revision);
      apply.textContent = item.local ? "启用本地主题" : "应用预设";
      apply.onclick = async () => {
        if (item.local) { dialog.close(); selectLocalTheme(item.localTheme); return; }
        apply.disabled = true;
        clearTimeout(agyAutoSyncTimer);
        result.textContent = "正在等待反重力确认…";
        try {
          const keepMode = theme.mode !== resolveEffectiveHudMode();
          const res = await api.host("agy-theme-apply", {
            plugin: theme.request.plugin,
            file: theme.file,
            revision: theme.revision,
            keepMode,
            desiredThemeMode: desiredHostThemeMode()
          });
          if (!res?.ok) throw Error(res?.message || "未确认预设，请检查反重力外观设置");
          data = await api.get() || data;
          render();
          if (previewSession === session) {
            result.textContent = keepMode || res.keepMode
              ? `已选中「${res.label}」写入${slotText}槽位${hudModePref === "auto" ? "（保持自动明暗）" : ""}。`
              : `反重力已选中「${res.label}」，已开启自动避让。`;
          }
        } catch (err) {
          if (previewSession === session) result.textContent = String(err?.message || err);
        } finally {
          if (previewSession === session) apply.disabled = false;
        }
      };
    };
    variants.replaceChildren(...item.variants.map(theme => {
      const b = document.createElement("button");
      b.className = "pill";
      b.type = "button";
      b.variant = theme;
      b.textContent = item.local ? "本地 CDP" : (theme.label || theme.id) + (theme.mode === "light" ? " · 浅色" : " · 深色");
      b.onclick = () => select(theme);
      return b;
    }));
    select(item.cover);
    dialog.showModal();
  }

  function renderThemeGallery(hostPreset) {
    const plugins = agyNativeStatus?.otherThemePlugins || [];
    const sig = JSON.stringify([plugins, agyNativeStatus?.managedThemes, localThemes, hostPreset, [...pins], data.thirdPartyActive, document.documentElement.dataset.mode]);
    if (sig === gallerySig) return;
    gallerySig = sig;
    const items = [];
    const current = hostPreset.active && hostPreset.name.toLowerCase();
    for (const plugin of plugins) {
      const variants = (plugin.themes || []).map(t => ({ ...t, request: t.file && { plugin: plugin.dir, file: t.file } }));
      if (!variants.length) continue;
      for (const t of variants) if (t.request && t.surfaces) t.request.slot = t.surfaces.includes("chat") ? "chat" : "home";
      const live = current && !hostPreset.managed && variants.find(t =>
        (!hostPreset.mode || t.mode === hostPreset.mode) && [t.label,t.id].some(s => s?.trim().toLowerCase() === current));
      const cover = live || variants.find(t => t.mode === document.documentElement.dataset.mode) || variants[0];
      items.push({ key:"plugin/"+plugin.dir, name: plugin.name || plugin.dir, variants, cover, live: !!live });
    }
    for (const theme of localThemes) {
      if (theme.error) continue;
      const cover = { request: { id: theme.id } };
      items.push({ key:"local/"+theme.id, localTheme:theme, name: theme.name, local: true, live: !hostPreset.following && data.thirdPartyActive === theme.id, cover, variants: [cover] });
    }
    items.sort((a,b) => Number(pins.has(b.key)) - Number(pins.has(a.key)) || Number(b.live) - Number(a.live));
    $("#themeCount").textContent = items.length + " 套";
    $("#themeGalleryHint").textContent = items.length
      ? "点击预览、置顶或应用。切换原生预设后，猫星会暂停自己的皮肤。"
      : "尚未识别到第三方主题。安装插件或导入本地主题后重新扫描。";
    themeObserver.disconnect();
    const grid = $("#themeGallery");
    const more = $("#themeMore");
    const draw = expanded => {
      more.hidden = items.length <= 4;
      more.setAttribute("aria-expanded", String(expanded));
      more.textContent = expanded ? "收起" : "查看全部 " + items.length + " 套";
      themeObserver.disconnect();
      grid.replaceChildren(...items.slice(0, expanded ? items.length : 4).map(item => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "wall theme-tile" + (item.live ? " on" : "");
        card.setAttribute("aria-haspopup", "dialog");
        card.title = "预览 " + item.name;
        const art = document.createElement("div");
        art.className = "theme-art";
        paintThemeArt(art, item.cover);
        const label = document.createElement("span");
        label.textContent = item.name;
        const badge = document.createElement("small");
        badge.textContent = item.live ? "使用中" : pins.has(item.key) ? "已置顶" : item.local ? "CDP" : item.variants.length + " 个预设";
        card.append(art, badge, label);
        card.onclick = () => openThemePreview(item);
        return card;
      }));
    };
    more.onclick = () => draw(more.getAttribute("aria-expanded") !== "true");
    draw(more.getAttribute("aria-expanded") === "true" && items.length > 4);
  }

  let localThemes = [];
  let renderedThemeActive;
  let themeRequest = 0;
  let pendingTheme;
  const themeStatus = (message, gallery = false) => {
    $("#themesStatus").textContent = message;
    $("#localThemeStatus").textContent = gallery ? "" : message;
    $("#themesStatus").hidden = !gallery;
  };

  function renderLocalThemes() {
    const active = data.thirdPartyActive || "";
    const hostPreset = resolveActiveHostPreset();
    renderedThemeActive = active + "|" + (data.skinStatus?.nativePreset || "") + "|" + (data.skinStatus?.nativePresetId || "") + "|" + (data.skinStatus?.reason || "") + "|" + (data.skinStatus?.nativeMode || "") + "|" + (data.skinStatus?.nativeThemeMode || "") + "|" + (data.skinStatus?.nativeLightPreset || "") + "|" + (data.skinStatus?.nativeDarkPreset || "");
    $("#themesDisable").hidden = !active && !data.settings?.thirdPartyTheme?.id;
    const node = $("#themesList");
    const cards = localThemes.map((theme) => {
      const article = document.createElement("article");
      article.className = "local-theme-row";
      article.toggleAttribute("data-active", !hostPreset.following && active === theme.id);
      const title = document.createElement("b");
      title.textContent = theme.name + (active === theme.id ? (hostPreset.following ? " · 已避让" : " · 使用中") : "");
      article.append(title);
      const tags = document.createElement("div");
      tags.className = "capability-tags";
      for (const tag of theme.tags || []) {
        const chip = document.createElement("span");
        chip.className = "capability-tag";
        chip.textContent = tag;
        chip.toggleAttribute("data-external", tag.includes("外置") || tag.includes("脚本"));
        tags.append(chip);
      }
      article.append(tags);
      const details = document.createElement("p");
      details.className = "desc";
      details.textContent = theme.error || [
        theme.version && ("版本 " + theme.version),
        theme.sourceRepo,
        theme.sha256 && ("SHA-256 " + theme.sha256),
        theme.tags?.some(tag => tag.includes("外置")) && "含本机脚本／外置扩展，Catstella 不代执行，请按原仓库自行管理。",
      ].filter(Boolean).join(" · ");
      if (details.textContent) article.append(details);
      const actions = document.createElement("div");
      actions.className = "pillrow";
      const addButton = (text, onClick) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "pill";
        button.textContent = text;
        button.onclick = onClick;
        actions.append(button);
      };
      if (!theme.error && (active !== theme.id || data.settings?.thirdPartyTheme?.digest !== theme.digest)) {
        addButton(active === theme.id ? "重新确认" : "启用", () => selectLocalTheme(theme));
      }
      if (!theme.error && theme.sourceRepo) addButton("检查更新", () => void checkLocalTheme(theme));
      if (actions.childElementCount) article.append(actions);
      return article;
    });
    renderThemeGallery(hostPreset);
    node.replaceChildren(...cards);
  }

  async function refreshLocalThemes(quiet = false) {
    const request = ++themeRequest;
    thumbnails.clear();
    gallerySig = "";
    if (!quiet) themeStatus("正在扫描主题…", true);
    try {
      const [result] = await Promise.all([
        api.host("themes-list"),
        refreshAgyNativeThemes().catch(() => {}),
      ]);
      if (request !== themeRequest) return;
      localThemes = Array.isArray(result?.items) ? result.items : [];
      renderLocalThemes();
      if (!quiet) {
        const count = agyNativeStatus?.otherThemePlugins?.length || 0;
        themeStatus(`已识别 ${count} 个 Antigravity 第三方 /theme 插件，${localThemes.length} 个本地主题`, true);
      }
    } catch (err) { if (request === themeRequest) themeStatus(String(err?.message || err), true); }
  }

  async function activateLocalTheme(theme, confirmed) {
    try {
      const hostPreset = resolveActiveHostPreset();
      if (hostPreset.active && data?.skinStatus?.connected) {
        const reset = await api.host("agy-theme-apply", { target: "default" });
        if (!reset?.ok) throw Error(reset?.message || "未确认切回 Default，已保留原选择");
      }
      await api.host("themes-activate", {id: theme.id, digest: theme.digest, confirmed});
      themeStatus("已选择「" + theme.name + "」 · 等待宿主应用");
    } catch (err) { themeStatus(String(err?.message || err)); }
  }

  function selectLocalTheme(theme) {
    if (!data.settings?.thirdPartyThemesAccepted || theme.scripted) {
      pendingTheme = theme;
      const dialog = $("#themeRiskDlg");
      $("#themeRiskPack").textContent = "将启用「" + theme.name + "」。";
      dialog.returnValue = "cancel";
      dialog.showModal();
      return;
    }
    void activateLocalTheme(theme, false);
  }

  async function checkLocalTheme(theme) {
    themeStatus("正在检查「" + theme.name + "」");
    try {
      const upstream = await api.host("themes-check", {id: theme.id});
      const version = upstream.versionChanged == null ? "本地版本未填写" : upstream.versionChanged ? "与本地版本不同" : "版本一致";
      const hash = upstream.shaChanged == null ? "SHA-256 无法比对" : upstream.shaChanged ? "SHA-256 已变化" : "SHA-256 一致";
      themeStatus("上游 " + upstream.version + " · " + version + " · " + hash);
    } catch (err) { themeStatus(String(err?.message || err)); }
  }

  async function importLocalTheme(selected) {
    try {
      const files = {};
      let externalAddons = false;
      let bytes = 0;
      if (selected.length > 256) throw Error("所选目录文件过多");
      for (const file of selected) {
        const relative = file.webkitRelativePath ? file.webkitRelativePath.split("/").slice(1).join("/") : file.name;
        if (/\.(?:bat|cmd|py|ps1|exe|dll|asar|vsix|crx|xpi)$/i.test(file.name) || /^readme/i.test(file.name)) {
          externalAddons = true;
          continue;
        }
        if (!/^(?:theme\.json|[a-z0-9][\w.-]*\.(?:css|js)|(?:assets\/)?[a-z0-9][\w.-]*\.(?:png|jpe?g|webp|svg))$/i.test(relative)) continue;
        bytes += file.size;
        if (bytes > 2 * 1024 * 1024 || Object.hasOwn(files, relative)) throw Error("主题过大或文件名重复");
        const result = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(Error("无法读取主题文件"));
          reader.readAsDataURL(file);
        });
        files[relative] = result.slice(result.indexOf(",") + 1);
      }
      if (!Object.hasOwn(files, "theme.json")) throw Error("未找到 theme.json");
      await api.host("themes-import", {files, externalAddons});
      await refreshLocalThemes();
      themeStatus("已导入本地主题");
    } catch (err) { themeStatus(String(err?.message || err)); }
  }

  let agyNativeStatus = null;
  let agyNativeLoaded = false;
  // Always generate paired dark + light variants so switching color schemes never drops back to Default.
  const agyNativeMode = "both";
  let agyNativeSlots = "home-chat";
  let agyReadVeil = true;
  let veilPercent = 68;
  let userSkinModePref = "";
  let agyAutoSyncTimer = 0;
  try {
    const savedNativeSlots = localStorage.getItem("catstella_agy_native_slots");
    if (savedNativeSlots === "all") agyNativeSlots = "home-chat";
    else if (["home-chat", "home", "none"].includes(savedNativeSlots)) agyNativeSlots = savedNativeSlots;
    const savedReadVeil = localStorage.getItem("catstella_agy_read_veil");
    if (savedReadVeil === "0" || savedReadVeil === "1") agyReadVeil = savedReadVeil === "1";
    const savedVeil = localStorage.getItem("catstella_native_veil_pct");
    if (savedVeil !== null && /^\d{1,3}$/.test(savedVeil)) veilPercent = Math.min(100, Number(savedVeil));
    const savedSkinPref = localStorage.getItem("catstella_skin_mode");
    if (["native", "cdp", "host"].includes(savedSkinPref)) userSkinModePref = savedSkinPref;
  } catch {}
  const agyMsg = (text) => { if ($("#agyThemeStatus")) $("#agyThemeStatus").textContent = text; };

  function findManagedThemeByName(presetName, presetId = "", presetPlugin = "") {
    const managed = agyNativeStatus?.managedThemes || [];
    if (!managed.length) return null;
    const normalize = (v) => String(v || "").trim().replace(/^["']|["']$/g, "").toLowerCase();
    if (presetPlugin && normalize(presetPlugin) !== "catstella-themes") return null;
    const candidates = new Set();
    for (const raw of [presetName, presetId]) {
      const k = normalize(raw);
      if (!k) continue;
      candidates.add(k);
      const tail = k.split(/[:/]/).pop();
      if (tail) {
        candidates.add(tail);
        candidates.add(tail.replace(/\.json$/i, ""));
        candidates.add(tail.replace(/-(dark|light)$/i, ""));
      }
    }
    const matched = managed.find((item) => {
      const label = normalize(item?.label);
      const id = normalize(item?.id);
      const base = id.replace(/-(dark|light)$/i, "");
      return candidates.has(label) || candidates.has(id) || (base && candidates.has(base));
    });
    if (matched) return matched;
    return null;
  }

  function resolveActiveHostPreset() {
    const skin = data?.skinStatus || {};
    const following = skin.reason === "native-preset-follow";
    const active = following || skin.nativePresetActive === true;
    const name = String(skin.nativePreset || "").trim();
    const id = String(skin.nativePresetId || "").trim();
    const plugin = String(skin.nativePresetPlugin || "").trim();
    const managed = active ? findManagedThemeByName(name, id, plugin) : null;
    const looksCatstella = Boolean(
      managed
      || plugin.toLowerCase() === "catstella-themes"
      || id.toLowerCase().includes("catstella-themes")
      || (!agyNativeLoaded && name.toLowerCase().startsWith("catstella"))
    );
    return { active, following, name, id, plugin, mode: skin.nativeMode, managed, looksCatstella };
  }

  function resolveSkinMode() {
    const hostPreset = resolveActiveHostPreset();
    if (hostPreset.following) {
      if (hostPreset.managed || hostPreset.looksCatstella) return "native";
      if (!hostPreset.name && !hostPreset.id && !hostPreset.plugin && userSkinModePref === "native" && agyNativeStatus?.managedThemes?.length) {
        return "native";
      }
      return "host";
    }
    if (data?.thirdPartyActive || data?.dreamSkin?.enabled === true) return "cdp";
    if (userSkinModePref === "host") return "host";
    return "native";
  }

  function computeNativeThemeOpacities(ds) {
    const op = Number.isFinite(Number(ds?.opacity)) ? Math.max(0, Math.min(100, Number(ds.opacity))) : 72;
    if (op <= 0) return { homeOpacity: 0, chatOpacity: 0 };
    const opacity = Math.round(Math.max(0.01, Math.min(1.0, op / 100)) * 100) / 100;
    return { homeOpacity: opacity, chatOpacity: opacity };
  }

  // Native chatColumn is independent from the CDP background scrim.
  const lighting = createWallpaperLight();
  let sampled = null;
  function wallSample() {
    const wall = selectedWallpaper();
    const src = wall?.preview || "";
    const key = [src,wall?.revision].join("|");
    if (sampled?.key !== key) {
      const current = {key, levels:null, ready:false};
      sampled = current;
      current.task = lighting.sample(src).then(levels => {
        current.levels = levels;
        current.ready = true;
        if (current === sampled && data?.dreamSkin?.smartLight) syncVeilControls();
        return levels;
      });
    }
    return sampled;
  }
  function smartVeils(levels, percent) {
    const pct = light => Math.round(100 * lighting.protection(levels,light,percent/100));
    return {dark:pct(false),light:pct(true)};
  }
  function isSmartLightOn(ds = data?.dreamSkin) {
    return ds?.smartLight === true || ds?.liveThemeLight === true;
  }

  function syncVeilControls() {
    const range = $("#veilOpacity");
    const mode = resolveSkinMode();
    const native = mode === "native";
    const smart = isSmartLightOn();
    const reading = smart ? wallSample() : null;
    const light = agyNativeMode === "light" || (agyNativeMode === "both" && document.documentElement.dataset.mode === "light");
    const wallPct = Number($("#op").value);
    const hasChat = agyNativeSlots === "home-chat" && wallPct > 0;
    const auto = !!reading?.levels;
    const enabled = (auto || agyReadVeil) && hasChat;
    const values = auto ? smartVeils(reading.levels,wallPct) : null;
    const veil = auto ? values[light ? "light" : "dark"] : veilPercent;
    syncSwitchState($("#smartLight"), smart);
    if ($("#manualScrim")) $("#manualScrim").hidden = smart && mode === "cdp";
    $("#agyReadVeil").disabled = smart;
    syncSwitchState($("#agyReadVeil"), auto ? hasChat : agyReadVeil);
    $("#smartHint").textContent = !smart
      ? "按壁纸明暗自动保护文字可读性，原生、CDP 与第三方原生壁纸共用。"
      : mode === "host"
        ? "已开启：反重力连接调试通道时，自动按第三方原生壁纸明暗柔化保护文字，关闭即还原原图。"
        : auto
          ? "壁纸明度 " + Math.round(100*reading.levels.mid) + "% · 拖动可见度自动联动保护文字"
          : reading.ready ? "无法读取封面，暂用手动参数。" : "正在分析壁纸…";
    range.disabled = !enabled || smart;
    range.parentElement.hidden = smart;
    range.value = String(veil);
    syncSliderVisual(range, v => v + "%");
    $("#veilValue").textContent = (enabled ? veil : 0) + "%";
    $("#veilHint").textContent = !hasChat ? "选择「主页 + 聊天」并调高壁纸可见度后可用。"
      : auto ? "自动遮罩 · 深色 " + values.dark + "%　浅色 " + values.light + "%"
      : smart ? $("#smartHint").textContent
      : !agyReadVeil ? "遮罩已关闭，保留上次强度。"
      : veilPercent < 45 ? "遮罩较淡，复杂壁纸建议调至 60% 以上。"
      : "颜色跟随主题，仅作用于聊天壁纸；壁纸可见度与智能调光请在下方统一调节。";
    const atelier = $("#atelier-preview");
    const cdpAlpha = !native && auto ? lighting.adaptCDP(wallPct/100, reading.levels, document.documentElement.dataset.mode === "light") : wallPct/100;
    atelier.style.setProperty("--at-op", String(cdpAlpha));
    atelier.style.setProperty("--at-scrim", !native && auto ? "0" : String(Number($("#scrim").value)/100));
    const colors = { violet:["#141021","#f8f6fe"], pink:["#1d121c","#fdf6fa"], ocean:["#0e1726","#f3f8fe"],
      onyx:["#121316","#f6f7f9"], nord:["#2e3440","#eceff4"], gruvbox:["#282828","#fbf1c7"],
      tokyo:["#1a1b26","#e1e2e7"], forest:["#232a2e","#fdf6e3"] };
    const palette = colors[data?.dreamSkin?.themePreset] || colors.violet;
    const base = palette[light ? 1 : 0];
    const tint = data?.dreamSkin?.chatTint;
    const color = /^#[a-f0-9]{6}$/i.test(tint || "")
      ? `color-mix(in srgb, ${base}, ${tint} ${light ? 8 : 32}%)` : base;
    const sample = $("#veilSample");
    const preview = selectedWallpaper()?.preview || "";
    const image = sample.querySelector("img");
    if (image.getAttribute("src") !== preview) {
      if (preview) image.src = preview;
      else image.removeAttribute("src");
    }
    image.hidden = !preview || agyNativeSlots === "none";
    image.style.opacity = String(Number($("#op").value) / 100);
    for (const node of [sample, $("#atelier-preview")]) {
      node.style.setProperty("--veil-opacity", String(enabled ? veil / 100 : 0));
      node.style.setProperty("--veil-color", color);
      node.dataset.veilMode = light ? "light" : "dark";
    }
    $("#atelier-preview").toggleAttribute("data-native", native);
    $("#scrim").disabled = mode !== "cdp";
  }

  function syncSkinModeControls(mode = resolveSkinMode()) {
    const cdp = mode === "cdp";
    const ds = data?.dreamSkin || {};
    const glass = $("#glassMode");
    if (glass) {
      glass.disabled = !cdp;
      syncSwitchState(glass, cdp && ds.outputMode === "glass");
    }
    $("#glassModeRow")?.classList.toggle("is-disabled", !cdp);
    if ($("#glassModeHint")) $("#glassModeHint").hidden = !cdp;
    if ($("#glassModeNote")) $("#glassModeNote").hidden = cdp;
    const slideshow = $("#slideshow");
    if (slideshow) slideshow.disabled = !cdp;
    $("#slideshowRow")?.classList.toggle("is-disabled", !cdp);
    const iv = $("#iv");
    if (iv) {
      iv.disabled = !cdp;
      iv.closest(".slider")?.classList.toggle("is-disabled", !cdp);
    }
    const ivTicks = $("#ivTicks");
    if (ivTicks) {
      ivTicks.classList.toggle("is-disabled", !cdp);
      ivTicks.querySelectorAll("button").forEach((btn) => { btn.disabled = !cdp; });
    }
    const chatOp = $("#chatOp");
    if (chatOp) {
      chatOp.disabled = !cdp;
      chatOp.closest(".slider")?.classList.toggle("is-disabled", !cdp);
    }
    const replyOp = $("#replyOp");
    if (replyOp) {
      const replyDisabled = !cdp || ds.outputMode !== "glass";
      replyOp.disabled = replyDisabled;
      $("#replyOpWrap")?.classList.toggle("is-disabled", replyDisabled);
    }
  }

  function updateAgyModeBadge() {
    const mode = resolveSkinMode();
    const hostPreset = resolveActiveHostPreset();
    const badge = $("#agyModeBadge");
    if (badge) {
      if (data.thirdPartyActive && !hostPreset.following) {
        badge.textContent = "当前：第三方主题 (CDP)";
      } else if (hostPreset.following && hostPreset.managed) {
        badge.textContent = `自动联动原生 /theme · ${hostPreset.managed.label || hostPreset.name}`;
      } else if (hostPreset.following) {
        badge.textContent = hostPreset.name ? `已自动跟随「${hostPreset.name}」` : "已自动跟随第三方主题";
      } else if (mode === "cdp") {
        badge.textContent = "当前：CDP 进阶皮肤";
      } else if (mode === "host") {
        badge.textContent = "当前：沿用宿主外观";
      } else if (agyNativeStatus?.managedThemes?.length) {
        badge.textContent = `原生 /theme（已同步 ${agyNativeStatus.managedThemes.length} 套）`;
      } else {
        badge.textContent = "零 CDP";
      }
    }
    const hint = $("#skinModeHint");
    if (hint) {
      if (hostPreset.managed?.id?.startsWith("cat-edit-")) {
        hint.textContent = "正在使用旧版副本。可在第三方主题中直接应用原预设。";
      } else if (hostPreset.following && hostPreset.managed) {
        hint.textContent = `正在同步「${hostPreset.managed.label || hostPreset.name}」。切回 Default 后恢复 CDP 皮肤。`;
      } else if (hostPreset.following) {
        hint.textContent = `正在沿用「${hostPreset.name || '原生主题'}」。切回 Default 后恢复先前的外观模式。`;
      } else if (mode === "cdp") {
        const followNative = (data?.dreamSkin?.followNativePreset ?? true) !== false;
        hint.textContent = followNative ? "切换原生预设时自动暂停，回到 Default 后恢复。" : "请将 Antigravity 的预设保持为 Default。";
      } else if (mode === "host") {
        hint.textContent = "保留桌宠和用量监控，外观交给 Antigravity。";
      } else {
        hint.textContent = "首次同步后，壁纸、配色和阅读遮罩随设置自动更新。";
      }
    }
    $$('[data-group="skinMode"] .skin-mode-card').forEach((card) => {
      const on = card.dataset.val === mode;
      card.classList.toggle("on", on);
      card.setAttribute("aria-pressed", String(on));
    });
    if ($("#agyNativeCard")) $("#agyNativeCard").dataset.inactive = String(mode !== "native");
    if ($("#wallGalleryCard")) $("#wallGalleryCard").dataset.inactive = String(mode === "host");
    if ($("#wallOpacityBlock")) $("#wallOpacityBlock").dataset.inactive = String(mode === "host");
    if ($("#cdpOptionsBlock")) $("#cdpOptionsBlock").dataset.inactive = String(mode !== "cdp");
    if ($("#palettePreviewCard")) $("#palettePreviewCard").dataset.inactive = String(mode === "host");
    if ($("#wallGalleryHint")) {
      $("#wallGalleryHint").textContent = mode === "host"
        ? "当前使用第三方 / 宿主外观，此处壁纸库仅作用于网页跟随或备用"
        : "选择壁纸，预览当前搭配";
    }
    if ($("#palettePreviewDesc")) {
      $("#palettePreviewDesc").textContent = mode === "host"
        ? "当前使用第三方 / 宿主外观，猫星配色暂未启用"
        : mode === "native"
          ? "选择配色与气泡色，将实时同步到猫星原生主题（气泡透明度仅 CDP 生效）"
          : "选择配色与气泡透明度，实时预览 CDP 进阶皮肤效果";
    }
    syncSkinModeControls(mode);
  }

  function renderAgyNativeThemes() {
    updateAgyModeBadge();
    const list = $("#agyThemeList");
    if (!list) return;
    const hostPreset = resolveActiveHostPreset();
    const managed = agyNativeStatus?.managedThemes || [];
    list.replaceChildren();
    const skin = data?.skinStatus || {};
    const slotName = (slot) => String(slot === "light" ? (skin.nativeLightPreset || "") : (skin.nativeDarkPreset || "")).trim().toLowerCase();
    for (const item of managed) {
      const chip = document.createElement("span");
      chip.className = "agy-native-chip";
      const itemLabel = String(item.label || item.id || "").trim().toLowerCase();
      const slotPreset = slotName(item.mode);
      const isLive = slotPreset
        ? slotPreset === itemLabel
        : Boolean(hostPreset.active && hostPreset.managed && hostPreset.mode === item.mode && (hostPreset.managed.label === item.label || hostPreset.managed.id === item.id));
      chip.classList.toggle("is-live", isLive);
      const label = document.createElement("strong");
      label.textContent = item.label || item.id;
      const meta = document.createElement("small");
      const modeTxt = item.mode === "light" ? "浅色" : "深色";
      const surf = Array.isArray(item.surfaces) && item.surfaces.length ? ` · ${item.surfaces.join("/")}` : " · 纯配色";
      meta.textContent = modeTxt + surf + (isLive ? " · 生效中" : "");
      const del = document.createElement("button");
      del.type = "button";
      del.title = `删除 ${item.label || item.id}`;
      del.setAttribute("aria-label", `删除预设 ${item.label || item.id}`);
      del.textContent = "×";
      del.onclick = async () => {
        try {
          const res = await api.host("agy-theme-delete", { id: item.id });
          if (res?.status) agyNativeStatus = res.status;
          renderAgyNativeThemes();
          agyMsg(`已移除主题预设「${item.label || item.id}」`);
        } catch (err) { agyMsg(String(err?.message || err)); }
      };
      chip.append(label, meta, del);
      list.append(chip);
    }
    const issues = agyNativeStatus?.scanIssues || [];
    const warning = $("#themeIssues");
    warning.hidden = !issues.length;
    warning.textContent = issues.slice(0,5).map(i => i.plugin + "/" + i.file + " " + i.reason).join("、");
    renderNativeSlotSelectors();
    renderLocalThemes();
  }

  function buildSlotOptions(slot) {
    const opts = [{
      value: "default",
      label: slot === "light" ? "默认浅色 (Default Light)" : "默认深色 (Default Dark)",
      presetName: "",
      payload: { target: "default", mode: slot }
    }];
    const managed = (agyNativeStatus?.managedThemes || []).filter((t) => t.mode === slot);
    for (const item of managed) {
      const name = (item.label || item.id || "").trim();
      if (!name) continue;
      opts.push({
        value: `managed::${item.id}`,
        label: `猫星 · ${name}`,
        presetName: name,
        payload: { target: "managed", id: item.id, label: name, mode: slot }
      });
    }
    const others = agyNativeStatus?.otherThemePlugins || [];
    for (const plug of others) {
      for (const theme of plug.themes || []) {
        if (theme.mode !== slot || !theme.file || !theme.revision) continue;
        const name = (theme.label || theme.id || "").trim();
        if (!name) continue;
        opts.push({
          value: `ext::${plug.dir}::${theme.file}`,
          label: `${plug.name || plug.dir} · ${name}`,
          presetName: name,
          payload: { plugin: plug.dir, file: theme.file, revision: theme.revision }
        });
      }
    }
    return opts;
  }

  const slotOptionMap = { light: new Map(), dark: new Map() };

  function renderNativeSlotSelectors() {
    const skin = data?.skinStatus || {};
    const connected = skin.connected === true;
    const badge = $("#agyHostModeBadge");
    const hint = $("#agySlotHint");
    const hostTm = skin.nativeThemeMode;
    const wantTm = desiredHostThemeMode();
    if (badge) {
      const hostTxt = !connected
        ? "未连接调试端口"
        : hostTm === "system"
          ? "反重力：跟随系统"
          : hostTm === "light"
            ? "反重力：手动浅色"
            : hostTm === "dark"
              ? "反重力：手动深色"
              : "反重力：已连接";
      const mismatch = connected && hostTm && hostTm !== wantTm;
      badge.textContent = hostTxt;
      badge.dataset.override = String(Boolean(mismatch));
      if (hint) {
        hint.textContent = mismatch
          ? "反重力当前处于手动明暗，在猫星切换预设或右上角明暗按钮将按猫星设置覆盖。"
          : "分别指定系统浅色与深色时使用的反重力预设，切换时不打断自动明暗";
      }
    }
    for (const [slot, selId, currentName] of [
      ["light", "#agySlotLight", String(skin.nativeLightPreset || "").trim()],
      ["dark", "#agySlotDark", String(skin.nativeDarkPreset || "").trim()]
    ]) {
      const sel = $(selId);
      if (!sel) continue;
      const opts = buildSlotOptions(slot);
      slotOptionMap[slot].clear();
      sel.replaceChildren();
      let matchedValue = "default";
      const normCurrent = currentName.toLowerCase();
      for (const opt of opts) {
        slotOptionMap[slot].set(opt.value, opt);
        const el = document.createElement("option");
        el.value = opt.value;
        el.textContent = opt.label;
        sel.append(el);
        if (normCurrent && opt.presetName.toLowerCase() === normCurrent) {
          matchedValue = opt.value;
        }
      }
      if (normCurrent && matchedValue === "default") {
        const customVal = `host::${currentName}`;
        const el = document.createElement("option");
        el.value = customVal;
        el.textContent = `当前 · ${currentName}`;
        sel.append(el);
        matchedValue = customVal;
      }
      sel.value = matchedValue;
      sel.disabled = !connected;
    }
  }

  async function refreshPackRevertStatus() {
    const btn = $("#packRevertBtn");
    if (!btn) return;
    try {
      const res = await api.host("pack-revert-status");
      const has = Boolean(res?.ok && res.hasReceipt);
      btn.hidden = !has;
      if (has) {
        const diff = Array.isArray(res.conflicts) && res.conflicts.length
          ? `（有 ${res.conflicts.length} 项已在别处修改，撤回时将保留你的新修改）` : "";
        btn.title = `撤回上次导入「${res.packName || "内容包"}」${diff}`;
      }
    } catch { btn.hidden = true; }
  }

  async function refreshAgyNativeThemes() {
    agyNativeLoaded = true;
    try {
      const res = await api.host("agy-theme-status");
      if (res && typeof res === "object") {
        agyNativeStatus = res;
        renderAgyNativeThemes();
      }
    } catch {}
    await refreshPackRevertStatus();
  }

  function choosePackSlots(info) {
    const dialog = $("#packDlg");
    const slots = $("#packSlots");
    const apply = $("#packApply");
    const credit = author => [author?.name || "作者未注明", author?.license || "许可未注明"].join(" · ");
    $("#packName").textContent = info.name;
    $("#packCredit").textContent = credit(info.author);
    slots.replaceChildren();
    const boxes = {};
    const sync = () => { apply.disabled = !Object.values(boxes).some(box => box.checked); };
    for (const [key, title, detail] of [
      ["wallpaper", "静态壁纸", info.wallpaperId],
      ["character", "角色", info.characterId + " · " + info.frameCount + " 帧"],
      ["palette", "配色与透明度", info.preset || "自定义"]
    ]) {
      const row = document.createElement("label");
      const box = document.createElement("input");
      const description = document.createElement("span");
      const hint = document.createElement("small");
      const copy = info[key + "Conflict"] === true;
      box.type = "checkbox";
      box.name = key;
      box.disabled = !info[key];
      box.checked = !box.disabled && !copy;
      box.onchange = sync;
      boxes[key] = box;
      description.textContent = title + (copy ? " · 同名，另存副本" : "");
      const author = info[key + "Author"];
      hint.textContent = box.disabled ? "未包含可用内容" : detail + (author ? " · " + credit(author) : "");
      description.append(hint);
      row.append(box, description);
      slots.append(row);
    }
    sync();
    return new Promise(resolve => {
      dialog.returnValue = "";
      dialog.addEventListener("close", () => {
        if (dialog.returnValue !== "apply" || apply.disabled) return resolve(null);
        const selected = Object.fromEntries(Object.entries(boxes).map(([k, box]) => [k, box.checked]));
        resolve({
          slots: selected,
          copyWallpaper: selected.wallpaper && !!info.wallpaperConflict,
          copyCharacter: selected.character && !!info.characterConflict
        });
      }, { once: true });
      dialog.showModal();
    });
  }

  // Serialize native writes so a slow video transcode cannot race a newer slider change.
  let nativeWrites = Promise.resolve();
  function syncAgyNativeTheme(options) {
    nativeWrites = nativeWrites.catch(() => {}).then(() => {
      if (options.silent && resolveSkinMode() !== "native") return;
      return writeNativeTheme(options);
    });
    return nativeWrites;
  }

  function nativeThemeId(label, silent) {
    const managed = agyNativeStatus?.managedThemes || [];
    const key = label.toLowerCase();
    const ascii = key.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const same = managed.filter(t => t.label?.toLowerCase() === key);
    // Reserved names such as Nord are prefixed by the native writer.
    const saved = same[0] || managed.find(t => t.label?.toLowerCase() === "catstella " + key &&
      [ascii, ascii + "-dark", ascii + "-light"].includes(t.id));
    let id = saved?.id;
    if (saved) {
      const suffix = "-" + saved.mode;
      const other = saved.mode === "dark" ? "light" : "dark";
      if (id?.endsWith(suffix) && managed.some(t => t.label === saved.label &&
          t.id === id.slice(0, -suffix.length) + "-" + other)) id = id.slice(0, -suffix.length);
    } else {
      if (silent) return null; // An edited name needs an explicit first sync.
      id = ascii;
      if (!/^[a-z]/.test(id) || /[^\x00-\x7f]/.test(key)) {
        let hash = 2166136261;
        for (const ch of key) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
        id = "catstella-" + (hash >>> 0).toString(36);
      }
    }
    // A mode change also retires the other filenames. Protect every sibling.
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(id || "") ||
        managed.some(t => [id, id + "-dark", id + "-light"].includes(t.id) && t.label !== saved?.label)) {
      agyMsg("预设编号与已有主题冲突，请换一个名称再同步。");
      return null;
    }
    return id;
  }

  async function writeNativeTheme({ silent = false } = {}) {
    const ds = data.dreamSkin || {};
    const hostPreset = resolveActiveHostPreset();
    const wallId = selectedWallpaper()?.id || ds.wallpaperId || "";
    if (silent && ((hostPreset.active && !hostPreset.managed) || hostPreset.managed?.id?.startsWith("cat-edit-"))) return;
    const activeManagedLabel = silent && hostPreset.following && hostPreset.managed?.label ? hostPreset.managed.label : "";
    const label = activeManagedLabel || ($("#agyThemeLabel")?.value || "").trim() || "Catstella Starlight";
    const slug = nativeThemeId(label, silent);
    if (!slug) return;
    const { homeOpacity, chatOpacity } = computeNativeThemeOpacities(ds);
    const reading = isSmartLightOn(ds) ? wallSample() : null;
    const levels = reading && await reading.task;
    if (reading && (reading !== sampled || selectedWallpaper()?.id !== wallId || !isSmartLightOn())) return;
    if (silent && (resolveSkinMode() !== "native" || resolveActiveHostPreset().name !== hostPreset.name)) return;
    const strengths = levels && smartVeils(levels, chatOpacity*100);
    const readVeilOpacity = agyReadVeil ? veilPercent / 100 : 0;
    const payload = {
      id: slug,
      label,
      mode: agyNativeMode,
      preset: ds.themePreset || "violet",
      chatTint: ds.chatTint || "",
      homeWallpaper: agyNativeSlots === "none" ? "" : wallId,
      chatWallpaper: ["home-chat", "all"].includes(agyNativeSlots) ? wallId : "",
      chatColumnWallpaper: "",
      homeOpacity,
      chatOpacity,
      readVeilEnabled: !!levels || agyReadVeil,
      ...(strengths ? {darkVeil:strengths.dark/100, lightVeil:strengths.light/100} : {}),
      readVeilOpacity,
      preferAnimatedWebp: $("#agyAnimWebp")?.checked !== false,
      disableCdpSkin: silent ? false : ($("#agyDisableCdp")?.checked !== false),
    };
    if (!silent) agyMsg("正在生成 Antigravity 主题文件…");
    try {
      const res = await api.host("agy-theme-sync", payload);
      if (res?.status) agyNativeStatus = res.status;
      if (payload.disableCdpSkin && data?.dreamSkin?.enabled) {
        data = await api.get();
      }
      if (!silent) {
        userSkinModePref = "native";
        try { localStorage.setItem("catstella_skin_mode", "native"); } catch {}
        if (data?.skinStatus?.connected) {
          await new Promise((r) => setTimeout(r, 180));
          const applied = await api.host("agy-theme-apply", {
            target: "managed",
            label,
            desiredThemeMode: desiredHostThemeMode()
          }).catch(err => ({ok:false, message:err?.message}));
          data = await api.get() || data;
          if (!applied?.ok) {
            renderAgyNativeThemes();
            syncVeilControls();
            say("原生预设已写入目录，但反重力未确认应用。");
            agyMsg(applied?.message || "原生预设已写入目录，但反重力未确认应用。");
            return;
          }
        }
      }
      renderAgyNativeThemes();
      syncVeilControls();
      const extra = Array.isArray(res?.notes) && res.notes.length ? `（${res.notes.join("；")}）` : "";
      const pctTxt = chatOpacity <= 0 ? "隐藏壁纸" : `聊天壁纸可见度 ${Math.round(chatOpacity * 100)}%`;
      if (silent) {
        agyMsg(`已实时同步「${label}」（${pctTxt}）到 Antigravity 主题目录${extra}`);
      } else {
        agyMsg(`已同步「${label}」（${pctTxt}）到 Antigravity 主题目录！前往 Settings > Appearance > Preset 选用即可${extra}`);
        say(`已同步原生 /theme「${label}」`);
      }
    } catch (err) {
      agyMsg(String(err?.message || err));
    }
  }

  function scheduleNativeThemeAutoSync() {
    clearTimeout(agyAutoSyncTimer);
    if (resolveSkinMode() !== "native" || !agyNativeStatus?.managedThemes?.length) return;
    agyAutoSyncTimer = setTimeout(() => {
      if (resolveSkinMode() === "native" && agyNativeStatus?.managedThemes?.length) void syncAgyNativeTheme({ silent: true });
    }, 260);
  }

  async function applyHostAppearanceMode(triggerBtn = null) {
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      userSkinModePref = "host";
      try { localStorage.setItem("catstella_skin_mode", "host"); } catch {}
      syncSkinModeControls("host");
      // Turn off the built-in layer first so removing a local theme cannot reveal it.
      if (data.dreamSkin?.enabled) data = await api.save({ dreamSkin: { enabled: false } });
      if (data.thirdPartyActive || data.settings?.thirdPartyTheme?.id) await api.host("themes-disable");
      data = await api.get();
      renderHudAndHeader();
      renderSkinPage();
      agyMsg("已停止猫星的宿主皮肤与本地主题。原生预设和其他插件保持原样。");
    } catch (err) { agyMsg(String(err?.message || err)); }
    finally { if (triggerBtn) triggerBtn.disabled = false; }
  }

  function bindAgyNativeThemes() {
    setGroupActive("agySlots", agyNativeSlots);
    syncSwitchState($("#agyReadVeil"), agyReadVeil);
    $("#smartLight")?.addEventListener("change", async (e) => {
      const on = e.target.checked === true;
      if (await save(
        { dreamSkin: { smartLight: on, liveThemeLight: on } },
        on ? "已开启智能壁纸调光（原生 / CDP / 第三方通用）" : "已关闭智能壁纸调光"
      )) {
        scheduleNativeThemeAutoSync();
      }
      syncVeilControls();
    });
    $("#veilOpacity").addEventListener("input", e => {
      veilPercent = Number(e.target.value);
      syncVeilControls();
    });
    $("#veilOpacity").addEventListener("change", e => {
      veilPercent = Number(e.target.value);
      try { localStorage.setItem("catstella_native_veil_pct", String(veilPercent)); } catch {}
      syncVeilControls();
      scheduleNativeThemeAutoSync();
    });
    $("#agyReadVeil")?.addEventListener("change", (e) => {
      agyReadVeil = e.target.checked === true;
      try { localStorage.setItem("catstella_agy_read_veil", agyReadVeil ? "1" : "0"); } catch {}
      syncVeilControls();
      scheduleNativeThemeAutoSync();
    });
    try {
      const savedLabel = localStorage.getItem("catstella_agy_native_label");
      if (savedLabel && $("#agyThemeLabel")) $("#agyThemeLabel").value = savedLabel;
    } catch {}
    $("#agyThemeLabel")?.addEventListener("change", () => {
      try { localStorage.setItem("catstella_agy_native_label", ($("#agyThemeLabel").value || "").trim()); } catch {}
    });
    $$('[data-group="skinMode"] .skin-mode-card').forEach((card) => {
      card.addEventListener("click", async () => {
        const nextMode = card.dataset.val || "native";
        const hostPreset = resolveActiveHostPreset();
        const connected = data?.skinStatus?.connected === true;
        if (nextMode === "host") {
          await applyHostAppearanceMode(card);
          return;
        }
        card.disabled = true;
        try {
          // Request the host change before retiring the previous local selection.
          let appliedManaged = null;
          if (nextMode === "cdp" && hostPreset.active && connected) {
            const rev = await api.host("agy-theme-apply", { target: "default", desiredThemeMode: desiredHostThemeMode() });
            if (!rev?.ok) throw Error(rev?.message || "未确认切回 Default");
          } else if (nextMode === "native" && connected) {
            if (!agyNativeStatus) await refreshAgyNativeThemes();
            if (agyNativeStatus?.managedThemes?.length) {
              const label = ($("#agyThemeLabel")?.value || "").trim();
              const res = await api.host("agy-theme-apply", { target: "managed", label, desiredThemeMode: desiredHostThemeMode() });
              if (!res?.ok) throw Error(res?.message || "反重力未确认原生预设");
              appliedManaged = res.label || label || "猫星原生预设";
            }
          }
          if (data.thirdPartyActive || data.settings?.thirdPartyTheme?.id) await api.host("themes-disable");
          userSkinModePref = nextMode;
          try { localStorage.setItem("catstella_skin_mode", nextMode); } catch {}
          if (nextMode === "cdp") {
            await save({ dreamSkin: { enabled: true } }, "已切换为 CDP 进阶皮肤模式");
          } else {
            if (data.dreamSkin?.enabled) await save({ dreamSkin: { enabled: false } });
            if (!agyNativeStatus) await refreshAgyNativeThemes().catch(() => {});
            data = await api.get() || data;
            renderHudAndHeader();
            renderSkinPage();
            if (appliedManaged) {
              say(`已切换并应用原生主题「${appliedManaged}」`);
              agyMsg(`反重力已选中「${appliedManaged}」，调节壁纸、配色与遮罩将实时热更新。`);
            } else {
              say("已切换为原生 /theme 同步模式（零 CDP）");
              agyMsg(agyNativeStatus?.managedThemes?.length
                  ? "已切回原生 /theme 模式，调节壁纸、配色与遮罩将自动热更新（未自动联动时请在 AGY Preset 选用）。"
                  : "已切换为原生 /theme 模式，点击「同步当前搭配」即可生成深浅双模主题。");
            }
          }
        } catch (err) {
          const message = "切换未完成，" + String(err?.message || err);
          say(message);
          agyMsg(message);
        } finally {
          card.disabled = false;
        }
      });
    });
    $$('[data-group="agySlots"] .pill').forEach((btn) => {
      btn.addEventListener("click", () => {
        agyNativeSlots = btn.dataset.val || "home-chat";
        try { localStorage.setItem("catstella_agy_native_slots", agyNativeSlots); } catch {}
        setGroupActive("agySlots", agyNativeSlots);
        syncVeilControls();
        scheduleNativeThemeAutoSync();
      });
    });
    $("#agyThemeOpen")?.addEventListener("click", async () => {
      try {
        const res = await api.host("agy-theme-open-dir");
        agyMsg(res?.path ? `已打开主题目录：${res.path}` : "已打开主题目录");
      } catch (err) { agyMsg(String(err?.message || err)); }
    });
    $("#agyThemeExport")?.addEventListener("click", async () => {
      try {
        const res = await api.host("agy-theme-export-zip");
        agyMsg(res?.path ? `已导出可分享主题包：${res.path}` : "已导出主题包");
      } catch (err) { agyMsg(String(err?.message || err)); }
    });
    $("#packExportBtn")?.addEventListener("click", async () => {
      try {
        const res = await api.host("pack-export");
        agyMsg(res?.path ? `已导出统一内容包：${res.path}` : "已导出统一内容包");
        say("已导出 catstella-pack.json v1 统一内容包");
      } catch (err) { agyMsg(String(err?.message || err)); }
    });
    $("#packImportBtn")?.addEventListener("click", () => $("#packImportInput")?.click());
    $("#packImportInput")?.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      if (file.size > 24 * 1024 * 1024) { agyMsg("内容包超过 24 MiB 限制"); return; }
      const trigger = $("#packImportBtn");
      trigger.disabled = true;
      try {
        const zipBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const out = String(reader.result || "");
            resolve(out.slice(out.indexOf(",") + 1));
          };
          reader.onerror = () => reject(Error("无法读取内容包文件"));
          reader.readAsDataURL(file);
        });
        const info = await api.host("pack-preview", { zipBase64 });
        if (!info?.name) throw Error("无法预览内容包，请检查桌面端版本");
        const selection = await choosePackSlots(info);
        if (!selection) return;
        const res = await api.host("pack-import", { zipBase64, apply: true, ...selection });
        if (!res?.ok) throw Error("应用内容包失败");
        data = await api.get();
        render();
        await refreshPackRevertStatus();
        const notes = Array.isArray(res?.notes) && res.notes.length ? `（${res.notes.join("；")}）` : "";
        agyMsg(`已导入统一内容包「${res?.name || file.name}」${notes}`);
        say(`已应用内容包「${res?.name || file.name}」`);
      } catch (err) { agyMsg(String(err?.message || err)); }
      finally { trigger.disabled = false; trigger.focus(); }
    });
    $("#packRevertBtn")?.addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      btn.disabled = true;
      try {
        const res = await api.host("pack-revert");
        if (!res?.ok) throw Error("撤回失败");
        data = await api.get();
        render();
        await refreshPackRevertStatus();
        const parts = [];
        if (Array.isArray(res.reverted) && res.reverted.length) parts.push(`已撤回：${res.reverted.join("、")}`);
        if (Array.isArray(res.conflicts) && res.conflicts.length) parts.push(`未覆盖外部修改：${res.conflicts.join("；")}`);
        const msg = parts.length ? `「${res.packName || "上次导入"}」${parts.join("；")}` : "上次导入的槽位均已在别处修改，未做覆盖。";
        agyMsg(msg);
        say(msg);
      } catch (err) { agyMsg(String(err?.message || err)); }
      finally { btn.disabled = false; }
    });
    $("#agyThemeSync")?.addEventListener("click", () => {
      clearTimeout(agyAutoSyncTimer);
      void syncAgyNativeTheme({ silent: false });
    });
  }

  function bindLocalThemes() {
    $("#themesOpen").onclick = async () => {
      try {
        if (!(await api.host("themes-open"))?.ok) themeStatus("无法打开本地主题目录");
      } catch (err) { themeStatus(String(err?.message || err)); }
    };
    $("#themesRefresh").onclick = () => void refreshLocalThemes();
    $("#themesImport").onclick = () => $("#themesFolderInput").click();
    $("#themesFiles").onclick = () => $("#themesFilesInput").click();
    for (const id of ["themesFolderInput", "themesFilesInput"]) {
      $("#" + id).onchange = (event) => {
        if (event.target.files.length) void importLocalTheme([...event.target.files]);
        event.target.value = "";
      };
    }
    $("#themesDisable").onclick = async () => {
      try {
        await api.host("themes-disable");
        themeStatus("已停用本地主题");
      } catch (err) { themeStatus(String(err?.message || err)); }
    };
    $("#themeRiskDlg").onclose = (event) => {
      if (event.target.returnValue === "confirm" && pendingTheme) void activateLocalTheme(pendingTheme, true);
      pendingTheme = null;
    };
  }

  let pieEdited = null;
  let pieListSignature = "";
  let pieSearchQuery = "";
  const pieMessage = (text) => { $("#pieStatus").textContent = text; };

  function resetPieEditor() {
    pieEdited = null;
    $("#piePresetForm").reset();
    $("#piePresetSave").textContent = "添加预设";
    $("#piePresetCancel").hidden = true;
  }

  function renderPieSettings() {
    const s = data.settings || {};
    syncSwitchState($("#pieEnabled"), s.pieMenuEnabled === true);
    syncSwitchState($("#pieAutoSend"), s.pieAutoSend === true);
    $("#pieShortcut").value = s.pieMenuShortcut || "KeyQ";
    $("#pieStrategy").value = s.pieModelStrategy || "restore";
    const slash = $("#pieSlash");
    if (document.activeElement !== slash && !slash.dataset.dirty) slash.value = (s.pieSlashCommands || []).join("\n");
    const all = s.piePromptPresets || [];
    $("#piePresetCount").textContent = all.length + "/24";
    const query = pieSearchQuery.trim().toLowerCase();
    const signature = JSON.stringify({ all, query });
    if (signature === pieListSignature) return;
    pieListSignature = signature;
    const addAction = (label, fn, extraClass = "", disabled = false, ariaLabel = "") => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = extraClass ? `pill ${extraClass}` : "pill";
      button.textContent = label;
      button.disabled = disabled;
      if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
      button.onclick = fn;
      return button;
    };
    const visible = all
      .map((preset, index) => ({ preset, index }))
      .filter(({ preset }) => {
        if (!query) return true;
        return String(preset.title || "").toLowerCase().includes(query)
          || String(preset.body || "").toLowerCase().includes(query);
      });
    $("#piePresetList").replaceChildren(...visible.map(({ preset, index }) => {
      const row = document.createElement("article");
      const title = document.createElement("b");
      title.textContent = preset.title;
      const move = async (delta) => {
        const target = index + delta;
        if (target < 0 || target >= all.length) return;
        const next = all.slice();
        const [item] = next.splice(index, 1);
        next.splice(target, 0, item);
        if (await save({ piePromptPresets: next })) {
          pieMessage(delta < 0 ? "已上移预设" : "已下移预设");
        }
      };
      row.append(
        title,
        addAction("↑", () => void move(-1), "pie-order-btn", index === 0, `上移 ${preset.title}`),
        addAction("↓", () => void move(1), "pie-order-btn", index === all.length - 1, `下移 ${preset.title}`),
        addAction("编辑", () => {
          pieEdited = preset;
          $("#piePresetTitle").value = preset.title;
          $("#piePresetBody").value = preset.body;
          $("#piePresetSave").textContent = "保存修改";
          $("#piePresetCancel").hidden = false;
          $("#piePresetTitle").focus();
        }),
        addAction("删除", async () => {
          if (await save({ piePromptPresets: all.filter((_, i) => i !== index) })) {
            if (pieEdited?.title === preset.title && pieEdited?.body === preset.body) resetPieEditor();
            pieMessage("已删除预设");
          }
        })
      );
      return row;
    }));
  }

  function mergePiePresets(incoming) {
    const existing = (data.settings?.piePromptPresets || []).slice();
    const seen = new Set(existing.map((p) => String(p.title || "").trim()));
    let added = 0;
    let skipped = 0;
    let capped = 0;
    for (const raw of incoming) {
      if (!raw || typeof raw !== "object") { skipped++; continue; }
      const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 48) : "";
      const body = typeof raw.body === "string" ? raw.body.trim().slice(0, 6000) : "";
      if (!title || !body) { skipped++; continue; }
      if (seen.has(title)) { skipped++; continue; }
      if (existing.length >= 24) { capped++; continue; }
      existing.push({ title, body });
      seen.add(title);
      added++;
    }
    return { next: existing, added, skipped, capped };
  }

  function bindPieSettings() {
    $("#pieEnabled").onchange = event => { void save({pieMenuEnabled:event.target.checked}); };
    $("#pieShortcut").onchange = event => { void save({pieMenuShortcut:event.target.value}); };
    $("#pieStrategy").onchange = event => { void save({pieModelStrategy:event.target.value}); };
    $("#pieAutoSend").onchange = event => { void save({pieAutoSend:event.target.checked}); };
    $("#pieSlash").oninput = event => { event.target.dataset.dirty = "true"; };
    $("#pieSlashSave").onclick = async () => {
      const input = $("#pieSlash");
      const lines = input.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (lines.length > 16 || lines.some(line => line.length > 160 || !/^\/[a-z][a-z0-9-]*(?: |$)/.test(line))) {
        pieMessage("最多 16 条，每条以 /指令 开头，限 160 字符");
        return;
      }
      const result = await save({pieSlashCommands:lines});
      if (result) {
        delete input.dataset.dirty;
        input.value = (result.settings.pieSlashCommands || []).join("\n");
        pieMessage("已保存自定义指令");
      }
    };
    $("#piePresetCancel").onclick = resetPieEditor;
    $("#piePresetSearch")?.addEventListener("input", (event) => {
      pieSearchQuery = event.target.value || "";
      renderPieSettings();
    });
    $("#piePresetSeed12")?.addEventListener("click", async () => {
      const presets = window.CatstellaI18n?.getLocale() === "en-US" ? window.CATSTELLA_PIE_PRESETS_EN : window.CATSTELLA_PIE_PRESETS_12;
      const catalog = Array.isArray(presets) ? presets : [];
      if (!catalog.length) { pieMessage("未找到内置精选模板"); return; }
      const { next, added, capped } = mergePiePresets(catalog);
      if (!added) {
        pieMessage(capped ? "已达到 24 条预设上限，无法继续导入" : "12 条精选预设已全部存在");
        return;
      }
      if (await save({ piePromptPresets: next })) {
        pieMessage(`已导入 ${added} 条精选预设${capped ? `（另有 ${capped} 条因达上限未加入）` : ""}`);
      }
    });
    $("#piePresetExport")?.addEventListener("click", () => {
      const all = (data.settings?.piePromptPresets || []).map((p) => ({ title: p.title, body: p.body }));
      const blob = new Blob([JSON.stringify({ schema: 1, presets: all }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "catstella-pie-presets.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      pieMessage(`已导出 ${all.length} 条预设 JSON`);
    });
    $("#piePresetImport")?.addEventListener("click", () => $("#piePresetImportFile")?.click());
    $("#piePresetImportFile")?.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.presets) ? parsed.presets : null);
        if (!list) { pieMessage("JSON 格式无效：需要数组或 { presets: [...] }"); return; }
        const { next, added, capped } = mergePiePresets(list);
        if (!added) {
          pieMessage(capped ? "已达到 24 条预设上限，未导入新预设" : "没有可导入的新预设（可能已重复或为空）");
          return;
        }
        if (await save({ piePromptPresets: next })) {
          pieMessage(`已从 JSON 导入 ${added} 条预设${capped ? `（${capped} 条超上限跳过）` : ""}`);
        }
      } catch {
        pieMessage("无法解析 JSON 文件");
      }
    });
    $("#piePresetForm").onsubmit = async event => {
      event.preventDefault();
      const title = $("#piePresetTitle").value.trim();
      const body = $("#piePresetBody").value;
      if (!title || !body.trim()) { pieMessage("请输入名称与提示词"); return; }
      const all = (data.settings.piePromptPresets || []).slice();
      if (pieEdited) {
        const index = all.findIndex(item => item.title === pieEdited.title && item.body === pieEdited.body);
        if (index < 0) { pieMessage("原预设已变更，请重新选择"); return; }
        all[index] = {title,body};
      } else {
        if (all.length >= 24) { pieMessage("已达到 24 条预设上限"); return; }
        all.push({title,body});
      }
      if (await save({piePromptPresets:all})) {
        resetPieEditor();
        pieMessage("已保存提示词预设");
      }
    };
  }

  function bindAll() {
    bindPieSettings();
    bindLocalThemes();
    bindAgyNativeThemes();
    initSwitchFallback();
    attachDialogLightDismiss($("#storeDlg"));
    attachDialogLightDismiss($("#immersiveDlg"));

    $$("#side-nav .tab").forEach((t) => {
      t.onclick = () => showPage(t.dataset.p);
    });

    $("#mode").onclick = async () => {
      const cycle = { auto: "light", light: "dark", dark: "auto" };
      hudModePref = cycle[hudModePref] || "auto";
      const targetHost = desiredHostThemeMode();
      renderModeButton();
      lastSyncedHostMode = resolveEffectiveHudMode(hudModePref);
      modeSyncLockUntil = Date.now() + 4500;
      try { localStorage.setItem(MODE_KEY, hudModePref); } catch {}
      if (activePage === "skin") {
        syncVeilControls();
        renderNativeSlotSelectors();
        renderThemeGallery(resolveActiveHostPreset());
      }
      if (data?.skinStatus?.connected) {
        const res = await api.host("agy-theme-apply", { target: "mode", mode: targetHost }).catch(() => null);
        if (res?.ok) {
          data = await api.get() || data;
          render();
          say(hudModePref === "auto"
            ? "已切回自动明暗模式（猫星与反重力跟随系统）"
            : hudModePref === "dark"
              ? "已同步切换猫星与反重力为深色模式"
              : "已同步切换猫星与反重力为浅色模式");
          return;
        }
      }
      say(hudModePref === "auto"
        ? "已切回自动明暗模式（跟随系统）"
        : hudModePref === "dark" ? "已切换深色模式" : "已切换浅色模式");
    };
    for (const [slot, selId] of [["light", "#agySlotLight"], ["dark", "#agySlotDark"]]) {
      $(selId)?.addEventListener("change", async (e) => {
        const sel = e.target;
        const picked = slotOptionMap[slot].get(sel.value);
        if (!picked) return;
        sel.disabled = true;
        try {
          const res = await api.host("agy-theme-apply", {
            ...picked.payload,
            keepMode: true,
            desiredThemeMode: desiredHostThemeMode()
          });
          if (!res?.ok) throw Error(res?.message || "反重力未确认槽位预设");
          data = await api.get() || data;
          render();
          const slotName = slot === "light" ? "浅色槽位" : "深色槽位";
          const modeNote = hudModePref === "auto" ? "（保持自动明暗）" : "";
          agyMsg(`已将${slotName}设为「${res.label || picked.label}」${modeNote}`);
          say(`已更新${slotName}预设`);
        } catch (err) {
          agyMsg(String(err?.message || err));
          renderNativeSlotSelectors();
        } finally {
          sel.disabled = data?.skinStatus?.connected !== true;
        }
      });
    }
    $("#win-min").onclick = () => void api.command("settings-minimize");
    $("#win-close").onclick = () => void api.command("settings-close");

    $("#undo").onclick = () => {
      void save({ ...baseline.settings, dreamSkin: baseline.dreamSkin }, "已撤回本次打开设置后的改动");
    };

    $("#cat").onclick = () => {
      const pack = (data.characterPacks || []).find((p) => p.id === data.settings.characterPack);
      const img = $("#hud-pet-img");
      if (img && pack?.id === "gemini-star-v1") {
        const file = pack.preview?.endsWith(".webp") ? "proud-v3.webp" : "proud-v3.png";
        img.src = "../../assets/character-packs/gemini-star-v1/frames/" + file;
      } else if (img && pack?.frames?.proud) {
        img.src = pack.frames.proud;
      }
      if ($("#bubbleText")) $("#bubbleText").textContent = `哼哼～${resolveHonorific()}终于识货了嘛，这波稳了喵！`;
      clearTimeout(faceTimer);
      faceTimer = setTimeout(() => {
        const activePack = (data.characterPacks || []).find((p) => p.id === data.settings.characterPack);
        if ($("#hud-pet-img") && activePack?.preview) $("#hud-pet-img").src = activePack.preview;
      }, 2200);
      void api.command("preview-reaction:proud");
      void previewAudio();
    };

    // Sliders (live HUD preview on input, persist on change)
    $("#scale")?.addEventListener("input", () => {
      const v = Number($("#scale").value);
      syncSliderVisual($("#scale"), (x) => `${Math.round(x)} px`);
      if ($("#scaleB")) $("#scaleB").textContent = String(Math.round(v));
      if ($("#cat")) $("#cat").style.width = `${44 + ((v - 140) / 220) * 30}%`;
    });
    $("#scale")?.addEventListener("change", () => {
      void save({ scale: Number($("#scale").value) }, `角色大小已设为 ${$("#scale").value} px`);
    });

    $("#vol")?.addEventListener("input", () => {
      const v = Number($("#vol").value);
      syncSliderVisual($("#vol"), (x) => `${Math.round(x)}%`);
    });
    $("#vol")?.addEventListener("change", () => {
      void save({ volume: Number($("#vol").value) / 100 }, `音量已设为 ${$("#vol").value}%`);
    });

    $("#op")?.addEventListener("input", () => {
      const v = Number($("#op").value);
      syncSliderVisual($("#op"), (x) => `${Math.round(x)}%`);
      if ($("#opB")) $("#opB").textContent = String(Math.round(v));
      syncVeilControls();
      if (resolveSkinMode() !== "host") {
        const sc = Number($("#scrim")?.value ?? data?.dreamSkin?.scrim ?? 6);
        $("#hudWallBg")?.style.setProperty("opacity", v <= 0 ? "0" : String(Math.max(0.10, Math.min(0.76, (v / 100) * (1 - (sc / 100) * 0.65) + 0.08))));
      }
    });
    $("#op")?.addEventListener("change", () => {
      void save({ dreamSkin: { opacity: Number($("#op").value) } }, `壁纸可见度 ${$("#op").value}%`)
        .then(() => scheduleNativeThemeAutoSync());
    });

    $("#scrim")?.addEventListener("input", () => {
      const v = Number($("#scrim").value);
      syncSliderVisual($("#scrim"), (x) => `${Math.round(x)}%`);
      if ($("#scrimB")) $("#scrimB").textContent = String(Math.round(v));
      $("#atelier-preview")?.style.setProperty("--at-scrim", String(v / 100));
      if (resolveSkinMode() !== "host") {
        const op = Number($("#op")?.value ?? data?.dreamSkin?.opacity ?? 72);
        $("#hudWallBg")?.style.setProperty("opacity", op <= 0 ? "0" : String(Math.max(0.10, Math.min(0.76, (op / 100) * (1 - (v / 100) * 0.65) + 0.08))));
      }
    });
    $("#scrim")?.addEventListener("change", () => {
      void save({ dreamSkin: { scrim: Number($("#scrim").value) } }, `CDP 背景遮罩 ${$("#scrim").value}%`);
    });

    $("#chatOp")?.addEventListener("input", () => {
      syncSliderVisual($("#chatOp"), (x) => `${Math.round(x)}%`);
      $("#atelier-preview")?.style.setProperty("--at-chat-op", String(Number($("#chatOp").value) / 100));
    });
    $("#chatOp")?.addEventListener("change", () => {
      void save({ dreamSkin: { chatOpacity: Number($("#chatOp").value) } });
    });

    $("#replyOp")?.addEventListener("input", () => {
      syncSliderVisual($("#replyOp"), (x) => `${Math.round(x)}%`);
      $("#atelier-preview")?.style.setProperty("--at-reply-op", String(Number($("#replyOp").value) / 100));
    });
    $("#replyOp")?.addEventListener("change", () => {
      void save({ dreamSkin: { replyOpacity: Number($("#replyOp").value) } });
    });

    $("#iv")?.addEventListener("input", () => {
      const v = Number($("#iv").value);
      let nearest = null;
      let minDist = Infinity;
      for (const anchor of SNAP_TICKS) {
        const d = Math.abs(v - anchor);
        if (d < minDist) { minDist = d; nearest = anchor; }
      }
      if (nearest !== null && minDist <= 1.6 && minDist > 0.05) {
        $("#iv").value = String(Number((v + (nearest - v) * 0.45).toFixed(1)));
      }
      const cur = Math.round(Number($("#iv").value));
      syncSliderVisual($("#iv"), (x) => (Math.round(x) === 60 ? "1 小时" : `${Math.round(x)} 分钟`));
      $$("#ivTicks button").forEach((b) => b.classList.toggle("on", Number(b.dataset.v) === cur));
    });
    $("#iv")?.addEventListener("change", () => {
      const v = Number($("#iv").value);
      const nearest = SNAP_TICKS.find((a) => Math.abs(v - a) <= 2.2);
      const finalVal = nearest !== undefined ? nearest : Math.round(v);
      $("#iv").value = String(finalVal);
      syncSliderVisual($("#iv"), (x) => (Math.round(x) === 60 ? "1 小时" : `${Math.round(x)} 分钟`));
      void save({ dreamSkin: { slideshowIntervalMinutes: finalVal } }, `轮播间隔 ${finalVal === 60 ? "1h" : `${finalVal}m`}`);
    });
    $$("#ivTicks button").forEach((b) => {
      b.onclick = () => {
        const m = Number(b.dataset.v);
        $("#iv").value = String(m);
        syncSliderVisual($("#iv"), (x) => (Math.round(x) === 60 ? "1 小时" : `${Math.round(x)} 分钟`));
        void save({ dreamSkin: { slideshowIntervalMinutes: m } }, `轮播间隔 ${b.textContent}`);
      };
    });

    // Switches mapped directly to settings / dreamSkin
    const bindSwitch = (id, toPatch, msg) => {
      $(id)?.addEventListener("change", (e) => {
        void save(toPatch(e.target.checked), typeof msg === "function" ? msg(e.target.checked) : msg);
      });
    };
    bindSwitch("#hostWindowOnly", (v) => ({ hostWindowOnly: v }));
    bindSwitch("#standaloneDesktopMode", (v) => ({ standaloneDesktopMode: v }));
    bindSwitch("#alwaysOnTop", (v) => ({ alwaysOnTop: v }));
    bindSwitch("#reducedMotion", (v) => ({ reducedMotion: v }));
    bindSwitch("#clickThrough", (v) => ({ clickThrough: v }));
    bindSwitch("#easterEggs", (v) => ({ easterEggs: v }));
    bindSwitch("#bubbleOn", (v) => ({ bubbleOn: v }));
    bindSwitch("#ambientChatter", (v) => ({ ambientChatter: v }));
    bindSwitch("#soundOn", (v) => {
      if (!v) stopPreview();
      return { sound: v };
    });
    bindSwitch("#syncWallpaper", (v) => ({ syncWallpaper: v }));
    bindSwitch("#syncCharacter", (v) => ({ syncCharacter: v }));
    bindSwitch("#syncInteraction", (v) => ({ syncInteraction: v }));
    bindSwitch("#autoUpdateCheck", (v) => ({ autoUpdateCheck: v }));
    bindSwitch("#slideshow", (v) => ({ dreamSkin: { slideshow: v } }));
    bindSwitch("#glassMode", (v) => ({ dreamSkin: { outputMode: v ? "glass" : "transparent" } }), (v) => (v ? "已开启磨砂玻璃卡片" : "已关闭磨砂玻璃卡片（仅移除 AI 回复正文底色填充）"));
    bindSwitch("#agyFollowNative", (v) => ({ dreamSkin: { followNativePreset: v } }), (v) => (v ? "检测到原生 Preset 时将自动避让" : "将保持 CDP 皮肤覆盖原生 Preset"));
    bindSwitch("#sqOn", (v) => ({ sideQuotaEnabled: v }));
    usagePreview = bindUsagePreview();
    $("#wallMore").onclick = event => {
      const button = event.currentTarget;
      const collapse = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!collapse));
      foldWalls();
      if (collapse) button.scrollIntoView({block:"nearest"});
    };
    bindSwitch("#manualQuota", (v) => ({ manualQuota: v }));

    // Pill groups (skip dedicated groups owned by bindAgyNativeThemes!)
    $$(".pillrow[data-group]").forEach((g) => {
      const grp = g.dataset.group;
      if (grp === "agyMode" || grp === "agySlots" || grp === "skinMode") return;
      g.querySelectorAll(".pill").forEach((btn) => {
        btn.onclick = () => {
          const val = btn.dataset.val;
          if (grp === "uiLocale") {
            void save({ uiLocale: val });
          } else if (grp === "dialogueLocale") {
            void save({ dialogueLocale: val });
          } else if (grp === "pres") {
            void save({ desktopPresentation: val }, val === "mini-dock" ? "已切换为轻量额度浮窗" : "已切回完整桌宠模式");
          } else if (grp === "hon") {
            void save({ userHonorificMode: val });
            if (val === "custom") setTimeout(() => $("#customHonorific")?.focus(), 40);
          } else if (grp === "click") {
            void save({ clickCatAction: val });
          } else if (grp === "dur") {
            void save({ turnCostDurationMs: Number(val) });
          } else if (grp === "snd") {
            void save({ soundSet: val }).then(updated => { if (updated) void previewAudio(); });
          } else if (grp === "theme") {
            void save({ dreamSkin: { themePreset: val } }, `已切换主题：${btn.textContent}`)
              .then(() => scheduleNativeThemeAutoSync());
          } else if (grp === "sqMode") {
            void save({ sideQuotaMode: val });
          } else if (grp === "sqSrc") {
            void save({ sideQuotaSource: val });
          } else if (grp === "sqSize") {
            void save({ sideQuotaSize: val });
          } else if (grp === "sqDist") {
            void save({ sideQuotaDistance: val });
          } else if (grp === "sqStyle") {
            void save({ sideQuotaStyle: val });
          } else if (grp === "dm") {
            void save({ petDisplayMode: val });
          }
        };
      });
    });

    $("#customHonorific")?.addEventListener("change", () => {
      void save({ customHonorific: $("#customHonorific").value });
    });

    $$("[data-cmd]").forEach((b) => {
      b.onclick = () => void api.command(b.dataset.cmd);
    });
    $$(".tag[data-e]").forEach((t) => {
      t.onclick = () => {
        void api.command("preview-reaction:" + t.dataset.e);
        void previewAudio();
      };
    });
    $("#audition")?.addEventListener("click", () => void previewAudio(true));
    $("#open-char-dir")?.addEventListener("click", () => void api.command("open-character-dir"));
    $("#charHelpOpen").onclick = () => void api.command("open-character-dir");
    $("#charHelpRefresh").onclick = async () => {
      try {
        await api.command("refresh-characters");
        data = await api.get();
        render();
        $("#charHelpStatus").textContent = "已刷新 · " + (data.characterPacks || []).length + " 个角色";
      } catch {
        $("#charHelpStatus").textContent = "刷新失败，请重试";
      }
    };
    $("#charHelpCopy").onclick = async () => {
      const prompt = $("#charHelpPrompt");
      try {
        await navigator.clipboard.writeText(prompt.value);
        $("#charHelpStatus").textContent = "已复制规范，可粘贴到 Antigravity";
      } catch {
        prompt.focus();
        prompt.select();
        $("#charHelpStatus").textContent = "已选中规范，按 Ctrl+C 或 ⌘C 复制";
      }
    };
    const picker = $("#movie-picker"), dialog = $("#movie-dialog");
    if (picker && dialog) {
      const preview = $("#movie-preview"), apply = $("#movie-apply"), cancel = $("#movie-cancel");
      const hint = $("#movie-hint");
      const upload = (...args) => window.__TAURI__.core.invoke("wallpaper_upload", ...args);
      let url = "", busy = false, cancelled = false, id;
      $("#import-movie").onclick = () => picker.click();
      picker.onchange = () => {
        const file = picker.files[0];
        if (!file) return;
        if (!/\.(mp4|webm)$/i.test(file.name) || file.size > 512 * 1024 * 1024 || !file.size) {
          picker.value = "";
          say("请选择 512 MiB 以内的 MP4 或 WebM 视频");
          return;
        }
        $("#movie-compact").checked = false;
        $("#movie-option").hidden = true;
        void upload({ action: "capabilities" }).then(caps => {
          $("#movie-option").hidden = !caps?.compact;
        }).catch(() => {});
        apply.disabled = true;
        preview.onloadeddata = preview.onseeked = () => {
          if (!busy && preview.readyState >= 2) apply.disabled = false;
        };
        preview.onseeking = () => { apply.disabled = true; };
        preview.onerror = () => {
          apply.disabled = true;
          hint.textContent = "无法播放此文件，请换用 H.264 MP4 或 VP9 WebM。";
        };
        hint.textContent = "拖动进度条选取封面。Antigravity 静音循环播放，图库和网页跟随使用封面。";
        preview.src = url = URL.createObjectURL(file);
        dialog.showModal();
      };
      dialog.oncancel = e => { if (busy) { e.preventDefault(); cancel.click(); } };
      cancel.onclick = () => {
        if (!busy) return dialog.close();
        cancelled = cancel.disabled = true;
        hint.textContent = "正在取消…";
        if (id) void upload({ action: "abort", id }).catch(() => {});
      };
      dialog.onclose = () => {
        preview.onerror = preview.onloadeddata = preview.onseeked = preview.onseeking = null;
        preview.pause();
        preview.removeAttribute("src");
        preview.load();
        URL.revokeObjectURL(url);
        picker.value = "";
      };
      apply.onclick = async () => {
        if (busy || preview.seeking || preview.readyState < 2) return;
        busy = apply.disabled = true;
        cancelled = false;
        preview.controls = false;
        preview.pause();
        const file = picker.files[0];
        try {
          const canvas = document.createElement("canvas");
          const scale = Math.min(1, 1920 / Math.max(preview.videoWidth, preview.videoHeight));
          canvas.width = Math.max(1, Math.round(preview.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(preview.videoHeight * scale));
          canvas.getContext("2d").drawImage(preview, 0, 0, canvas.width, canvas.height);
          const encode = type => new Promise(resolve => canvas.toBlob(resolve, type, .86));
          let cover = await encode("image/jpeg");
          // As in Scarab, avoid work on small images and require a real saving.
          if (cover?.size >= 32 * 1024) {
            const webp = await encode("image/webp").catch(() => null);
            if (webp?.type === "image/webp" && webp.size > 0 && webp.size <= cover.size * .85) cover = webp;
          }
          if (cancelled) return;
          if (!cover) throw Error("封面生成失败");
          const compact = $("#movie-compact").checked;
          $("#movie-compact").disabled = true;
          id = await upload({ action: "start", name: file.name, size: file.size, compact });
          const chunk = 1024 * 1024;
          for (let offset = 0; offset < file.size; offset += chunk) {
            if (cancelled) throw Error("已取消");
            const bytes = await file.slice(offset, offset + chunk).arrayBuffer();
            await upload(bytes, { headers: { "x-import-id": id, "x-offset": String(offset) } });
            hint.textContent = "正在复制到壁纸库 " + Math.floor((offset + bytes.byteLength) / file.size * 100) + "%";
          }
          if (cancelled) throw Error("已取消");
          if (compact) hint.textContent = "正在本机生成轻量副本，最多等待 5 分钟。请保持设置窗口打开。";
          const result = await upload(await cover.arrayBuffer(), { headers: { "x-import-id": id } });
          id = null;
          dialog.close();
          const detail = !compact ? "" : result.size < file.size
            ? "，体积减少 " + Math.round(100 * (1 - result.size / file.size)) + "%"
            : "，未获得更小的可用副本，已保留原视频";
          await save({ dreamSkin: { wallpaperId: result.id } }, "动态壁纸已导入" + detail);
        } catch (error) {
          if (id) await upload({ action: "abort", id }).catch(() => {});
          hint.textContent = "导入失败 · " + (error?.message || error);
        } finally {
          id = null;
          if (cancelled && dialog.open) dialog.close();
          preview.controls = true;
          busy = cancel.disabled = $("#movie-compact").disabled = false;
          apply.disabled = preview.readyState < 2;
        }
      };
    }
    $("#open-wall-dir")?.addEventListener("click", () => void api.command("open-wallpaper-dir"));
    $("#nextWall")?.addEventListener("click", async () => {
      await api.command("next-wallpaper");
      data = await api.get() || data;
      render();
      scheduleNativeThemeAutoSync();
    });
    $("#refreshQuota")?.addEventListener("click", () => {
      void api.command("quota-refresh");
      say("已请求刷新 Antigravity 配额");
    });

    $("#chatTint")?.addEventListener("change", () => {
      void save({ dreamSkin: { chatTint: $("#chatTint").value } })
        .then(() => scheduleNativeThemeAutoSync());
    });
    $("#clearTint")?.addEventListener("click", () => {
      void save({ dreamSkin: { chatTint: "" } }, "已恢复默认对话气泡色")
        .then(() => scheduleNativeThemeAutoSync());
    });
    $("#saveTheme")?.addEventListener("click", () => {
      const name = ($("#themeName")?.value || "").trim() || `星轨配置 ${(data.settings.customThemes || []).length + 1}`;
      const ds = data.dreamSkin || {};
      const item = {
        id: "ct-" + Date.now(),
        name,
        palette: ds.themePreset || "violet",
        opacity: ds.opacity ?? 72,
        bubbleTint: data.settings.bubbleTint || "",
        bubbleOpacity: data.settings.bubbleOpacity ?? 98,
        chatTint: ds.chatTint || "",
        chatOpacity: ds.chatOpacity ?? null,
        replyOpacity: ds.replyOpacity ?? null,
        updatedAt: new Date().toISOString().slice(0, 10)
      };
      const next = [item, ...(data.settings.customThemes || []).slice(0, 19)];
      if ($("#themeName")) $("#themeName").value = "";
      void save({ customThemes: next }, `已保存主题「${name}」`);
    });

    $$("#sqCards .sq-card").forEach((c) => {
      c.onclick = () => void save({ sideQuotaVariant: c.dataset.val }, `耐力计已切换为 ${c.querySelector("b")?.textContent}`);
    });
    $$("#sqPalettes .sq-swatch").forEach((sw) => {
      sw.onclick = () => void save({ sideQuotaPalette: sw.dataset.sqp }, `耐力条配色已更新`);
    });
    $("#sqColor")?.addEventListener("input", () => {
      if (!data.settings) data.settings = {};
      data.settings.sideQuotaPalette = "custom";
      data.settings.sideQuotaColor = $("#sqColor").value;
      renderHudAndHeader();
      renderQuotaPage();
    });
    $("#sqColor")?.addEventListener("change", () => {
      void save({ sideQuotaPalette: "custom", sideQuotaColor: $("#sqColor").value }, "已更新耐力条自定义配色");
    });
    $("#sqOpacity")?.addEventListener("input", () => {
      const v = Number($("#sqOpacity").value);
      syncSliderVisual($("#sqOpacity"), (x) => `${Math.round(x)}%`);
      if ($("#sqOpacityB")) $("#sqOpacityB").textContent = String(Math.round(v));
      $("#hudSq")?.style.setProperty("--sq-opacity", (v / 100).toFixed(2));
      $("#sqPreview")?.style.setProperty("--sq-opacity", (v / 100).toFixed(2));
    });
    $("#sqOpacity")?.addEventListener("change", () => {
      void save({ sideQuotaOpacity: Number($("#sqOpacity").value) }, `耐力条透明度 ${$("#sqOpacity").value}%`);
    });
    $("#jumpSqCustom")?.addEventListener("click", () => {
      showPage("quota");
      $("#sqCards")?.scrollIntoView({ behavior: "smooth", block: "center" });
    });

    const bindNum = (id, key) => {
      const el = $(id);
      el?.addEventListener("change", () => {
        const n = Number(el.value);
        if (Number.isFinite(n)) {
          void save({ [key]: Math.max(0, Math.min(100, Math.round(n))) });
        }
      });
    };
    bindNum("#manual5h", "manualPercent");
    bindNum("#manual1w", "manualWeeklyPercent");

    // Host diagnostics, shortcut configuration & Windows autostart/hostlink watcher
    $("#btnCfgShortcut")?.addEventListener("click", async () => {
      say("正在配置 Antigravity 快捷方式…");
      const res = await api.host("configure-shortcuts");
      if (res?.diagnostic) data.hostDiagnostic = res.diagnostic;
      renderLinkPage();
      say(res?.ok ? "已为 Antigravity 快捷方式写入调试参数" : (res?.error || "配置快捷方式失败"));
    });
    $("#btnLaunchDebug")?.addEventListener("click", async () => {
      const res = await api.host("launch-debug");
      say(res?.ok ? "正在以调试模式唤醒 Antigravity…" : (res?.message || res?.error || "启动失败"));
    });
    $("#btnRedetect")?.addEventListener("click", async () => {
      const res = await api.host("diagnose");
      if (res?.diagnostic) data.hostDiagnostic = res.diagnostic;
      void api.command("quota-refresh");
      renderLinkPage();
      say("已完成端口重检");
    });

    const syncStartup = async () => {
      const autoStart = Boolean($("#startupAutoStart")?.checked);
      const hostLink = Boolean($("#startupHostLink")?.checked);
      const res = await api.host("set-startup", { autoStart, hostLink });
      if (res?.startup) startup = res.startup;
      renderLinkPage();
      say(hostLink || autoStart ? "已开启后台联动 / 自启守护" : "已关闭联动与开机自启");
    };
    $("#startupHostLink")?.addEventListener("change", () => void syncStartup());
    $("#startupAutoStart")?.addEventListener("change", () => void syncStartup());

    $("#btnOpenRepo")?.addEventListener("click", () => void api.command("open-project-repo"));
    $("#btnOpenUpstream")?.addEventListener("click", () => void api.command("open-upstream-repo"));
    $("#btnOpenOobe")?.addEventListener("click", () => openOobeDialog(false));
    $("#btnReleaseNotes")?.addEventListener("click", () => {
      void api.releaseNotes?.(true).then((notes) => {
        if (notes?.items?.length) openReleaseNotesDialog(notes, false);
        else say("暂无当前版本的更新日志");
      }).catch(() => {});
    });
    $("#btnRestartSuite")?.addEventListener("click", () => void api.command("restart"));
    $("#btnCheckUpdate")?.addEventListener("click", async () => {
      if ($("#update-status")) $("#update-status").textContent = "正在检查 GitHub 发行版…";
      const res = await api.online("check", true);
      if (res?.status === "available" && res.latest) {
        updateNotice = res;
        renderNoticeBar();
      }
      if ($("#update-status")) {
        const msgMap = {
          available: res?.latest ? `发现新版本 v${res.latest}（当前 v${res.current}）` : "发现新版本",
          current: `已是最新版本 v${res?.current || ""}`,
          unpublished: `尚未发布桌面安装包（当前 v${res?.current || ""}）`,
          offline: `离线校验或连接 GitHub 超时（当前 v${res?.current || ""}）`
        };
        $("#update-status").textContent = msgMap[res?.status] || `当前版本 v${res?.current || ""}`;
      }
    });

    // Factory Reset (non-blocking inline confirm)
    const rOpen = $('[data-action="reset-open"]');
    const rBox = $('[data-reset-box]');
    if (rOpen && rBox) {
      const closeReset = (focusBack) => {
        rBox.hidden = true;
        if (focusBack) rOpen.focus({ preventScroll: true });
      };
      rOpen.onclick = () => { rBox.hidden = false; $('[data-action="reset-no"]')?.focus({ preventScroll: true }); };
      $('[data-action="reset-no"]').onclick = () => closeReset(true);
      $('[data-action="reset-yes"]').onclick = async () => {
        await api.command("factory-reset");
        data = await api.get() || data;
        closeReset(true);
        render();
        say("已恢复默认配置");
      };
      rBox.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeReset(true); } });
    }

    // Store controls
    $$("#storeCats .pill").forEach((b) => {
      b.onclick = () => {
        $$("#storeCats .pill").forEach((x) => x.classList.toggle("on", x === b));
        activeStoreCat = b.dataset.cat;
        renderStore();
      };
    });
    $("#storeSearch")?.addEventListener("input", renderStore);
    $("#storeRefreshBtn")?.addEventListener("click", () => void loadCatalog(true));
    function releaseStoreMedia() {
      $("#dlgMedia")?.replaceChildren();
      $("#dlgStrip")?.replaceChildren();
    }
    function releaseImmersiveMedia() {
      $("#immWall")?.removeAttribute("src");
      $("#immMockPet")?.removeAttribute("src");
    }
    $("#storeDlg")?.addEventListener("close", () => {
      if ($("#storeDlg").open) return;
      activeDlgEntry = null;
      releaseStoreMedia();
    });
    $("#immersiveDlg")?.addEventListener("close", () => {
      if ($("#immersiveDlg").open) return;
      immEntry = null;
      releaseImmersiveMedia();
    });
    // A minimized HUD can stay alive. Drop decoded previews, keeping the
    // selection and slider values. A visible, unfocused window stays intact.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        releaseStoreMedia();
        releaseImmersiveMedia();
        return;
      }
      if ($("#storeDlg")?.open) renderStoreDialog();
      if ($("#immersiveDlg")?.open) renderImmersivePreview();
    });
    $("#dlgClose")?.addEventListener("click", () => $("#storeDlg")?.close());
    $("#dlgPrev")?.addEventListener("click", () => {
      if (!activeDlgEntry?.isPack) return;
      activeDlgIndex = (activeDlgIndex - 1 + activeDlgEntry.frames.length) % activeDlgEntry.frames.length;
      renderStoreDialog();
    });
    $("#dlgNext")?.addEventListener("click", () => {
      if (!activeDlgEntry?.isPack) return;
      activeDlgIndex = (activeDlgIndex + 1) % activeDlgEntry.frames.length;
      renderStoreDialog();
    });
    $("#dlgSource")?.addEventListener("click", () => {
      const url = $("#dlgSource")?.dataset.url || activeDlgEntry?.source;
      if (url) void api.online("source", url);
    });
    $("#dlgImmersive")?.addEventListener("click", () => {
      if (activeDlgEntry) openImmersivePreview(activeDlgEntry, activeDlgIndex);
    });
    $("#immClose")?.addEventListener("click", () => $("#immersiveDlg")?.close());
    $("#immPrev")?.addEventListener("click", () => {
      if (!immEntry?.isPack) return;
      immIndex = (immIndex - 1 + immEntry.frames.length) % immEntry.frames.length;
      renderImmersivePreview();
    });
    $("#immNext")?.addEventListener("click", () => {
      if (!immEntry?.isPack) return;
      immIndex = (immIndex + 1) % immEntry.frames.length;
      renderImmersivePreview();
    });
    $("#immToggleChat")?.addEventListener("click", () => {
      immChatVisible = !immChatVisible;
      renderImmersivePreview();
    });
    $("#immCompare")?.addEventListener("click", () => {
      immCompareCurrent = !immCompareCurrent;
      renderImmersivePreview();
    });
    $("#immOp")?.addEventListener("input", () => {
      immCustomOp = Number($("#immOp").value);
      renderImmersivePreview();
    });
    $("#immScrim")?.addEventListener("input", () => {
      immCustomScrim = Number($("#immScrim").value);
      renderImmersivePreview();
    });
    $("#immSource")?.addEventListener("click", () => {
      const url = $("#immSource")?.dataset.url;
      if (url) void api.online("source", url);
    });
    $("#immApply")?.addEventListener("click", async () => {
      const item = immEntry?.frames?.[immIndex] || immEntry?.lead;
      if (!item) return;
      await applyOnlineItem(item, { refreshDialog: true });
      renderImmersivePreview();
    });
    $("#immersiveDlg")?.addEventListener("keydown", (e) => {
      if (!immEntry?.isPack || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        $("#immPrev")?.click();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        $("#immNext")?.click();
      }
    });
    $("#storeDlg")?.addEventListener("keydown", (e) => {
      if (!activeDlgEntry?.isPack || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        $("#dlgPrev")?.click();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        $("#dlgNext")?.click();
      }
    });
    $("#dlgUse")?.addEventListener("click", () => {
      const item = activeDlgEntry?.frames?.[activeDlgIndex] || activeDlgEntry?.lead;
      if (item) void applyOnlineItem(item, { refreshDialog: true });
      if (!activeDlgEntry?.isPack) $("#storeDlg")?.close();
    });
    $("#dlgInstallAll")?.addEventListener("click", () => {
      if (activeDlgEntry?.isPack) void installPackEntry(activeDlgEntry);
    });
    $("#dlgUninstall")?.addEventListener("click", async () => {
      const item = activeDlgEntry?.frames?.[activeDlgIndex] || activeDlgEntry?.lead;
      if (!item) return;
      const res = await api.online("uninstall", item.id);
      if (!res?.ok) {
        const errMsg = res?.message || (res?.reason === "not-installed" ? "未找到可卸载的商店记录" : "卸载失败，原文件已保留");
        say(errMsg);
        if ($("#dlgStatus") && $("#storeDlg")?.open) $("#dlgStatus").textContent = errMsg;
        return;
      }
      data = await api.get() || data;
      render();
      if (activeDlgEntry?.isPack) {
        renderStoreDialog();
      } else {
        $("#storeDlg")?.close();
      }
      say(`已卸载「${item.name || item.id}」`);
    });
  }

  async function loadCatalog(force = false) {
    try {
      const res = await api.online("catalog", Boolean(force));
      if (res?.ok && Array.isArray(res.items)) {
        catalogItems = res.items;
        catalogOffline = Boolean(res.offline);
        const allIds = catalogItems.map((i) => i.id).filter(Boolean).slice(0, 128);
        const seenList = Array.isArray(data.settings?.seenCatalogIds) ? data.settings.seenCatalogIds : [];
        if (!seenList.length && allIds.length) {
          newCatalogIds.clear();
          void api.save({ seenCatalogIds: allIds }).then((u) => { if (u) data = u; }).catch(() => {});
        } else {
          const seenSet = new Set(seenList);
          newCatalogIds = new Set(allIds.filter((id) => !seenSet.has(id)));
          storeNoticeDismissed = false;
        }
        renderNoticeBar();
        if (activePage === "store") renderStore();
        if (force) {
          say(catalogOffline ? `离线目录缓存（${catalogItems.length} 项）` : `已刷新在线目录（${catalogItems.length} 项）`);
        }
      } else if (force) {
        say(res?.reason === "connection" ? "连接 GitHub 目录失败，请检查网络或代理" : "目录加载失败");
      }
    } catch {}
  }

  bindAll();
  if (window.location.hash) {
    showPage(window.location.hash, { renderPage: false });
  }
  render();

  function refreshAutoUpdateCheck() {
    if (data.settings?.autoUpdateCheck === false) return;
    void api.online("check", false).then((res) => {
      if (res?.status === "available" && res.latest) {
        updateNotice = res;
        renderNoticeBar();
      }
    }).catch(() => {});
  }

  api.subscribe((next) => {
    if (!next) return;
    data = next;
    render();
  });
  api.onNavigate((page) => {
    showPage(page);
    refreshAutoUpdateCheck();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshAutoUpdateCheck();
  });

  let oobeState = { step: 1, pres: "pet", skin: "native", autoOpened: false };
  const OOBE_TITLES = {
    1: "选择你的猫星陪伴方式",
    2: "选择 Antigravity 外观方式",
    3: "快捷联动与效率开关",
  };

  function syncOobeView() {
    const dlg = $("#oobeDlg");
    if (!dlg) return;
    if ($("#oobeStepBadge")) $("#oobeStepBadge").textContent = `欢迎使用 · ${oobeState.step} / 3`;
    if ($("#oobeTitle")) $("#oobeTitle").textContent = OOBE_TITLES[oobeState.step] || OOBE_TITLES[1];
    $$(".oobe-step", dlg).forEach((el) => {
      el.hidden = Number(el.dataset.oobeStep) !== oobeState.step;
    });
    $$(".oobe-dots span", dlg).forEach((dot) => {
      dot.classList.toggle("on", Number(dot.dataset.dot) === oobeState.step);
    });
    $$("[data-oobe-pres]", dlg).forEach((btn) => {
      const on = btn.dataset.oobePres === oobeState.pres;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    $$("[data-oobe-skin]", dlg).forEach((btn) => {
      const on = btn.dataset.oobeSkin === oobeState.skin;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    if ($("#oobePrev")) $("#oobePrev").hidden = oobeState.step <= 1;
    if ($("#oobeNext")) $("#oobeNext").hidden = oobeState.step >= 3;
    if ($("#oobeDone")) $("#oobeDone").hidden = oobeState.step < 3;
  }

  function openOobeDialog(isAuto = false) {
    const dlg = $("#oobeDlg");
    if (!dlg || dlg.open) return;
    const s = data.settings || {};
    const d = data.dreamSkin || {};
    oobeState = {
      step: 1,
      pres: s.desktopPresentation === "mini-dock" ? "mini-dock" : "pet",
      skin: d.enabled === true ? "cdp" : "native",
      autoOpened: isAuto,
    };
    if ($("#oobePieMenu")) $("#oobePieMenu").checked = s.pieMenuEnabled === true;
    if ($("#oobeWebSync")) $("#oobeWebSync").checked = s.syncWallpaper !== false;
    if ($("#oobeAutoStart")) $("#oobeAutoStart").checked = startup?.autoStart === true;
    syncOobeView();

    $$("[data-oobe-pres]", dlg).forEach((btn) => {
      btn.onclick = () => { oobeState.pres = btn.dataset.oobePres || "pet"; syncOobeView(); };
    });
    $$("[data-oobe-skin]", dlg).forEach((btn) => {
      btn.onclick = () => { oobeState.skin = btn.dataset.oobeSkin || "native"; syncOobeView(); };
    });
    if ($("#oobePrev")) $("#oobePrev").onclick = () => { oobeState.step = Math.max(1, oobeState.step - 1); syncOobeView(); };
    if ($("#oobeNext")) $("#oobeNext").onclick = () => { oobeState.step = Math.min(3, oobeState.step + 1); syncOobeView(); };
    const finishOobe = async (applyChoices) => {
      dlg.close();
      if (!applyChoices) {
        if (data.settings?.oobeCompleted === false) {
          void save({ oobeCompleted: true }, "已跳过引导，随时可在「连接 → 关于」重开");
        }
        return;
      }
      const webSync = $("#oobeWebSync")?.checked !== false;
      const pieMenu = $("#oobePieMenu")?.checked === true;
      const autoStart = $("#oobeAutoStart")?.checked === true;
      const nextSkinPref = oobeState.skin === "cdp" ? "cdp" : oobeState.skin === "none" ? "host" : "native";
      userSkinModePref = nextSkinPref;
      try { localStorage.setItem("catstella_skin_mode", nextSkinPref); } catch {}
      const patch = {
        desktopPresentation: oobeState.pres,
        oobeCompleted: true,
        pieMenuEnabled: pieMenu,
        syncWallpaper: webSync,
        syncCharacter: webSync,
        dreamSkin: { enabled: oobeState.skin === "cdp" },
      };
      await save(patch, oobeState.pres === "mini-dock" ? "已按引导切换为轻量浮窗模式" : "欢迎来到 Catstella ✨");
      if (autoStart) {
        void api.host?.("set-startup", { autoStart: true }).catch(() => {});
      }
      if (oobeState.skin === "native") {
        showPage("skin");
      }
    };
    if ($("#oobeSkip")) $("#oobeSkip").onclick = () => void finishOobe(false);
    if ($("#oobeDone")) $("#oobeDone").onclick = () => void finishOobe(true);
    dlg.oncancel = (event) => {
      event.preventDefault();
      void finishOobe(false);
    };
    dlg.showModal();
  }

  function openReleaseNotesDialog(notes, markSeen = false) {
    const dlg = $("#releaseNotesDlg");
    if (!dlg || !notes || !Array.isArray(notes.items) || !notes.items.length) return;
    if (window.CatstellaI18n?.getLocale() === "en-US" && notes.en?.items?.length) {
      notes = { ...notes, ...notes.en };
    }
    if ($("#rnVerBadge")) $("#rnVerBadge").textContent = "v" + String(notes.version || "");
    if ($("#rnTitle")) $("#rnTitle").textContent = String(notes.title || `Catstella ${notes.version || ""} 更新内容`);
    const hero = $("#rnHero");
    hero.dataset.theme = ["violet", "ocean", "rose"].includes(notes.bannerTheme) ? notes.bannerTheme : "violet";
    const image = $("#rnBanner");
    image.hidden = true;
    image.onload = () => { image.hidden = false; };
    image.onerror = () => { image.hidden = true; };
    if (typeof notes.banner === "string" && /^[a-z0-9][a-z0-9-]{0,79}\.(?:webp|png|jpg|jpeg|avif)$/.test(notes.banner)) {
      image.src = "release-banners/" + notes.banner;
      if (image.complete && image.naturalWidth) image.hidden = false;
    } else {
      image.removeAttribute("src");
    }
    const list = $("#rnList");
    if (list) {
      list.innerHTML = notes.items.map((raw) => {
        const text = String(raw || "");
        const m = text.match(/^([^：:]{2,28}[：:])\s*(.+)$/);
        return m
          ? `<li><strong class="rn-item-lead">${esc(m[1])}</strong> ${esc(m[2])}</li>`
          : `<li>${esc(text)}</li>`;
      }).join("");
    }
    if ($("#rnClose")) $("#rnClose").onclick = () => dlg.close();
    if ($("#rnConfirm")) $("#rnConfirm").onclick = () => dlg.close();
    dlg.onclose = () => {
      if (markSeen && notes.version) {
        void api.markReleaseNotesSeen?.(String(notes.version)).catch(() => {});
      }
    };
    if (!dlg.open) dlg.showModal();
  }

  // Reveal painted window immediately, then stagger background IPC cleanly.
  requestAnimationFrame(() => {
    void api.command("settings-ready");
    setTimeout(() => {
      const needsOobe = data?.settings?.oobeCompleted === false;
      if (needsOobe) {
        openOobeDialog(true);
      } else {
        void api.releaseNotes?.(false).then((notes) => {
          if (notes?.items?.length && !$("#oobeDlg")?.open) {
            openReleaseNotesDialog(notes, true);
          }
        }).catch(() => {});
      }
      void loadCatalog();
      void api.host("diagnose").then((res) => {
        if (res?.diagnostic) {
          data.hostDiagnostic = res.diagnostic;
          if (activePage === "link") renderLinkPage();
        }
      }).catch(() => {});
      void api.host("get-startup").then((res) => {
        if (res?.startup) {
          startup = res.startup;
          if (activePage === "link") renderLinkPage();
        }
      }).catch(() => {});
      setTimeout(refreshAutoUpdateCheck, 250);
    }, 0);
  });
})();
