(function (root) {
  "use strict";

  const VARIANT_BASE_SIZE = {
    arc: { width: 40, height: 94 },
    ring: { width: 60, height: 60 },
    bar: { width: 20, height: 96 }
  };

  const SIDE_DISTANCE_GAPS = {
    compact: 2,
    normal: 10,
    relaxed: 20
  };

  const SIDE_SIZE_FACTORS = {
    sm: 0.86,
    md: 1,
    lg: 1.14
  };

  const SIDE_PALETTE_PRESETS = {
    violet: {
      accent: "#7a52db",
      soft: "#efe7fe",
      start: "#6d79f7",
      mid: "#a873f8",
      end: "#eea0e8",
      rim: "#2d2252",
      glassBg: "rgba(28, 22, 52, 0.84)",
      glassBorder: "rgba(214, 194, 255, 0.64)",
      glow: "rgba(164, 120, 255, 0.44)"
    },
    pink: {
      accent: "#d85a97",
      soft: "#fdecf5",
      start: "#ff77b7",
      mid: "#cf86ff",
      end: "#9ce0ff",
      rim: "#441f3b",
      glassBg: "rgba(44, 22, 42, 0.85)",
      glassBorder: "rgba(255, 198, 228, 0.66)",
      glow: "rgba(245, 144, 198, 0.45)"
    },
    ocean: {
      accent: "#3879d6",
      soft: "#e9f3fe",
      start: "#47a3ff",
      mid: "#7388ff",
      end: "#9eedff",
      rim: "#172a4a",
      glassBg: "rgba(16, 28, 50, 0.86)",
      glassBorder: "rgba(162, 212, 255, 0.64)",
      glow: "rgba(102, 180, 255, 0.45)"
    },
    emerald: {
      accent: "#16a374",
      soft: "#e7fbf3",
      start: "#2dd4bf",
      mid: "#22c55e",
      end: "#a7f3d0",
      rim: "#12382c",
      glassBg: "rgba(15, 38, 32, 0.86)",
      glassBorder: "rgba(167, 243, 208, 0.64)",
      glow: "rgba(52, 211, 153, 0.45)"
    },
    sunset: {
      accent: "#e56a46",
      soft: "#fff1ea",
      start: "#fb7185",
      mid: "#f97316",
      end: "#fde047",
      rim: "#43201b",
      glassBg: "rgba(46, 22, 24, 0.86)",
      glassBorder: "rgba(253, 186, 116, 0.66)",
      glow: "rgba(251, 146, 60, 0.46)"
    },
    gold: {
      accent: "#d69e2e",
      soft: "#fef9e7",
      start: "#f59e0b",
      mid: "#fbbf24",
      end: "#fef08a",
      rim: "#3b2c12",
      glassBg: "rgba(40, 30, 14, 0.86)",
      glassBorder: "rgba(253, 224, 71, 0.64)",
      glow: "rgba(251, 191, 36, 0.45)"
    }
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function hexToRgb(hex) {
    if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  }

  function mixHex(a, b, t) {
    const ra = hexToRgb(a);
    const rb = hexToRgb(b);
    if (!ra || !rb) return a;
    const ratio = clamp(t, 0, 1);
    return "#" + ra.map((ch, idx) =>
      Math.round(ch + (rb[idx] - ch) * ratio).toString(16).padStart(2, "0")
    ).join("");
  }

  function resolveGaugeAppearance({
    themePreset = "violet",
    palette = "theme",
    color = "",
    style = "glass",
    opacity = 100
  } = {}) {
    const cleanStyle = ["glass", "neon", "minimal"].includes(style) ? style : "glass";
    const cleanOpacity = Math.round(clamp(Number.isFinite(Number(opacity)) ? Number(opacity) : 100, 40, 100));
    const cleanPalette = palette === "custom" || Object.hasOwn(SIDE_PALETTE_PRESETS, palette) ? palette : "theme";
    const cleanColor = typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : "";

    let vars = null;
    if (cleanPalette === "custom" && cleanColor) {
      const rgb = hexToRgb(cleanColor).join(", ");
      vars = {
        "--sq-accent": cleanColor,
        "--sq-accent-soft": mixHex(cleanColor, "#ffffff", 0.82),
        "--sq-grad-start": mixHex(cleanColor, "#1a1430", 0.16),
        "--sq-grad-mid": cleanColor,
        "--sq-grad-end": mixHex(cleanColor, "#ffffff", 0.36),
        "--sq-rim": mixHex(cleanColor, "#100c1c", 0.72),
        "--sq-glass-bg": `rgba(${hexToRgb(mixHex(cleanColor, "#120e1e", 0.82)).join(", ")}, 0.86)`,
        "--sq-glass-border": `rgba(${hexToRgb(mixHex(cleanColor, "#ffffff", 0.56)).join(", ")}, 0.66)`,
        "--sq-glow": `rgba(${rgb}, 0.48)`
      };
    } else if (cleanPalette !== "theme" && SIDE_PALETTE_PRESETS[cleanPalette]) {
      const p = SIDE_PALETTE_PRESETS[cleanPalette];
      vars = {
        "--sq-accent": p.accent,
        "--sq-accent-soft": p.soft,
        "--sq-grad-start": p.start,
        "--sq-grad-mid": p.mid,
        "--sq-grad-end": p.end,
        "--sq-rim": p.rim,
        "--sq-glass-bg": p.glassBg,
        "--sq-glass-border": p.glassBorder,
        "--sq-glow": p.glow
      };
    }

    if (vars && cleanStyle === "minimal") {
      vars["--sq-glass-bg"] = "rgba(18, 16, 30, 0.34)";
      vars["--sq-glass-border"] = "rgba(255, 255, 255, 0.14)";
    }

    return {
      themePreset,
      palette: cleanPalette,
      color: cleanColor,
      style: cleanStyle,
      opacity: cleanOpacity,
      opacityAlpha: Number((cleanOpacity / 100).toFixed(2)),
      vars
    };
  }

  function applyGaugeAppearance(el, opts = {}) {
    if (!el || !el.style) return resolveGaugeAppearance(opts);
    const resolved = resolveGaugeAppearance(opts);
    const varNames = [
      "--sq-accent", "--sq-accent-soft", "--sq-grad-start", "--sq-grad-mid",
      "--sq-grad-end", "--sq-rim", "--sq-glass-bg", "--sq-glass-border", "--sq-glow"
    ];
    for (const k of varNames) {
      if (resolved.vars && resolved.vars[k]) el.style.setProperty(k, resolved.vars[k]);
      else el.style.removeProperty(k);
    }
    el.dataset.sqStyle = resolved.style;
    el.dataset.sqPalette = resolved.palette;
    el.style.setProperty("--sq-opacity", String(resolved.opacityAlpha));
    return resolved;
  }

  function finitePct(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    return Math.round(clamp(value, 0, 100));
  }

  function levelForPercent(pct) {
    if (typeof pct !== "number" || !Number.isFinite(pct)) return "unknown";
    if (pct <= 15) return "critical";
    if (pct <= 30) return "low";
    return "normal";
  }

  function worstLevel(fiveHour, weekly) {
    const order = { unknown: 0, normal: 1, low: 2, critical: 3 };
    const l5 = levelForPercent(fiveHour);
    const l1 = levelForPercent(weekly);
    return order[l1] > order[l5] ? l1 : l5;
  }

  function isUsedMode(mode) {
    return mode === "used";
  }

  function toDisplayPercent(remainingPct, mode = "remaining") {
    const pct = finitePct(remainingPct);
    if (pct === null) return null;
    return isUsedMode(mode) ? 100 - pct : pct;
  }

  function formatPctText(pct) {
    return typeof pct === "number" && Number.isFinite(pct) ? `${Math.round(pct)}%` : "—";
  }

  function formatResetLabel(resetAt, fallback = "等待刷新") {
    if (!resetAt) return fallback;
    if (typeof resetAt === "string") {
      const ms = Date.parse(resetAt);
      if (Number.isFinite(ms)) return formatResetLabel(ms, fallback);
      return resetAt.trim() || fallback;
    }
    if (typeof resetAt === "number" && Number.isFinite(resetAt)) {
      const diff = resetAt - Date.now();
      if (diff <= 0) return "已到刷新窗口";
      const totalMins = Math.ceil(diff / 60_000);
      const days = Math.floor(totalMins / 1440);
      const hours = Math.floor((totalMins % 1440) / 60);
      const mins = totalMins % 60;
      const duration = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
      return globalThis.CatstellaI18n?.getLocale() === "en-US" ? `Resets in ${duration}` : `${duration} 后重置`;
    }
    return fallback;
  }

  function formatSampleFreshness(ts, now = Date.now()) {
    if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0 || ts > now + 60_000) return "";
    const ageMs = Math.max(0, now - ts);
    if (ageMs < 60_000) return "刚刚";
    const mins = Math.floor(ageMs / 60_000);
    if (mins < 60) return `${mins}分钟前`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}小时前`;
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return `${mm}/${dd} ${hh}:${mi}`;
  }

  function resetDeadlinePassed(resetAt, now) {
    const deadline = typeof resetAt === "number" ? resetAt
      : typeof resetAt === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]/.test(resetAt) ? Date.parse(resetAt) : NaN;
    return Number.isFinite(deadline) && deadline <= now;
  }

  const supportArgon = true;

  // A snapshot can predate the host parser (or arrive from a browser companion).
  function cleanModelLabel(value) {
    return typeof value === "string" ? value.replace(/[\u200b-\u200f\u2060\u2066-\u2069\ufeff]/g, "")
      .replace(/\s+/g, " ")
      .replace(/[\s.!。:：,，;；–—|·(\[（-]*(?:applies\s+to\s*(?:[\/／]btw\b|(?:all |new )?messages?\b)|takes effect (?:after|on)\b|(?:仅)?适用于\s*(?:[\/／]btw\b|(?:此轮次|本轮|下轮|后续|所有|新))|(?:仅)?对\s*(?:[\/／]btw\b|(?:此轮次|本轮|下轮|后续|新))|(?:将)?在\s*(?:此轮次|本轮|下轮|后续).{0,8}生效).*$/i, "")
      .trim() : "";
  }

  function resolveHostQuotaPool(quota = {}, { shareArgonFiveHour = false } = {}) {
    const q = quota || {};
    const gemini = q.gemini || q;
    const name = cleanModelLabel(q.modelInfo?.modelName);
    const percent = (value) => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
    const claude = q.claudeGpt;
    const isArgon = supportArgon && /argon/i.test(name);
    const isClaudeGpt = !isArgon && /\b(?:claude|opus|sonnet|haiku|gpt|o[134])(?=\b|\d|-)/i.test(name);
    // Never fall back to Gemini's quota pool when Claude/GPT is active and missing data.
    if (isClaudeGpt) {
      return {
        pool: "claudeGpt",
        fiveHour: percent(claude?.fiveHour),
        weekly: percent(claude?.weekly),
        fiveHourReset: claude?.fiveHourReset || claude?.resetsAt || "",
        weeklyReset: claude?.weeklyReset || claude?.weeklyResetsAt || ""
      };
    }

    const argon = supportArgon ? q.argon : null;
    const argonFive = isArgon && !shareArgonFiveHour ? percent(argon?.fiveHour) : null;
    const argonWeek = isArgon ? percent(argon?.weekly) : null;
    const geminiWeek = percent(gemini.weekly ?? q.weekly);
    return {
      pool: isArgon ? "argon" : "gemini",
      fiveHour: argonFive ?? percent(gemini.fiveHour ?? q.fiveHour),
      weekly: argonWeek ?? geminiWeek,
      fiveHourReset: (argonFive !== null && (argon.fiveHourReset || argon.resetsAt)) || gemini.fiveHourReset || q.fiveHourReset || q.resetsAt || "",
      weeklyReset: argonWeek !== null ? (argon.weeklyReset || argon.weeklyResetsAt || "") : (gemini.weeklyReset || q.weeklyReset || q.weeklyResetsAt || ""),
      geminiWeek,
      argonWeek: percent(argon?.weekly),
    };
  }

  function resolveSideQuotaMetrics(snapshot = {}, now = Date.now()) {
    const s = snapshot.settings || {};
    const q = snapshot.quotaWindows || {};
    const pool = resolveHostQuotaPool(q);
    const manual = s.manualQuota === true;
    const agyFive = finitePct(manual ? s.manualPercent : pool.fiveHour);
    const agyWeek = finitePct(manual ? s.manualWeeklyPercent : pool.weekly);
    const agyResets = pool.fiveHourReset;
    const agyWeekResets = pool.weeklyReset;

    const wc = snapshot.webCompanion || {};
    const wq = wc.quota || null;
    const liveWebQuota = wc.online === true ? wq : null;
    const webFive = finitePct(liveWebQuota?.fiveHourRemainingPct) ?? toDisplayPercent(liveWebQuota?.fiveHourUsedPct, "used");
    const webWeek = finitePct(liveWebQuota?.weeklyRemainingPct) ?? toDisplayPercent(liveWebQuota?.weeklyUsedPct, "used");

    const liveAgyQuota = q.online !== false && q.stale !== true && q.cached !== true;
    const fiveWindowLive = liveAgyQuota && q.fiveHourStale !== true && !resetDeadlinePassed(agyResets, now);
    const weekWindowLive = liveAgyQuota && q.weeklyStale !== true && !resetDeadlinePassed(agyWeekResets, now);
    const fiveRemaining = manual || fiveWindowLive ? agyFive : null;
    const weekRemaining = manual || weekWindowLive ? agyWeek : null;
    const hasAgy = fiveRemaining !== null || weekRemaining !== null || manual;
    const pref = ["auto", "agy", "web"].includes(s.sideQuotaSource) ? s.sideQuotaSource : "auto";
    const rawFg = snapshot.visibility?.effectiveForeground || snapshot.visibility?.foregroundKind;
    const fg = ["host", "browser", "desktop", "other"].includes(rawFg) ? rawFg : "unknown";
    // Only legacy snapshots without foreground tracking need a data-based fallback.
    // A background heartbeat or a missing AGY sample is not a focus change.
    const autoWeb = wc.online === true && (fg === "browser" || (!rawFg && !hasAgy));
    const source = pref === "web" || (pref === "auto" && autoWeb) ? "web" : "agy";

    const mode = s.sideQuotaMode === "used" ? "used" : "remaining";

    if (source === "web") {
      const modelLabel = cleanModelLabel(wq?.lastModel) || (wc.online ? "Gemini Web" : "Web 缓存");
      const webSampleAt = Number.isFinite(wq?.fiveSampleAt) ? wq.fiveSampleAt
        : Number.isFinite(wq?.weekSampleAt) ? wq.weekSampleAt
        : Number.isFinite(wc.lastSeen) ? wc.lastSeen : null;
      const webFresh = formatSampleFreshness(webSampleAt, now);
      const sourceBadge = wc.online
        ? (isUsedMode(mode) ? "Web · 已用" : "Web · 剩余")
        : (wq ? "Web · 已断连" : "Web 未连接");
      const webSourceSuffix = wq?.displaySource === "official" ? " · 官方"
        : wq?.displaySource === "estimate" ? " · 估算" : "";
      const liveReset = liveWebQuota?.resetHint || (webFresh ? `实时同步 · ${webFresh}` : "实时同步");
      const offlineReset = webFresh ? `已断连 · 上次 ${webFresh}` : "等待同步";
      return {
        source: "web",
        sourceBadge,
        freshness: wc.online ? "live" : (wq ? "offline" : "unknown"),
        sampleAt: webSampleAt,
        modelLabel: `${modelLabel}${webSourceSuffix}`,
        fiveHour: webFive,
        weekly: webWeek,
        fiveHourReset: wc.online ? liveReset : offlineReset,
        weeklyReset: wc.online
          ? (liveWebQuota?.weeklyResetHint || (liveWebQuota?.dailyTotal != null ? `今日 ${liveWebQuota.dailyTotal} 次` : (webFresh ? `实时同步 · ${webFresh}` : "等待同步")))
          : offlineReset,
        metricMode: mode,
        orchestrator: false,
        modelOrchestrator: false
      };
    }

    const rawAgyModel = cleanModelLabel(q.modelInfo?.modelName) || (manual ? "手动记录" : "Antigravity");
    const isOrchestrator = !manual && Boolean(
      q.modelInfo?.orchestrator ||
      /^orchestrator(?:\s+|$)/i.test(rawAgyModel) ||
      /^orchestrator(?:\s+|$)/i.test(q.modelInfo?.fullText || "")
    );
    const agyModel = isOrchestrator
      ? (rawAgyModel.replace(/^Orchestrator\s*/i, "").replace(/^\(([^()]+)\)$/, "$1").trim() || rawAgyModel)
      : rawAgyModel;
    const thinkingRaw = cleanModelLabel(q.modelInfo?.thinkingLevel || q.modelInfo?.thinking);
    const thinking = thinkingRaw && thinkingRaw !== "默认" ? ` · ${thinkingRaw}` : "";
    const modelOrchestrator = isOrchestrator;
    const orchestrator = modelOrchestrator && (fg === "host" || fg === "unknown");
    const agySampleAt = Number.isFinite(q.observedAt) ? q.observedAt : (Number.isFinite(q.fetchedAt) ? q.fetchedAt : null);
    const agyFresh = formatSampleFreshness(agySampleAt, now);
    const agyFreshness = manual ? "manual"
      : q.status === "cdp-disabled" ? "cdp-disabled"
      : q.online === false ? "offline"
      : q.stale === true ? "stale"
      : q.cached === true ? "cached"
      : "live";
    const agySourceBadge = manual
      ? (isUsedMode(mode) ? "手动 · 已用" : "手动 · 剩余")
      : agyFreshness === "cdp-disabled" ? "AGY · 未开调试"
      : agyFreshness === "offline" ? "AGY · 已断连"
      : agyFreshness === "stale" ? "AGY · 已过期"
      : agyFreshness === "cached" ? "AGY · 缓存"
      : (isUsedMode(mode) ? "AGY · 已用" : "AGY · 剩余");
    const agyUnavailableHint = agyFreshness === "cdp-disabled"
      ? "未开启调试通道"
      : agyFreshness === "offline"
        ? (agyFresh ? `宿主已断连 · 上次 ${agyFresh}` : "宿主已断连 · 等待重连")
        : agyFreshness === "stale"
          ? (agyFresh ? `读数已过期 · 上次 ${agyFresh}` : "读数已过期 · 等待刷新")
          : (agyFresh ? `等待刷新 · 上次 ${agyFresh}` : "等待刷新");
    return {
      source: "agy",
      sourceBadge: agySourceBadge,
      freshness: agyFreshness,
      sampleAt: manual ? null : agySampleAt,
      modelLabel: `${agyModel}${thinking}`,
      fiveHour: fiveRemaining,
      weekly: weekRemaining,
      fiveHourReset: manual ? "手动额度兜底" : !fiveWindowLive ? (liveAgyQuota ? "读数已过期 · 等待刷新" : agyUnavailableHint) : formatResetLabel(agyResets, fiveRemaining === null ? "尚未读取真实额度" : "本机实时窗口"),
      weeklyReset: manual ? "手动额度兜底" : !weekWindowLive ? (liveAgyQuota ? "读数已过期 · 等待刷新" : agyUnavailableHint) : formatResetLabel(agyWeekResets, weekRemaining === null ? "尚未读取周周期" : "本机周窗口"),
      metricMode: mode,
      orchestrator,
      modelOrchestrator
    };
  }

  function computeSidePlacement({
    viewport,
    pet,
    variant = "arc",
    prevSide,
    preferredSide = "left",
    isDragging = false,
    sideDistance = "normal",
    sideSize = "md",
    edgeMargin = 6,
    bottomReserved = 6
  }) {
    const sizeFactor = SIDE_SIZE_FACTORS[sideSize] || 1;
    const petFactor = clamp(pet.scale / 220, 0.78, 1.18);
    const gaugeScale = clamp(petFactor * sizeFactor, 0.7, 1.32);
    const base = VARIANT_BASE_SIZE[variant] || VARIANT_BASE_SIZE.arc;
    const widget = {
      width: Math.round(base.width * gaugeScale),
      height: Math.round(base.height * gaugeScale),
      scale: Number(gaugeScale.toFixed(3))
    };

    const baseGap = SIDE_DISTANCE_GAPS[sideDistance] ?? SIDE_DISTANCE_GAPS.normal;
    const sideGap = Math.round(baseGap * petFactor);
    const leftRoom = pet.x - edgeMargin;
    const rightRoom = viewport.width - (pet.x + pet.scale) - edgeMargin;
    const needed = widget.width + sideGap;
    const deadZone = isDragging ? 44 : 18;

    let side = prevSide === "right" || prevSide === "left"
      ? prevSide
      : (preferredSide === "right" ? "right" : "left");

    if (side === "right" && rightRoom < needed && leftRoom >= needed) {
      side = "left";
    } else if (side === "left" && leftRoom < needed && rightRoom >= needed) {
      side = "right";
    } else if (side === "right" && leftRoom - rightRoom > deadZone) {
      side = "left";
    } else if (side === "left" && rightRoom - leftRoom > deadZone) {
      side = "right";
    } else if (Math.abs(leftRoom - rightRoom) <= deadZone && (preferredSide === "left" || preferredSide === "right")) {
      const prefRoom = preferredSide === "right" ? rightRoom : leftRoom;
      const altRoom = preferredSide === "right" ? leftRoom : rightRoom;
      if (prefRoom >= needed || prefRoom >= altRoom - 4) {
        side = preferredSide;
      }
    }

    const chosenRoom = side === "right" ? rightRoom : leftRoom;
    const maxY = Math.max(edgeMargin, viewport.height - widget.height - edgeMargin - bottomReserved);
    const preferredY = clamp(pet.y + pet.scale * 0.22, edgeMargin, maxY);

    let x;
    let y = preferredY;
    let layoutMode = "side-normal";

    if (chosenRoom >= widget.width + sideGap) {
      layoutMode = "side-normal";
      x = side === "right"
        ? pet.x + pet.scale + sideGap
        : pet.x - sideGap - widget.width;
    } else if (chosenRoom >= widget.width + 2) {
      layoutMode = "side-tucked";
      x = side === "right"
        ? viewport.width - edgeMargin - widget.width
        : edgeMargin;
    } else {
      layoutMode = "corner-avoid";
      x = side === "right"
        ? viewport.width - edgeMargin - widget.width
        : edgeMargin;
      if (pet.y >= widget.height * 0.56 + edgeMargin) {
        y = Math.max(edgeMargin, pet.y - widget.height * 0.45);
      } else {
        y = clamp(pet.y + pet.scale - widget.height, edgeMargin, maxY);
      }
    }

    x = clamp(Math.round(x), edgeMargin, Math.max(edgeMargin, viewport.width - widget.width - edgeMargin));
    y = clamp(Math.round(y), edgeMargin, maxY);

    return {
      side,
      x,
      y,
      widget,
      layoutMode,
      leftRoom: Math.round(leftRoom),
      rightRoom: Math.round(rightRoom)
    };
  }

  function paletteStops(level) {
    if (level === "critical") return ["var(--sq-tier-crit-1)", "var(--sq-tier-crit-2)", "var(--sq-tier-crit-2)"];
    if (level === "low") return ["var(--sq-tier-low-1)", "var(--sq-tier-low-2)", "var(--sq-tier-low-2)"];
    return ["var(--sq-grad-start)", "var(--sq-grad-mid)", "var(--sq-grad-end)"];
  }

  function createOrchestratorDialInner() {
    return `
      <circle r="8.5" fill="var(--sq-glass-bg)" stroke="#a78bfa" stroke-width="1"/>
      <circle r="6.5" fill="none" stroke="#ce65b5" stroke-opacity="0.55" stroke-width="0.7"/>
      <path d="M0 -8.5V-7.1 M8.5 0H7.1 M0 8.5V7.1 M-8.5 0H-7.1" stroke="#eee5ff" stroke-width="1.1" stroke-linecap="round"/>
      <path d="M-4.1 -4.6H4.1L1.15 0 4.1 4.6H-4.1L-1.15 0Z" fill="#ce65b5" stroke="#e8c0e3" stroke-width="0.5" stroke-linejoin="round"/>`;
  }

  function createStarGem() {
    return `<path class="star-body" d="M0 -8.6Q2.5 -2.5 8.6 0 2.5 2.5 0 8.6-2.5 2.5-8.6 0-2.5-2.5 0-8.6Z" fill="#fff" stroke="#a78bfa" stroke-width="1.1" stroke-linejoin="round"/>`;
  }

  function createInlineOrchestratorSvg() {
    return `<svg viewBox="-10.5 -10.5 21 21" width="15" height="15" aria-hidden="true">${createOrchestratorDialInner()}</svg>`;
  }

  function createProgressStar(className) {
    return `<path class="${className}" d="M0 -4.3Q1.25 -1.25 4.3 0 1.25 1.25 0 4.3-1.25 1.25-4.3 0-1.25-1.25 0-4.3Z" fill="#fff" stroke="#a78bfa" stroke-width="0.9" stroke-linejoin="round" opacity="0"/>`;
  }

  function createGaugeMarkup(variant, uid) {
    if (variant === "ring") {
      return `
        <div class="gauge-root gauge-ring-wrap" data-variant="ring">
          <svg class="gauge-svg" viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true">
            <defs>
              <linearGradient id="${uid}-ring-g5" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
                <stop offset="0%" class="g5-s0" stop-color="var(--sq-grad-start)"/>
                <stop offset="55%" class="g5-s1" stop-color="var(--sq-grad-mid)"/>
                <stop offset="100%" class="g5-s2" stop-color="var(--sq-grad-end)"/>
              </linearGradient>
              <linearGradient id="${uid}-ring-g1" x1="16" y1="16" x2="48" y2="48" gradientUnits="userSpaceOnUse">
                <stop offset="0%" class="g1-s0" stop-color="var(--sq-grad-end)"/>
                <stop offset="100%" class="g1-s1" stop-color="var(--sq-grad-start)"/>
              </linearGradient>
              <pattern id="${uid}-stripe" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                <rect width="3" height="6" fill="rgba(182, 150, 238, 0.45)"/>
              </pattern>
            </defs>
            <circle class="gauge-critical-halo" cx="32" cy="32" r="29" fill="none" stroke="var(--sq-tier-crit-2)" stroke-width="2" opacity="0"/>
            <circle cx="32" cy="32" r="28" fill="var(--sq-glass-bg)" stroke="var(--sq-glass-border)" stroke-width="1.4"/>
            <circle cx="32" cy="32" r="24" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="5"/>
            <circle class="gauge-ring-stripe" cx="32" cy="32" r="24" fill="none" stroke="url(#${uid}-stripe)" stroke-width="5" opacity="0"/>
            <circle class="gauge-ring-ghost" cx="32" cy="32" r="24" fill="none" stroke="#fff3d6" stroke-opacity="0.45" stroke-width="5" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" transform="rotate(-90 32 32)"/>
            <circle class="gauge-ring-fill" cx="32" cy="32" r="24" fill="none" stroke="url(#${uid}-ring-g5)" stroke-width="5" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" transform="rotate(-90 32 32)"/>
            <circle cx="32" cy="32" r="16.2" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="3"/>
            <circle class="gauge-ring-fill-1w" cx="32" cy="32" r="16.2" fill="none" stroke="url(#${uid}-ring-g1)" stroke-width="3" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" transform="rotate(-90 32 32)"/>
            ${createProgressStar("gauge-ring-tip")}
            <g class="gauge-star-gem">
              <g transform="translate(32 32)">${createStarGem()}</g>
              <g class="orch-body" transform="translate(32 32)">${createOrchestratorDialInner()}</g>
            </g>
            <g class="gauge-status-pip" opacity="0">
              <rect x="44" y="4" width="16" height="14" rx="7" fill="#23183d" stroke="var(--sq-status-color, var(--sq-accent-soft))" stroke-width="1.1"/>
              <text class="gauge-status-glyph" x="52" y="13.8" text-anchor="middle" font-size="9.5" font-weight="800" fill="var(--sq-status-color, var(--sq-accent-soft))">!</text>
            </g>
          </svg>
        </div>`;
    }

    if (variant === "bar") {
      return `
        <div class="gauge-root gauge-bar-wrap" data-variant="bar">
          <svg class="gauge-svg" viewBox="0 0 22 100" width="100%" height="100%" aria-hidden="true">
            <defs>
              <linearGradient id="${uid}-bar-g5" x1="0" y1="92" x2="0" y2="6" gradientUnits="userSpaceOnUse">
                <stop offset="0%" class="g5-s0" stop-color="var(--sq-grad-start)"/>
                <stop offset="55%" class="g5-s1" stop-color="var(--sq-grad-mid)"/>
                <stop offset="100%" class="g5-s2" stop-color="var(--sq-grad-end)"/>
              </linearGradient>
              <linearGradient id="${uid}-bar-g1" x1="0" y1="92" x2="0" y2="6" gradientUnits="userSpaceOnUse">
                <stop offset="0%" class="g1-s0" stop-color="var(--sq-grad-end)"/>
                <stop offset="100%" class="g1-s1" stop-color="var(--sq-grad-start)"/>
              </linearGradient>
              <pattern id="${uid}-bar-stripe" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                <rect width="3" height="6" fill="rgba(182,150,238,0.45)"/>
              </pattern>
              <clipPath id="${uid}-bar-clip5"><rect x="5" y="6" width="6" height="86" rx="3"/></clipPath>
              <clipPath id="${uid}-bar-clip1"><rect x="13" y="6" width="3.5" height="86" rx="1.75"/></clipPath>
            </defs>
            <rect class="gauge-critical-halo" x="1" y="1" width="20" height="96" rx="9" fill="none" stroke="var(--sq-tier-crit-2)" stroke-width="1.3" opacity="0"/>
            <rect x="2" y="2" width="18" height="94" rx="8" fill="var(--sq-glass-bg)" stroke="var(--sq-glass-border)" stroke-width="1"/>
            <rect x="5" y="6" width="6" height="86" rx="3" fill="var(--sq-rim)" fill-opacity="0.65"/>
            <rect x="13" y="6" width="3.5" height="86" rx="1.75" fill="var(--sq-rim)" fill-opacity="0.65"/>
            <rect class="gauge-bar-stripe" x="5" y="6" width="6" height="86" rx="3" fill="url(#${uid}-bar-stripe)" opacity="0"/>
            <g clip-path="url(#${uid}-bar-clip5)">
              <rect class="gauge-bar-ghost" x="5" y="6" width="6" height="86" rx="3" fill="#fff3d6" fill-opacity="0.45"/>
              <rect class="gauge-bar-fill" x="5" y="6" width="6" height="86" rx="3" fill="url(#${uid}-bar-g5)"/>
            </g>
            <g clip-path="url(#${uid}-bar-clip1)">
              <rect class="gauge-bar-fill-1w" x="13" y="6" width="3.5" height="86" rx="1.75" fill="url(#${uid}-bar-g1)"/>
            </g>
            <path d="M2.6 27.5H3.7M2.6 49H3.7M2.6 70.5H3.7M18 27.5H19.2M18 49H19.2M18 70.5H19.2" stroke="var(--sq-accent-soft)" stroke-opacity="0.6" stroke-width="0.6" stroke-linecap="round"/>
            <g class="gauge-status-pip" opacity="0">
              <rect x="3" y="84" width="16" height="13" rx="6.5" fill="#23183d" stroke="var(--sq-status-color, var(--sq-accent-soft))" stroke-width="1.1"/>
              <text class="gauge-status-glyph" x="11" y="93.3" text-anchor="middle" font-size="9" font-weight="800" fill="var(--sq-status-color, var(--sq-accent-soft))">!</text>
            </g>
          </svg>
        </div>`;
    }

    return `
      <div class="gauge-root gauge-arc-wrap" data-variant="arc" data-side="left">
        <svg class="gauge-svg" viewBox="0 0 44 104" width="100%" height="100%" aria-hidden="true">
          <defs>
            <linearGradient id="${uid}-arc-g5" x1="12" y1="92" x2="28" y2="16" gradientUnits="userSpaceOnUse">
              <stop offset="0%" class="g5-s0" stop-color="var(--sq-grad-start)"/>
              <stop offset="55%" class="g5-s1" stop-color="var(--sq-grad-mid)"/>
              <stop offset="100%" class="g5-s2" stop-color="var(--sq-grad-end)"/>
            </linearGradient>
            <linearGradient id="${uid}-arc-g1" x1="8" y1="84" x2="18" y2="26" gradientUnits="userSpaceOnUse">
              <stop offset="0%" class="g1-s0" stop-color="var(--sq-grad-end)"/>
              <stop offset="100%" class="g1-s1" stop-color="var(--sq-grad-start)"/>
            </linearGradient>
            <pattern id="${uid}-arc-stripe" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <rect width="3" height="6" fill="rgba(182, 150, 238, 0.48)"/>
            </pattern>
          </defs>
          <g class="gauge-arc-mirror">
            <path class="gauge-critical-halo" d="M 12 94 Q 37 54 12 16" fill="none" stroke="var(--sq-tier-crit-2)" stroke-width="16.5" stroke-linecap="round" opacity="0"/>
            <path d="M 11 94 Q 36 54 11 16" fill="none" stroke="var(--sq-glass-border)" stroke-width="13.5" stroke-linecap="round"/>
            <path d="M 11 94 Q 36 54 11 16" fill="none" stroke="var(--sq-glass-bg)" stroke-width="11" stroke-linecap="round"/>
            <path class="gauge-arc-track5" d="M 13 92 Q 35 54 13 18" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="5.2" stroke-linecap="round"/>
            <path class="gauge-arc-stripe" d="M 13 92 Q 35 54 13 18" fill="none" stroke="url(#${uid}-arc-stripe)" stroke-width="5.2" stroke-linecap="round" opacity="0"/>
            <path class="gauge-arc-ghost" d="M 13 92 Q 35 54 13 18" fill="none" stroke="#fff3d6" stroke-opacity="0.46" stroke-width="5.2" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
            <path class="gauge-arc-fill" d="M 13 92 Q 35 54 13 18" fill="none" stroke="url(#${uid}-arc-g5)" stroke-width="5.2" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
            <path d="M 8 83 Q 22 54 8 27" fill="none" stroke="rgba(255,255,255,0.11)" stroke-width="2.6" stroke-linecap="round"/>
            <path class="gauge-arc-fill-1w" d="M 8 83 Q 22 54 8 27" fill="none" stroke="url(#${uid}-arc-g1)" stroke-width="2.6" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
            ${createProgressStar("gauge-arc-tip")}
            <g class="gauge-star-gem">
              <g transform="translate(12 14.5) scale(0.98)">${createStarGem()}</g>
              <g class="orch-body" transform="translate(12 14.5) scale(0.98)">${createOrchestratorDialInner()}</g>
            </g>
          </g>
          <g class="gauge-status-pip" opacity="0">
            <rect x="14" y="84" width="16" height="14" rx="7" fill="#23183d" stroke="var(--sq-status-color, var(--sq-accent-soft))" stroke-width="1.1"/>
            <text class="gauge-status-glyph" x="22" y="93.8" text-anchor="middle" font-size="9.5" font-weight="800" fill="var(--sq-status-color, var(--sq-accent-soft))">!</text>
          </g>
        </svg>
      </div>`;
  }

  function updateGaugeMount(mountEl, variant, uid, data) {
    let rootEl = mountEl.querySelector(".gauge-root");
    if (mountEl.dataset.mountedVariant !== variant || !rootEl) {
      mountEl.dataset.mountedVariant = variant;
      mountEl.innerHTML = createGaugeMarkup(variant, uid);
      rootEl = mountEl.querySelector(".gauge-root");
    }
    if (!rootEl) return;

    const { fiveHour, weekly, ghost5h, quotaMode, side, draining, surging, orchestrator } = data;
    const disp5 = toDisplayPercent(fiveHour, quotaMode);
    const disp1 = toDisplayPercent(weekly, quotaMode);
    const dispG5 = toDisplayPercent(ghost5h, quotaMode);

    const known5h = disp5 !== null;
    const known1w = disp1 !== null;
    const l5 = levelForPercent(fiveHour);
    const l1 = levelForPercent(weekly);
    const worst = worstLevel(fiveHour, weekly);

    rootEl.dataset.side = side || "left";
    rootEl.dataset.quotaMode = quotaMode || "remaining";
    rootEl.dataset.surging = String(Boolean(surging));
    rootEl.dataset.orchestrator = String(Boolean(orchestrator));
    rootEl.dataset.level = worst;
    rootEl.dataset.critical = String(worst === "critical");
    rootEl.dataset.normal = String(worst === "normal");

    const stops5 = paletteStops(l5);
    rootEl.querySelector(".g5-s0")?.setAttribute("stop-color", stops5[0]);
    rootEl.querySelector(".g5-s1")?.setAttribute("stop-color", stops5[1]);
    rootEl.querySelector(".g5-s2")?.setAttribute("stop-color", stops5[2]);

    const stops1 = l1 === "critical"
      ? ["var(--sq-tier-crit-1)", "var(--sq-tier-crit-2)"]
      : l1 === "low"
        ? ["var(--sq-tier-low-1)", "var(--sq-tier-low-2)"]
        : ["var(--sq-grad-end)", "var(--sq-grad-start)"];
    rootEl.querySelector(".g1-s0")?.setAttribute("stop-color", stops1[0]);
    rootEl.querySelector(".g1-s1")?.setAttribute("stop-color", stops1[1]);

    const pip = rootEl.querySelector(".gauge-status-pip");
    const glyph = rootEl.querySelector(".gauge-status-glyph");
    if (pip && glyph) {
      if (worst === "critical" || worst === "low") {
        pip.setAttribute("opacity", "1");
        glyph.textContent = !isUsedMode(quotaMode) && (fiveHour === 0 || weekly === 0) ? "0" : "!";
      } else if (l5 === "unknown") {
        pip.setAttribute("opacity", "1");
        glyph.textContent = "—";
      } else {
        pip.setAttribute("opacity", "0");
      }
    }

    const p5 = known5h ? clamp(disp5, 0, 100) : 0;
    const p1 = known1w ? clamp(disp1, 0, 100) : 0;
    const g5 = dispG5 !== null ? clamp(dispG5, 0, 100) : p5;

    if (variant === "ring") {
      const fill5 = rootEl.querySelector(".gauge-ring-fill");
      const ghostEl = rootEl.querySelector(".gauge-ring-ghost");
      const fill1 = rootEl.querySelector(".gauge-ring-fill-1w");
      const stripe = rootEl.querySelector(".gauge-ring-stripe");
      const tip = rootEl.querySelector(".gauge-ring-tip");
      stripe?.setAttribute("opacity", known5h ? "0" : "1");
      if (fill5) fill5.style.strokeDashoffset = String(100 - p5);
      if (ghostEl) {
        ghostEl.style.transitionDelay = draining ? "90ms" : "0ms";
        ghostEl.style.strokeDashoffset = String(100 - (known5h ? g5 : 0));
      }
      if (fill1) fill1.style.strokeDashoffset = String(100 - p1);
      if (tip) {
        if (!known5h || p5 <= 1) {
          tip.setAttribute("opacity", "0");
        } else {
          const angle = (-90 + (p5 / 100) * 360) * (Math.PI / 180);
          tip.setAttribute("transform", `translate(${(32 + Math.cos(angle) * 24).toFixed(2)} ${(32 + Math.sin(angle) * 24).toFixed(2)})`);
          tip.setAttribute("opacity", "1");
        }
      }
    } else if (variant === "bar") {
      const fill5 = rootEl.querySelector(".gauge-bar-fill");
      const ghostEl = rootEl.querySelector(".gauge-bar-ghost");
      const fill1 = rootEl.querySelector(".gauge-bar-fill-1w");
      const stripe = rootEl.querySelector(".gauge-bar-stripe");
      stripe?.setAttribute("opacity", known5h ? "0" : "1");
      if (fill5) fill5.style.transform = `scaleY(${(p5 / 100).toFixed(3)})`;
      if (ghostEl) {
        ghostEl.style.transitionDelay = draining ? "90ms" : "0ms";
        ghostEl.style.transform = `scaleY(${((known5h ? g5 : 0) / 100).toFixed(3)})`;
      }
      if (fill1) {
        fill1.style.transformBox = "fill-box";
        fill1.style.transformOrigin = "bottom center";
        fill1.style.transition = "transform 160ms ease-out";
        fill1.style.transform = `scaleY(${(p1 / 100).toFixed(3)})`;
      }
    } else {
      const mirrorGroup = rootEl.querySelector(".gauge-arc-mirror");
      if (mirrorGroup) {
        mirrorGroup.setAttribute("transform", side === "left" ? "translate(44 0) scale(-1 1)" : "");
      }
      const pipGroup = rootEl.querySelector(".gauge-status-pip");
      if (pipGroup) {
        pipGroup.setAttribute("transform", side === "left" ? "translate(-10 0)" : "");
      }
      const fill5 = rootEl.querySelector(".gauge-arc-fill");
      const ghostEl = rootEl.querySelector(".gauge-arc-ghost");
      const fill1 = rootEl.querySelector(".gauge-arc-fill-1w");
      const stripe = rootEl.querySelector(".gauge-arc-stripe");
      const tip = rootEl.querySelector(".gauge-arc-tip");
      stripe?.setAttribute("opacity", known5h ? "0" : "1");
      if (fill5) fill5.style.strokeDashoffset = String(100 - p5);
      if (ghostEl) {
        ghostEl.style.transitionDelay = draining ? "90ms" : "0ms";
        ghostEl.style.strokeDashoffset = String(100 - (known5h ? g5 : 0));
      }
      if (fill1) fill1.style.strokeDashoffset = String(100 - p1);
      if (tip && fill5 && typeof fill5.getTotalLength === "function") {
        if (!known5h || p5 <= 1) {
          tip.setAttribute("opacity", "0");
        } else {
          const total = fill5.getTotalLength();
          const pt = fill5.getPointAtLength(total * (p5 / 100));
          tip.setAttribute("transform", `translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)})`);
          tip.setAttribute("opacity", "1");
        }
      }
    }
  }

  // Keep the settings preview and the pet's real hover content identical.
  function createQuotaTooltip() {
    const tooltip = document.createElement("div");
    tooltip.id = "side-widget-tooltip";
    tooltip.className = "quota-tooltip";
    tooltip.setAttribute("role", "tooltip");
    tooltip.hidden = true;
    tooltip.dataset.open = "false";
    tooltip.innerHTML = `
      <div class="quota-tooltip__head">
        <strong class="quota-tooltip__model" id="sq-tip-model" data-orchestrator="false">
          <span class="orch-inline-badge" id="sq-tip-orch" title="编排器模式 (Orchestrator)" aria-label="编排器模式" hidden>${createInlineOrchestratorSvg()}</span>
          <span class="quota-tooltip__model-text" id="sq-tip-model-text">Antigravity</span>
        </strong>
        <span class="quota-tooltip__badge" id="sq-tip-badge">AGY · 剩余</span>
      </div>
      <div class="quota-tooltip__rows">
        <div class="quota-tooltip__row" id="sq-tip-row-5h" data-level="unknown">
          <div class="quota-tooltip__row-top">
            <span class="quota-tooltip__window" id="sq-tip-window-5h">5 小时剩余</span>
            <strong class="quota-tooltip__pct" id="sq-tip-pct-5h">—</strong>
          </div>
          <div class="quota-tooltip__bar"><span class="quota-tooltip__fill" id="sq-tip-fill-5h"></span></div>
          <div class="quota-tooltip__reset" id="sq-tip-reset-5h">—</div>
        </div>
        <div class="quota-tooltip__row" id="sq-tip-row-1w" data-level="unknown">
          <div class="quota-tooltip__row-top">
            <span class="quota-tooltip__window" id="sq-tip-window-1w">1 周剩余</span>
            <strong class="quota-tooltip__pct" id="sq-tip-pct-1w">—</strong>
          </div>
          <div class="quota-tooltip__bar"><span class="quota-tooltip__fill" id="sq-tip-fill-1w"></span></div>
          <div class="quota-tooltip__reset" id="sq-tip-reset-1w">—</div>
        </div>
      </div>
      <div class="quota-tooltip__foot" id="sq-tip-foot">点击耐力条展开气泡 · Esc 关闭</div>`;
    return tooltip;
  }

  function renderQuotaTooltip(tooltip, metrics, quotaMode) {
    const used = isUsedMode(quotaMode);
    const $ = (id) => tooltip.querySelector(`#${id}`);
    const modelHead = $("sq-tip-model");
    const orchBadge = $("sq-tip-orch");
    const modelText = $("sq-tip-model-text");
    const isOrch = Boolean(metrics.modelOrchestrator ?? metrics.orchestrator);
    if (modelHead) {
      modelHead.dataset.orchestrator = String(isOrch);
      modelHead.title = isOrch ? `编排器模式 · ${metrics.modelLabel}` : metrics.modelLabel;
    }
    if (orchBadge) orchBadge.hidden = !isOrch;
    if (modelText) modelText.textContent = metrics.modelLabel;
    $("sq-tip-badge").textContent = metrics.sourceBadge;
    $("sq-tip-window-5h").textContent = used ? "5 小时已用" : "5 小时剩余";
    $("sq-tip-window-1w").textContent = used ? "1 周已用" : "1 周剩余";

    for (const [suffix, val, reset] of [
      ["5h", metrics.fiveHour, metrics.fiveHourReset],
      ["1w", metrics.weekly, metrics.weeklyReset]
    ]) {
      const disp = toDisplayPercent(val, quotaMode);
      const known = disp !== null;
      const lvl = levelForPercent(val);
      const row = $(`sq-tip-row-${suffix}`);
      if (row) row.dataset.level = lvl;
      $(`sq-tip-pct-${suffix}`).textContent = formatPctText(disp);
      $(`sq-tip-fill-${suffix}`).style.width = known ? `${disp}%` : "0%";
      const hint = $(`sq-tip-reset-${suffix}`);
      hint.textContent = reset;
      hint.title = reset;
    }
  }

  // Anchor to the facing edge. When space is limited, scroll inside the card
  // rather than covering the trigger or moving it when the ledger arrives.
  function computeTooltipPlacement(viewport, placement, width) {
    const gap = 4, margin = 8;
    const { x, y, widget, side } = placement;
    const left = x - gap - width, right = x + widget.width + gap;
    const above = y - gap, below = y + widget.height + gap;
    const h = viewport.height, w = viewport.width;
    if ((side === "left" && left >= margin) || (side === "right" && right + width <= w - margin)) {
      return { side, x: side === "left" ? left : right, anchor: y + widget.height / 2, room: h - 2 * margin };
    }
    const tx = clamp(x + (widget.width - width) / 2, margin, Math.max(margin, w - width - margin));
    const top = above >= h - below;
    return {
      x: tx, side: top ? "top" : "bottom", anchor: top ? h - above : below,
      room: Math.max(0, (top ? above : h - below) - margin)
    };
  }

  class SideQuotaController {
    constructor({ container, mascot, miniDockTrigger = null, miniDockHost = null, onOpenQuota, createView }) {
      this.createView = createView;
      this.container = container;
      this.mascot = mascot;
      this.miniDockTrigger = miniDockTrigger;
      this.miniDockHost = miniDockHost || miniDockTrigger;
      this.onOpenQuota = onOpenQuota;
      this.prevSide = null;
      this.lastPlacement = null;
      this.prevFiveHour = null;
      this.prevSourceKey = "";
      this.ghost5h = null;
      this.draining = false;
      this.surging = false;
      this.ghostTimer = 0;
      this.tipHoverTrigger = false;
      this.tipHoverBox = false;
      this.tipFocused = false;
      this.tipPinned = false;
      this.tipSuppressedByEsc = false;
      this.tipOpen = false;
      this.tipHideTimer = 0;
      this.tipLeaveTimer = 0;
      this.recentPointerDownAt = 0;
      this.lastState = null;

      this._buildDom();
      this._bindEvents();
    }

    _buildDom() {
      const slot = document.createElement("aside");
      slot.id = "side-widget-slot";
      slot.className = "side-widget-slot";
      slot.dataset.suppressed = "true";
      slot.dataset.side = "left";
      slot.dataset.flipAnimate = "false";
      slot.setAttribute("aria-label", "额度耐力挂件");

      const shell = document.createElement("div");
      shell.className = "side-widget-shell";

      const trigger = document.createElement("button");
      trigger.id = "side-widget-trigger";
      trigger.type = "button";
      trigger.className = "side-widget-trigger";
      trigger.setAttribute("aria-describedby", "side-widget-tooltip");
      trigger.setAttribute("aria-label", "查看额度耐力");

      const visual = document.createElement("div");
      visual.id = "side-widget-visual";
      visual.className = "side-widget-visual";
      trigger.appendChild(visual);
      shell.appendChild(trigger);
      slot.appendChild(shell);

      const tooltip = createQuotaTooltip();

      this.container.appendChild(slot);
      this.container.appendChild(tooltip);

      this.slot = slot;
      this.trigger = trigger;
      this.visual = visual;
      this.tooltip = tooltip;
    }

    _syncHoverVisual() {
      if (this.trigger) {
        this.trigger.dataset.hovered = String(Boolean(this.tipHoverTrigger));
      }
    }

    _scheduleTooltipLeave(source = "both") {
      clearTimeout(this.tipLeaveTimer);
      if (source === "trigger" || source === "both") {
        this.trigger.dataset.hovered = "false";
      }
      this.tipLeaveTimer = setTimeout(() => {
        this.tipLeaveTimer = 0;
        if (source === "trigger") this.tipHoverTrigger = false;
        else if (source === "box") this.tipHoverBox = false;
        else {
          this.tipHoverTrigger = false;
          this.tipHoverBox = false;
        }
        this._syncHoverVisual();
        this.syncTooltipVisibility();
      }, 120);
    }

    handleExternalLeave(immediate = false) {
      if (this.trigger) this.trigger.dataset.hovered = "false";
      if (this.tipFocused && this.trigger && !this.trigger.matches(":focus-visible")) {
        this.tipFocused = false;
      }
      if (!this.tipHoverTrigger && !this.tipHoverBox && !this.tipOpen) return;
      if (immediate) {
        clearTimeout(this.tipLeaveTimer);
        this.tipLeaveTimer = 0;
        this.tipHoverTrigger = false;
        this.tipHoverBox = false;
        this._syncHoverVisual();
        this.syncTooltipVisibility(true);
        return;
      }
      if (!this.tipLeaveTimer) this._scheduleTooltipLeave("both");
    }

    _activeTrigger() {
      return this.lastState?.miniDock && this.miniDockTrigger ? this.miniDockTrigger : this.trigger;
    }

    handleExternalHoverCheck(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const el = document.elementFromPoint(x, y);
      const activeTrigger = this._activeTrigger();
      const overTrigger = Boolean(el && activeTrigger && activeTrigger.contains(el));
      const overBox = Boolean(el && this.tooltip.contains(el));
      if (!overTrigger && !overBox) {
        this.tipSuppressedByEsc = false;
        if (this.tipHoverTrigger || this.tipHoverBox || (this.tipOpen && !this.tipPinned)) {
          this.handleExternalLeave(false);
        }
        return;
      }
      clearTimeout(this.tipLeaveTimer);
      this.tipLeaveTimer = 0;
      if (overTrigger && this.tipSuppressedByEsc) return;
      this.tipHoverTrigger = overTrigger;
      this.tipHoverBox = overBox;
      this._syncHoverVisual();
      this.syncTooltipVisibility();
    }

    toggleMiniTooltip() {
      const s = this.lastState;
      if (!s || !s.miniDock || s.dragging || s.clickThrough) return;
      clearTimeout(this.tipLeaveTimer);
      this.tipLeaveTimer = 0;
      this.tipSuppressedByEsc = false;
      if (this.tipPinned) {
        this.tipPinned = false;
        this.tipHoverTrigger = false;
        this.tipHoverBox = false;
        this.syncTooltipVisibility(true);
      } else {
        this.tipPinned = true;
        this.syncTooltipVisibility();
      }
    }

    _bindEvents() {
      this.trigger.addEventListener("pointerdown", () => {
        this.recentPointerDownAt = Date.now();
      });
      this.trigger.addEventListener("pointerenter", (event) => {
        if (event.pointerType === "touch") return;
        clearTimeout(this.tipLeaveTimer);
        this.tipLeaveTimer = 0;
        this.tipHoverTrigger = true;
        this.tipHoverBox = false;
        this.tipSuppressedByEsc = false;
        this._syncHoverVisual();
        this.syncTooltipVisibility();
      });
      this.trigger.addEventListener("pointermove", (event) => {
        if (event.pointerType === "touch" || this.tipHoverTrigger || this.tipSuppressedByEsc) return;
        const s = this.lastState;
        if (!s || s.suppressed || s.dragging || s.clickThrough) return;
        clearTimeout(this.tipLeaveTimer);
        this.tipLeaveTimer = 0;
        this.tipHoverTrigger = true;
        this.tipHoverBox = false;
        this.tipSuppressedByEsc = false;
        this._syncHoverVisual();
        this.syncTooltipVisibility();
      });
      this.trigger.addEventListener("pointerleave", () => {
        this.tipSuppressedByEsc = false;
        this._scheduleTooltipLeave("trigger");
      });
      this.tooltip.addEventListener("pointerenter", () => {
        clearTimeout(this.tipLeaveTimer);
        this.tipLeaveTimer = 0;
        this.tipHoverTrigger = false;
        this.tipHoverBox = true;
        this._syncHoverVisual();
        this.syncTooltipVisibility();
      });
      this.tooltip.addEventListener("pointermove", () => {
        if (this.tipHoverBox || !this.tipOpen) return;
        clearTimeout(this.tipLeaveTimer);
        this.tipLeaveTimer = 0;
        this.tipHoverTrigger = false;
        this.tipHoverBox = true;
        this._syncHoverVisual();
        this.syncTooltipVisibility();
      });
      this.tooltip.addEventListener("pointerleave", () => {
        this._scheduleTooltipLeave("both");
      });
      if (this.miniDockTrigger) {
        this.miniDockTrigger.addEventListener("pointerenter", (event) => {
          if (event.pointerType === "touch") return;
          const s = this.lastState;
          if (!s || !s.miniDock || s.dragging || s.clickThrough) return;
          clearTimeout(this.tipLeaveTimer);
          this.tipLeaveTimer = 0;
          this.tipHoverTrigger = true;
          this.tipHoverBox = false;
          this.tipSuppressedByEsc = false;
          this.syncTooltipVisibility();
        });
        this.miniDockTrigger.addEventListener("pointerleave", () => {
          if (!this.lastState?.miniDock) return;
          this.tipSuppressedByEsc = false;
          this._scheduleTooltipLeave("trigger");
        });
        this.miniDockTrigger.addEventListener("focusin", () => {
          if (!this.lastState?.miniDock || !this.miniDockTrigger.matches(":focus-visible")) return;
          this.tipFocused = true;
          this.tipSuppressedByEsc = false;
          this.syncTooltipVisibility();
        });
        this.miniDockTrigger.addEventListener("focusout", () => {
          if (!this.lastState?.miniDock) return;
          this.tipFocused = false;
          this.tipSuppressedByEsc = false;
          this.syncTooltipVisibility();
        });
      }
      document.addEventListener("pointermove", (event) => {
        if (!this.tipHoverTrigger && !this.tipHoverBox) return;
        const el = Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
          ? document.elementFromPoint(event.clientX, event.clientY)
          : event.target;
        const activeTrigger = this._activeTrigger();
        const overTrigger = Boolean(el && activeTrigger && activeTrigger.contains(el));
        const overBox = Boolean(el && this.tooltip.contains(el));
        if (!overTrigger && this.tipHoverTrigger) {
          this.trigger.dataset.hovered = "false";
        }
        if (overTrigger || overBox) return;
        if (el?.closest?.("#bubble, .widget-tools") || (!this.lastState?.detailed && el?.closest?.("#motion"))) {
          clearTimeout(this.tipLeaveTimer);
          this.tipLeaveTimer = 0;
          this.tipHoverTrigger = false;
          this.tipHoverBox = false;
          this._syncHoverVisual();
          this.syncTooltipVisibility();
          return;
        }
        if (!this.tipLeaveTimer) this._scheduleTooltipLeave("both");
      });
      document.addEventListener("mouseleave", () => {
        this.handleExternalLeave();
      });
      window.addEventListener("blur", () => {
        this.tipFocused = false;
        this.handleExternalLeave(true);
      });
      this.trigger.addEventListener("focusin", () => {
        if (Date.now() - this.recentPointerDownAt < 400 && !this.trigger.matches(":focus-visible")) {
          return;
        }
        this.tipFocused = true;
        this.tipSuppressedByEsc = false;
        this.syncTooltipVisibility();
      });
      this.trigger.addEventListener("focusout", () => {
        this.tipFocused = false;
        this.tipSuppressedByEsc = false;
        this.syncTooltipVisibility();
      });
      this.trigger.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!this.lastState || this.lastState.suppressed || this.lastState.dragging || this.lastState.clickThrough) return;
        this.tipFocused = false;
        this.dismissTooltip(true, true);
        if (typeof this.onOpenQuota === "function") {
          this.onOpenQuota(this.lastState.metrics.source);
        }
      });
      window.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && this.tipOpen) {
          this.dismissTooltip(true);
        }
      });
      window.addEventListener("resize", () => this.refreshLayout());
    }

    dismissTooltip(suppressedByEsc = false, immediate = false) {
      clearTimeout(this.tipLeaveTimer);
      this.tipLeaveTimer = 0;
      this.tipFocused = false;
      this.tipPinned = false;
      if (suppressedByEsc) this.tipSuppressedByEsc = true;
      this.tipHoverTrigger = false;
      this.tipHoverBox = false;
      this._syncHoverVisual();
      this.syncTooltipVisibility(immediate);
    }

    _positionTooltip() {
      if (this.tooltip.hidden) return;
      let anchorPlacement = this.lastPlacement;
      if (this.lastState?.miniDock && this.miniDockHost) {
        const rect = this.miniDockHost.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          anchorPlacement = {
            x: rect.left,
            y: rect.top,
            side: rect.left > window.innerWidth / 2 ? "right" : "left",
            widget: { width: rect.width, height: rect.height, scale: 1 }
          };
        }
      }
      if (!anchorPlacement) return;
      const el = this.tooltip;
      const p = computeTooltipPlacement(
        { width: window.innerWidth, height: window.innerHeight },
        anchorPlacement, el.offsetWidth
      );
      el.dataset.tipSide = p.side;
      el.style.maxHeight = Math.floor(p.room) + "px";
      el.style.setProperty("--tip-x", Math.round(p.x) + "px");
      el.style.bottom = p.side === "top" ? Math.round(p.anchor) + "px" : "auto";
      el.style.top = p.side === "top" ? "auto" : p.side === "bottom" ? Math.round(p.anchor) + "px" :
        Math.round(clamp(p.anchor - el.offsetHeight / 2, 8, Math.max(8, window.innerHeight - 8 - el.offsetHeight))) + "px";
    }

    _syncTooltipContent() {
      const state = this.lastState;
      if (!state) return;
      const detailed = state.detailed && (this.tipHoverTrigger || this.tipHoverBox || this.tipPinned);
      if (this.createView) {
        this.view ??= this.createView(this.tooltip);
        this.view.render(this.snapshot, state.metrics, detailed);
      } else {
        renderQuotaTooltip(this.tooltip, state.metrics, state.quotaMode);
      }
    }

    _hideTooltip() {
      this.tooltip.hidden = true;
      this.view?.close();
    }

    syncTooltipVisibility(immediate = false) {
      const state = this.lastState;
      const tipAllowed = state
        ? (state.miniDock ? (!state.dragging && !state.clickThrough && !this.tipSuppressedByEsc && this.snapshot?.visibility?.visible !== false)
          : (!state.suppressed && !state.dragging && !state.clickThrough && !this.tipSuppressedByEsc))
        : false;
      const wantOpen = tipAllowed && (this.tipHoverTrigger || this.tipHoverBox || this.tipFocused || this.tipPinned);

      if (wantOpen === this.tipOpen) {
        if (wantOpen) {
          this._syncTooltipContent();
          this._positionTooltip();
        } else if (immediate || !tipAllowed) {
          clearTimeout(this.tipHideTimer);
          this._hideTooltip();
        }
        return;
      }

      clearTimeout(this.tipHideTimer);
      this.tipOpen = wantOpen;
      if (wantOpen) {
        this._syncTooltipContent();
        this.tooltip.hidden = false;
        this.tooltip.classList.add("interactive");
        this._positionTooltip();
        requestAnimationFrame(() => {
          if (this.tipOpen) this.tooltip.dataset.open = "true";
        });
      } else {
        this.tooltip.dataset.open = "false";
        this.tooltip.classList.remove("interactive");
        const exitMs = (immediate || !tipAllowed || state?.reducedMotion) ? 0 : 160;
        if (exitMs === 0) {
          this._hideTooltip();
        } else {
          this.tipHideTimer = setTimeout(() => {
            if (!this.tipOpen) this._hideTooltip();
          }, exitMs);
        }
      }
    }

    refreshLayout() {
      if (!this.lastState) return;
      const { variant, sideDistance, sideSize, dragging, suppressed, reducedMotion } = this.lastState;
      const petRect = this.mascot.getBoundingClientRect();
      if (!petRect.width || !petRect.height) return;

      const facing = this.mascot.dataset.facing || "right";
      const preferredSide = facing === "left" ? "right" : "left";
      const placement = computeSidePlacement({
        viewport: { width: window.innerWidth, height: window.innerHeight },
        pet: {
          x: petRect.left,
          y: petRect.top,
          scale: Math.round(petRect.width)
        },
        variant,
        prevSide: this.prevSide,
        preferredSide,
        isDragging: dragging,
        sideDistance,
        sideSize
      });

      const sideChanged = this.prevSide && this.prevSide !== placement.side;
      this.prevSide = placement.side;
      this.lastPlacement = placement;

      this.slot.dataset.side = placement.side;
      this.slot.dataset.layoutMode = placement.layoutMode;
      this.slot.dataset.flipAnimate = String(Boolean(sideChanged && !dragging && !reducedMotion && !suppressed));
      this.slot.style.setProperty("--gauge-scale", String(placement.widget.scale));
      this.slot.style.transform = `translate3d(${placement.x}px, ${placement.y}px, 0)`;

      updateGaugeMount(this.visual, variant, "cat-sq", {
        fiveHour: this.lastState.metrics.fiveHour,
        weekly: this.lastState.metrics.weekly,
        ghost5h: this.ghost5h,
        quotaMode: this.lastState.quotaMode,
        side: placement.side,
        draining: this.draining,
        surging: this.surging,
        orchestrator: Boolean(this.lastState.metrics.orchestrator)
      });

      if (this.tipOpen) this._positionTooltip();
    }

    update({ snapshot, mainBubbleVisible, dragging, artReady }) {
      const s = snapshot?.settings || {};
      const enabled = s.sideQuotaEnabled !== false;
      const variant = ["arc", "ring", "bar"].includes(s.sideQuotaVariant) ? s.sideQuotaVariant : "arc";
      const sideDistance = ["compact", "normal", "relaxed"].includes(s.sideQuotaDistance) ? s.sideQuotaDistance : "normal";
      const sideSize = ["sm", "md", "lg"].includes(s.sideQuotaSize) ? s.sideQuotaSize : "md";
      const quotaMode = s.sideQuotaMode === "used" ? "used" : "remaining";
      const reducedMotion = Boolean(s.reducedMotion || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches));
      const clickThrough = Boolean(s.clickThrough);
      const miniDock = s.desktopPresentation === "mini-dock";
      const suppressed = miniDock || !enabled || Boolean(mainBubbleVisible) || !artReady || snapshot?.visibility?.visible === false;

      const theme = snapshot?.dreamSkin?.themePreset;
      if (["violet", "pink", "ocean", "onyx", "nord", "gruvbox", "tokyo", "forest"].includes(theme)) {
        document.body.dataset.theme = theme;
      } else {
        delete document.body.dataset.theme;
      }
      document.body.dataset.reducedMotion = String(Boolean(s.reducedMotion));

      applyGaugeAppearance(this.slot, {
        themePreset: theme || "violet",
        palette: s.sideQuotaPalette || "theme",
        color: s.sideQuotaColor || "",
        style: s.sideQuotaStyle || "glass",
        opacity: s.sideQuotaOpacity ?? 100
      });

      const metrics = resolveSideQuotaMetrics(snapshot);
      const sourceKey = `${metrics.source}:${quotaMode}`;
      if (this.prevSourceKey !== sourceKey) {
        clearTimeout(this.ghostTimer);
        this.prevSourceKey = sourceKey;
        this.prevFiveHour = metrics.fiveHour;
        this.ghost5h = metrics.fiveHour;
        this.draining = false;
        this.surging = false;
      } else if (typeof metrics.fiveHour === "number" && typeof this.prevFiveHour === "number") {
        const delta = metrics.fiveHour - this.prevFiveHour;
        if (delta < 0) {
          this.ghost5h = isUsedMode(quotaMode) ? metrics.fiveHour : this.prevFiveHour;
          this.draining = true;
          this.surging = isUsedMode(quotaMode);
          clearTimeout(this.ghostTimer);
          this.ghostTimer = setTimeout(() => {
            this.ghost5h = metrics.fiveHour;
            this.draining = false;
            this.surging = false;
            this.refreshLayout();
          }, 420);
        } else {
          clearTimeout(this.ghostTimer);
          this.ghost5h = metrics.fiveHour;
          this.draining = false;
          this.surging = false;
        }
        this.prevFiveHour = metrics.fiveHour;
      } else {
        clearTimeout(this.ghostTimer);
        this.prevFiveHour = metrics.fiveHour;
        this.ghost5h = metrics.fiveHour;
        this.draining = false;
        this.surging = false;
      }

      this.slot.hidden = !enabled || !artReady;
      this.slot.dataset.suppressed = String(suppressed);
      this.slot.dataset.dragging = String(Boolean(dragging));
      this.slot.dataset.clickThrough = String(clickThrough);

      const interactiveActive = enabled && artReady && !suppressed && !dragging && !clickThrough;
      const tooltipAllowed = miniDock ? (!dragging && !clickThrough && snapshot?.visibility?.visible !== false) : interactiveActive;
      this.trigger.inert = !interactiveActive;
      this.trigger.tabIndex = interactiveActive ? 0 : -1;
      this.trigger.classList.toggle("interactive", interactiveActive);

      const used = isUsedMode(quotaMode);
      const disp5 = toDisplayPercent(metrics.fiveHour, quotaMode);
      const disp1 = toDisplayPercent(metrics.weekly, quotaMode);
      const metricWord = used ? "已用" : "剩余";
      const orchPrefix = metrics.orchestrator ? "编排器 · " : "";
      this.trigger.setAttribute(
        "aria-label",
        `${orchPrefix}${metrics.sourceBadge}：5小时${metricWord} ${formatPctText(disp5)}，1周${metricWord} ${formatPctText(disp1)}`
      );

      if (!tooltipAllowed && (this.tipOpen || !this.tooltip.hidden)) {
        this.tipFocused = false;
        this.tipPinned = false;
        this.dismissTooltip(false, true);
      }

      this.snapshot = snapshot;
      this.lastState = {
        detailed: s.usagePopup === "detail",
        miniDock,
        variant,
        sideDistance,
        sideSize,
        quotaMode,
        reducedMotion,
        clickThrough,
        dragging: Boolean(dragging),
        suppressed,
        metrics
      };

      if (this.tipOpen) {
        this._syncTooltipContent();
        this._positionTooltip();
      }
      // Skip live gauge repositioning during drag so the gauge fades out cleanly without jumping,
      // then relocates invisibly once dropped before fading back in.
      if (enabled && artReady && !dragging && !miniDock) this.refreshLayout();
    }
  }

  const api = {
    VARIANT_BASE_SIZE,
    SIDE_DISTANCE_GAPS,
    SIDE_SIZE_FACTORS,
    SIDE_PALETTE_PRESETS,
    levelForPercent,
    worstLevel,
    toDisplayPercent,
    formatPctText,
    resolveGaugeAppearance,
    applyGaugeAppearance,
    cleanModelLabel,
    resolveHostQuotaPool,
    resolveSideQuotaMetrics,
    computeSidePlacement,
    computeTooltipPlacement,
    createQuotaTooltip,
    renderQuotaTooltip,
    updateGaugeMount,
    SideQuotaController
  };

  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CatstellaSideQuota = api;
})(typeof window === "object" ? window : globalThis);
