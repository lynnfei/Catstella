// The real hover surface and the settings preview use the same DOM and data.
(() => {
  "use strict";
  const side = window.CatstellaSideQuota;
  const { tokens, cacheShare, forecast, hourly, weeklyPace, quotaAdvice } = window.CatstellaUsage;
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString(globalThis.CatstellaI18n?.getLocale() || "zh-CN") : "—";
  const parts = t => "输入 " + tokens(t?.input ?? t?.prompt) + " · 缓存 " + tokens(t?.cache) + " · 输出 " + tokens(t?.output);
  const clock = new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  function time(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? clock.format(date) : "—";
  }

  function createDetails(tip) {
    const selector = document.createElement("button");
    selector.type = "button";
    selector.className = "usage-shape";
    tip.querySelector(".quota-tooltip__head").append(selector);
    const ring = document.createElement("div");
    ring.className = "usage-ring";
    ring.setAttribute("aria-hidden","true");
    tip.querySelector(".quota-tooltip__rows").prepend(ring);
    const shapeKey = "catstella_usage_shape";
    let latest;
    const paintRing = () => {
      if (tip.dataset.shape !== "ring" || !latest) return;
      side.updateGaugeMount(ring,"ring","usage-orbit",{
        fiveHour:latest.fiveHour, weekly:latest.weekly, ghost5h:latest.fiveHour,
        quotaMode:latest.metricMode, side:"left", orchestrator:latest.modelOrchestrator
      });
    };
    function shape(value) {
      const round = value === "ring";
      tip.dataset.shape = round ? "ring" : "rails";
      selector.textContent = round ? "◉ 双环" : "═ 双轨";
      selector.title = round ? "外环 5 小时，内环 1 周 · 切换为双轨" : "悬停放大对应轨道 · 切换为双环";
      selector.setAttribute("aria-label", round ? "切换为双轨" : "切换为双环");
      if (round) paintRing();
      else { ring.replaceChildren(); delete ring.dataset.mountedVariant; }
    }
    let saved;
    try { saved = localStorage.getItem(shapeKey); } catch {}
    shape(saved);
    selector.onclick = () => {
      shape(tip.dataset.shape === "ring" ? "rails" : "ring");
      try { localStorage.setItem(shapeKey, tip.dataset.shape); } catch {}
    };
    const panel = document.createElement("div");
    panel.className = "usage-detail";
    panel.innerHTML = `
      <div class="usage-other" hidden></div>
      <div class="usage-advice" hidden></div>
      <section class="usage-session">
        <div class="usage-empty">正在读取本机会话…</div>
        <div class="usage-record" hidden>
          <div class="usage-line">
            <strong class="usage-label">最近会话</strong>
            <span class="usage-time"></span>
            <div class="usage-switch">
              <button type="button" aria-label="上一个会话" title="较早的会话" data-session="older"><svg viewBox="0 0 16 16"><path d="m10 3-5 5 5 5"/></svg></button>
              <button type="button" aria-label="下一个会话" title="较新的会话" data-session="newer"><svg viewBox="0 0 16 16"><path d="m6 3 5 5-5 5"/></svg></button>
            </div>
          </div>
          <div class="usage-line">
            <span class="usage-total"><b>—</b> Token</span>
            <span class="usage-count"></span>
            <span class="usage-hit" title="缓存读取量占总输入量的比例"></span>
          </div>
          <div class="usage-line usage-trend"><strong></strong><span></span></div>
          <div class="usage-chart" role="group" aria-label="每步总 Token，左右方向键切换"></div>
          <div class="usage-readout">
            <div class="usage-summary">
              <div class="usage-mix" role="img"><i></i><i></i><i></i></div>
              <div class="usage-legend">
                <span>输入 <b></b></span><span>缓存 <b></b></span><span>输出 <b></b></span>
              </div>
            </div>
            <div class="usage-inspector">
              <div class="usage-line usage-step"><strong></strong><span></span></div>
              <div class="usage-parts"></div>
            </div>
          </div>
        </div>
      </section>
      <div class="usage-line usage-today"><strong>今日</strong><span></span><b></b></div>
      <div class="usage-activity" role="img"></div>`;
    tip.querySelector(".quota-tooltip__foot").before(panel);

    const $ = selector => panel.querySelector(selector);
    const set = (selector, value) => {
      const el = $(selector);
      if (el.textContent !== value) el.textContent = value;
    };
    const chart = $(".usage-chart");
    const older = $('[data-session="older"]'), newer = $('[data-session="newer"]');
    let items = [], sessionKey = "", renderedKey = "", picked = null, trendKey = "";
    let requested = -1, loaded = -1, loading = false;

    function renderSteps(steps) {
      const peak = Math.max(1, ...steps.map(step => step.tokens.total ?? 0));
      const focused = chart.contains(document.activeElement);
      const card = $(".usage-record");
      const selected = () => {
        const pos = steps.findIndex(step => step.index === picked);
        return pos < 0 ? steps.length - 1 : pos;
      };
      function show(i, lock = false) {
        const step = steps[i];
        if (!step) return;
        if (lock) picked = i === steps.length - 1 ? null : step.index;
        card.toggleAttribute("data-inspect", !!step && (lock || picked !== null || chart.matches(":hover,:focus-within")));
        for (const bar of chart.children) {
          const active = bar === chart.children[i];
          bar.setAttribute("aria-pressed", String(active));
          bar.tabIndex = active ? 0 : -1;
        }
        set(".usage-step strong", "步骤 #" + step.index + " · " + time(step.at).slice(-5));
        set(".usage-step span", tokens(step.tokens.total) + " Token");
        set(".usage-parts", parts(step.tokens));
      }
      chart.replaceChildren(...steps.map((step, i) => {
        const bar = document.createElement("button");
        bar.type = "button";
        const n = step.tokens.total;
        bar.setAttribute("aria-label", "步骤 #" + step.index + " · " + time(step.at) + " · " + count(n) + " Token");
        bar.toggleAttribute("data-missing", !Number.isSafeInteger(n));
        bar.style.setProperty("--size", Math.max(6, (n || 0) * 100 / peak) + "%");
        bar.onmouseenter = bar.onfocus = () => show(i);
        bar.onclick = () => show(i, true);
        bar.onkeydown = e => {
          const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: steps.length - 1 }[e.key];
          if (!Number.isInteger(next)) return;
          e.preventDefault();
          const target = Math.max(0, Math.min(steps.length - 1, next));
          show(target, true);
          chart.children[target].focus({ preventScroll: true });
        };
        return bar;
      }));
      chart.onmouseleave = () => show(selected());
      chart.onfocusout = () => queueMicrotask(() => {
        if (!chart.matches(":hover,:focus-within") && picked === null) card.removeAttribute("data-inspect");
      });
      show(selected());
      if (focused) chart.children[selected()]?.focus({ preventScroll: true });
    }

    function renderSession() {
      const pos = Math.max(0, items.findIndex(item => item.key === sessionKey));
      const entry = items[pos];
      $(".usage-empty").hidden = !!entry;
      $(".usage-record").hidden = !entry;
      if (!entry) {
        set(".usage-empty", "暂无会话记录，完成模型步骤后会在这里显示。");
        return;
      }
      if (pos === 0) sessionKey = "";
      if (renderedKey !== entry.key) {
        picked = null;
        renderedKey = entry.key;
      }
      const t = entry.tokens;
      set(".usage-label", (panel.dataset.source === "web" ? "AGY " : "") + (pos ? "历史会话" : "最近会话"));
      set(".usage-time", time(entry.last) + (items.length > 1 ? " · " + (pos + 1) + "/" + items.length : ""));
      $(".usage-switch").hidden = items.length < 2;
      older.disabled = pos === items.length - 1;
      newer.disabled = pos === 0;
      set(".usage-total b", tokens(t.total));
      $(".usage-total").title = t.total == null ? "部分步骤缺少用量，未补算总数" : count(t.total) + " Token";
      set(".usage-count", count(entry.count) + " 步");
      set(".usage-hit", "缓存占比 " + cacheShare(t.input, t.cache));
      $(".usage-mix").setAttribute("aria-label", parts(t));
      ["input", "cache", "output"].forEach((key, i) => {
        const label = $(".usage-legend").children[i].querySelector("b");
        label.textContent = tokens(t[key]);
        label.title = count(t[key]);
        $(".usage-mix").children[i].style.width = t.total > 0 ? t[key] * 100 / t.total + "%" : "0%";
      });
      set(".usage-trend strong", "近 " + entry.steps.length + " 步 · 悬停查看");
      const average = Number.isSafeInteger(t.output) && entry.count > 0 ? tokens(Math.round(t.output / entry.count)) : "—";
      set(".usage-trend span", "平均输出 " + average + " Token / 步");
      renderSteps(entry.steps);
    }
    function changeSession(delta) {
      const pos = Math.max(0, items.findIndex(item => item.key === sessionKey));
      const entry = items[pos + delta];
      if (entry) { sessionKey = entry.key; renderSession(); }
    }
    older.onclick = () => changeSession(1);
    newer.onclick = () => changeSession(-1);

    // Coalesce revisions while a request is in flight. A detached card must
    // never receive a late response, even if the user has already reopened it.
    async function readSessions(revision) {
      requested = revision;
      if (loading || loaded >= requested) return;
      loading = true;
      try {
        const result = await window.widgetApi.usageSessions();
        if (!panel.isConnected) return;
        if (result.revision >= requested) {
          items = result.items;
          loaded = result.revision;
          renderSession();
        }
      } catch {
        if (!panel.isConnected) return;
        $(".usage-record").hidden = true;
        $(".usage-empty").hidden = false;
        set(".usage-empty", "暂时无法读取会话记录");
      } finally {
        loading = false;
      }
      if (panel.isConnected && requested > revision && requested > loaded) void readSessions(requested);
    }

    function render(snapshot, metrics) {
      latest = metrics;
      paintRing();
      const ledger = snapshot.ledger || {};
      const web = metrics.source === "web";
      if (panel.dataset.source !== metrics.source) {
        panel.dataset.source = metrics.source;
        if (items.length) renderSession();
      }
      const other = side.resolveSideQuotaMetrics({
        ...snapshot, settings: { ...snapshot.settings, sideQuotaSource: web ? "agy" : "web" }
      });
      const secondary = $(".usage-other");
      secondary.hidden = !web && other.fiveHour == null && other.weekly == null;
      if (!secondary.hidden) {
        const name = web ? "Antigravity" : "Gemini Web";
        set(".usage-other", name + " 剩余　5h " + side.formatPctText(other.fiveHour) + " · 7 天 " + side.formatPctText(other.weekly));
      }
      const poolInfo = side.resolveHostQuotaPool(snapshot.quotaWindows);
      const pool = poolInfo.pool;
      const samples = web || snapshot.settings.manualQuota ? null : snapshot.quotaForecast?.[pool];
      for (const [suffix, key] of [["5h", "fiveHour"], ["1w", "weekly"]]) {
        const label = tip.querySelector("#sq-tip-reset-" + suffix);
        const result = forecast(samples?.[key]);
        if (metrics[key] == null || result.remaining == null) continue;
        label.title = result.detail;
        const rate = result.detail.split(" · ")[0];
        if (rate !== "采样中") label.textContent = rate + " · " + label.textContent;
      }
      const weekRow = tip.querySelector("#sq-tip-row-1w");
      const weekBar = weekRow?.querySelector(".quota-tooltip__bar");
      const trustedWeekReset = web || snapshot.settings.manualQuota
        ? null
        : (Number.isFinite(samples?.weekly?.resetAt) ? samples.weekly.resetAt : poolInfo.weeklyReset);
      const pace = typeof weeklyPace === "function" && metrics.weekly != null
        ? weeklyPace(metrics.weekly, trustedWeekReset)
        : null;
      if (weekBar) {
        if (pace) {
          const pos = metrics.metricMode === "used" ? 100 - pace.expectedPct : pace.expectedPct;
          weekBar.dataset.pace = pace.status;
          weekBar.style.setProperty("--pace-pos", `${Math.max(2, Math.min(98, pos)).toFixed(1)}%`);
          weekBar.title = pace.detail;
        } else {
          delete weekBar.dataset.pace;
          weekBar.style.removeProperty("--pace-pos");
          weekBar.removeAttribute("title");
        }
      }
      if (pace && pace.status !== "untouched" && pace.status !== "early") {
        const wLabel = tip.querySelector("#sq-tip-reset-1w");
        if (wLabel) {
          wLabel.textContent = `${pace.label} · ${wLabel.textContent}`;
          wLabel.title = wLabel.title ? `${wLabel.title}｜${pace.detail}` : pace.detail;
        }
      }
      const adviceEl = $(".usage-advice");
      if (adviceEl && typeof quotaAdvice === "function") {
        const q = snapshot.quotaWindows || {};
        const agyLive = !web && !snapshot.settings.manualQuota && q.online !== false && q.stale !== true && q.cached !== true;
        const altPool = web ? "" : (pool === "claudeGpt" ? "Gemini" : "Claude/GPT");
        const altFiveHour = agyLive && q.fiveHourStale !== true
          ? (pool === "claudeGpt" ? q.fiveHour : q.claudeGpt?.fiveHour)
          : null;
        const altWeekly = agyLive && q.weeklyStale !== true
          ? (pool === "claudeGpt" ? q.weekly : q.claudeGpt?.weekly)
          : null;
        const advice = quotaAdvice({
          fiveHour: metrics.fiveHour,
          weekly: metrics.weekly,
          forecast5h: samples?.fiveHour,
          pace,
          altPool,
          altFiveHour,
          altWeekly,
          manual: snapshot.settings.manualQuota === true
        });
        const actionable = advice && (advice.level === "warn" || advice.level === "critical") ? advice : null;
        adviceEl.hidden = !actionable;
        if (actionable) {
          adviceEl.dataset.level = actionable.level;
          adviceEl.textContent = actionable.headline;
          adviceEl.title = actionable.detail;
        }
      }
      set(".usage-today strong", web ? "今日 AGY" : "今日");
      set(".usage-today span", count(ledger.todaySteps) + " 步");
      set(".usage-today b", tokens(ledger.todayTokens?.total) + " Token");
      $(".usage-today").title = parts(ledger.todayTokens);
      const counts = hourly(ledger.activityBuckets);
      if (trendKey !== counts.join(",")) {
        trendKey = counts.join(",");
        const peak = Math.max(1, ...counts);
        const captions = counts.map((n, hour) => hour + " 时 · " + n + " 步");
        $(".usage-activity").setAttribute("aria-label", "近 24 小时活动。" + captions.join("，"));
        $(".usage-activity").replaceChildren(...counts.map((n, i) => {
          const cell = document.createElement("i");
          cell.style.setProperty("--level", (n ? 15 + 85 * n / peak : 0) + "%");
          cell.title = captions[i];
          return cell;
        }));
      }
      void readSessions(ledger.revision ?? 0);
    }
    return { render, remove() {
      panel.remove(); selector.remove(); ring.remove(); delete tip.dataset.shape;
    } };
  }

  function createView(tip, { preview = false } = {}) {
    let details, listening = false, lastRender = "";
    const setMode = value => { tip.dataset.mode = value === "dark" ? "dark" : "light"; };
    const onMode = e => { if (e.key === "catstella_hud_mode") setMode(e.newValue); };
    const clear = () => {
      details?.remove();
      details = null;
      lastRender = "";
      tip.removeAttribute("data-detail");
      tip.scrollTop = 0;
    };
    function render(snapshot, metrics, detailed) {
      if (!preview) {
        if (!listening) {
          try { setMode(localStorage.getItem("catstella_hud_mode")); } catch { setMode("light"); }
          window.addEventListener("storage", onMode);
          listening = true;
        }
        tip.dataset.skin = ["lin-cat","genai-pink"].includes(snapshot.settings.characterPack) ? "pink" : "violet";
      }
      // Ignore unrelated pet animations, chatter and catalog snapshots.
      // No independent timer or ledger request while the card is closed.
      const ledger = snapshot.ledger;
      const signature = JSON.stringify([metrics, detailed, detailed && [
        ledger?.revision, ledger?.date, ledger?.todaySteps, ledger?.todayTokens, ledger?.activityBuckets,
        snapshot.quotaForecast, snapshot.settings.manualQuota, snapshot.webCompanion?.online,
        snapshot.webCompanion?.quota, metrics.source === "web" && snapshot.quotaWindows
      ]]);
      if (signature === lastRender) return;
      lastRender = signature;
      side.renderQuotaTooltip(tip, metrics, metrics.metricMode);
      tip.setAttribute("role", detailed || preview ? "group" : "tooltip");
      if (detailed) {
        tip.dataset.detail = "true";
        details ??= createDetails(tip);
        details.render(snapshot, metrics);
      } else if (details) clear();
    }
    function close() {
      if (listening) window.removeEventListener("storage", onMode);
      listening = false;
      clear();
    }
    return { render, close };
  }
  window.CatstellaUsage.createView = createView;
})();
