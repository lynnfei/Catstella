(async () => {
  "use strict";
  const $ = id => document.getElementById(id);
  const { tokens, cacheShare, forecast, hourly } = window.CatstellaUsage;
  const side = window.CatstellaSideQuota;
  const { core, event } = window.__TAURI__;
  const invoke = action => core.invoke("usage_panel", { action });
  const html = document.documentElement;
  const fmt = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const time = value => fmt.format(new Date(value));
  const parts = t => "输入 " + tokens(t?.input ?? t?.prompt) + " · 缓存 " + tokens(t?.cache) + " · 输出 " + tokens(t?.output);
  const percent = n => Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) + "%" : "—";
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString() : "—";
  const mode = value => { html.dataset.mode = value === "dark" ? "dark" : "light"; };
  try { mode(localStorage.getItem("catstella_hud_mode")); } catch {}
  window.addEventListener("storage", e => { if (e.key === "catstella_hud_mode") mode(e.newValue); });

  let data, sessionList = [], loadedRevision = -1, pending = false;
  let tab = location.hash === "#quota" ? "quota" : "session";
  let lastPayload = "", trendKey = "", pickedStep = null, pageKey = "";
  const set = (id, value) => {
    if ($(id).textContent !== String(value)) $(id).textContent = value;
  };
  const error = () => set("status", "未能读取，请重新打开");
  const status = () => set("status", data?.sourceOnline ? "本机账本 · 已连接" : "本机账本 · 离线");
  const hostMetrics = source => side.resolveSideQuotaMetrics({
    ...data, settings: { ...data.settings, sideQuotaSource: source }
  });

  function selectStep(steps, index, lock) {
    const step = steps[index];
    if (!step) return;
    if (lock) pickedStep = index === steps.length - 1 ? null : step.index;
    [...$("chart").children].forEach((bar, i) => {
      bar.setAttribute("aria-pressed", String(i === index));
      bar.tabIndex = i === index ? 0 : -1;
    });
    set("stepName", "步骤 #" + step.index + " · " + time(step.at).slice(-5));
    set("stepTokens", tokens(step.tokens.total) + " Token");
    set("stepParts", parts(step.tokens));
  }

  function renderChart(steps) {
    const peak = Math.max(1, ...steps.map(s => s.tokens.total ?? 0));
    const current = steps.findIndex(step => step.index === pickedStep);
    const focus = $("chart").contains(document.activeElement);
    const index = current >= 0 ? current : steps.length - 1;
    $("chart").replaceChildren(...steps.map((step, i) => {
      const bar = document.createElement("button");
      const n = step.tokens.total;
      bar.title = "步骤 #" + step.index + " · " + time(step.at) + " · " + count(n) + " Token";
      bar.setAttribute("aria-label", bar.title);
      bar.toggleAttribute("data-missing", !Number.isSafeInteger(n));
      bar.style.setProperty("--size", Math.max(5, (n || 0) * 100 / peak) + "%");
      bar.onmouseenter = () => selectStep(steps, i, false);
      bar.onclick = () => selectStep(steps, i, true);
      bar.onfocus = () => selectStep(steps, i, false);
      bar.onkeydown = e => {
        const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: steps.length - 1 }[e.key];
        if (!Number.isInteger(next)) return;
        e.preventDefault();
        const target = Math.max(0, Math.min(steps.length - 1, next));
        selectStep(steps, target, true);
        $("chart").children[target].focus();
      };
      return bar;
    }));
    $("chart").onmouseleave = () => {
      const locked = steps.findIndex(step => step.index === pickedStep);
      selectStep(steps, locked < 0 ? steps.length - 1 : locked, false);
    };
    selectStep(steps, index, false);
    if (focus) $("chart").children[index]?.focus({preventScroll:true});
  }

  function renderSession() {
    const entry = sessionList.find(item => item.key === $("sessions").value) || sessionList[0];
    $("empty").hidden = !!entry;
    $("sessionData").hidden = !entry;
    if (!entry) return;
    if (pageKey !== entry.key) { pickedStep = null; pageKey = entry.key; }
    const t = entry.tokens;
    set("total", tokens(t.total));
    $("total").title = count(t.total) + " Token";
    set("span", time(entry.last) + " 更新");
    set("stepTotal", "共 " + count(entry.count) + " 步");
    set("hit", cacheShare(t.input, t.cache));
    set("average", Number.isSafeInteger(t.output) && entry.count > 0 ? tokens(Math.round(t.output / entry.count)) : "—");
    $("mix").setAttribute("aria-label", parts(t));
    ["input","cache","output"].forEach((key, i) => {
      set(key, tokens(t[key]));
      $(key).title = count(t[key]);
      $("mix").children[i].style.width = t.total > 0 ? t[key] * 100 / t.total + "%" : "0%";
    });
    set("chartHint", "最近 " + entry.steps.length + " 步 · 总 Token");
    renderChart(entry.steps);
    set("sessionNote", t.total === null ? "部分步骤缺少用量，未补算总数" : "仅统计本机记录的已完成步骤");
  }

  async function updateSessions() {
    if (pending || !data || tab !== "session" || loadedRevision === data.ledger.revision) return;
    pending = true;
    let success = false;
    try {
      const result = await invoke("sessions");
      const previous = $("sessions").value;
      sessionList = result.items;
      loadedRevision = result.revision;
      $("sessions").replaceChildren(new Option("自动跟随最近会话", ""), ...sessionList.map(s =>
        new Option(time(s.last) + " · " + s.count + " 步 · " + s.key.slice(0, 4), s.key)
      ));
      $("sessions").disabled = !sessionList.length;
      if (sessionList.some(s => s.key === previous)) $("sessions").value = previous;
      renderSession();
      success = true;
    } catch { error(); }
    finally { pending = false; }
    if (success && data.ledger.revision > loadedRevision) void updateSessions();
  }

  function renderQuota() {
    const q = data.quotaWindows || {}, ledger = data.ledger;
    const group = side.resolveHostQuotaPool(q).pool === "claudeGpt" ? "claudeGpt" : "gemini";
    const manual = data.settings.manualQuota;
    const host = hostMetrics("agy");
    const web = hostMetrics("web");
    const now = Date.now();
    set("pool", manual ? "手动额度" : (group === "gemini" ? "Gemini" : "Claude / GPT") + " · 剩余");
    for (const [id, key] of [["five", "fiveHour"], ["week", "weekly"]]) {
      const metric = host[key];
      const row = $(id);
      row.dataset.level = side.levelForPercent(metric);
      row.querySelector("b").textContent = percent(metric);
      row.querySelector("i").style.width = (metric ?? 0) + "%";
      const prediction = forecast(data.quotaForecast?.[group]?.[key], now, manual);
      const rate = prediction.remaining === null ? "" : prediction.detail;
      const reset = host[key + "Reset"] || "";
      row.querySelector("small").textContent = manual ? prediction.detail :
        metric === null ? "等待读取最新额度" : rate && rate !== "采样中" ? rate : reset || "采样中";
    }
    set("webState", data.webCompanion?.online ? "已连接" : "未连接");
    set("webData", "5 小时剩余 " + percent(web.fiveHour) + "　·　7 天剩余 " + percent(web.weekly));
    set("todayTokens", tokens(ledger.todayTokens?.total) + " Token");
    set("todaySteps", count(ledger.todaySteps) + " 步");
    set("date", ledger.date || "");
    set("todayParts", parts(ledger.todayTokens));
    const counts = hourly(ledger.activityBuckets);
    if (trendKey === counts.join(",")) return;
    trendKey = counts.join(",");
    const peak = Math.max(1, ...counts);
    const captions = counts.map((n, i) => i + " 时 · " + n + " 步");
    $("activity").setAttribute("aria-label", captions.join("，"));
    $("activity").replaceChildren(...counts.map((n, i) => {
      const cell = document.createElement("span");
      cell.style.setProperty("--level", (n ? 15 + 85 * n / peak : 0) + "%");
      cell.title = captions[i];
      return cell;
    }));
  }

  function showTab(next) {
    tab = next;
    for (const btn of document.querySelectorAll("[data-tab]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.tab === tab));
      $(btn.dataset.tab).hidden = btn.dataset.tab !== tab;
    }
    document.querySelector("main").scrollTop = 0;
    if (!data) return;
    if (tab === "quota") renderQuota();
    else void updateSessions();
  }

  function render(snapshot) {
    const signature = JSON.stringify(snapshot);
    if (signature === lastPayload) return;
    lastPayload = signature;
    data = snapshot;
    const s = data.settings;
    html.dataset.skin = ["lin-cat","genai-pink"].includes(s.characterPack) ? "pink" : "violet";
    html.toggleAttribute("data-reduced-motion", !!s.reducedMotion);
    const online = data.quotaWindows?.online && !data.quotaWindows?.stale;
    const name = hostMetrics("agy").modelLabel;
    set("modelName", name);
    $("modelName").title = "宿主当前模型 · " + name;
    $("dot").dataset.state = data.waiting ? "waiting" : online ? "online" : "idle";
    set("state", data.waiting ? "待确认" : data.activity === "model-running" ? "生成中" : online ? "已连接" : "未连接");
    status();
    if (tab === "quota") renderQuota();
    else void updateSessions();
  }

  $("sessions").onchange = renderSession;
  for (const button of document.querySelectorAll("[data-tab]")) button.onclick = () => showTab(button.dataset.tab);
  $("seeQuota").onclick = () => showTab("quota");
  $("pin").onclick = async () => {
    const pinned = $("pin").getAttribute("aria-pressed") === "true";
    try {
      await invoke(pinned ? "unpin" : "pin");
      $("pin").setAttribute("aria-pressed", String(!pinned));
    } catch { error(); }
  };
  for (const button of document.querySelectorAll("[data-action]")) {
    button.onclick = async () => {
      try {
        await invoke(button.dataset.action);
        if (button.id === "refresh") set("status", "已请求刷新");
      } catch { error(); }
    };
  }
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) void invoke("close").catch(error);
  });
  showTab(tab);
  try {
    await event.listen("widget://usage", e => render(e.payload));
    await event.listen("widget://usage-quota", () => showTab("quota"));
    const initial = await invoke("read");
    if (!data) render(initial);
  } catch { error(); }
})();
