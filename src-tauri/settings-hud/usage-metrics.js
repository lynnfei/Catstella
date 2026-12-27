// Display conventions shared by the quota channel and the stamina hover card.
(function (root) {
  "use strict";
  const isCount = n => Number.isSafeInteger(n) && n >= 0;

  function tokens(n) {
    if (!isCount(n)) return "—";
    if (n < 1000) return String(n);
    const [size, unit] = n >= 1e9 ? [1e9, "B"] : n >= 1e6 ? [1e6, "M"] : [1000, "k"];
    return Number((n / size).toFixed(2)) + unit;
  }

  function cacheShare(input, cache) {
    if (!isCount(input) || !isCount(cache) || !isCount(input + cache) || input + cache === 0) return "—";
    return Math.round(100 * cache / (input + cache)) + "%";
  }

  function minutesText(delta) {
    const minutes = Math.max(1, Math.ceil(delta / 60000));
    if (globalThis.CatstellaI18n?.getLocale() === "en-US") {
      return [minutes >= 60 && Math.floor(minutes / 60) + "h", minutes % 60 && minutes % 60 + "m"].filter(Boolean).join(" ");
    }
    if (minutes < 60) return minutes + " 分";
    const rest = minutes % 60;
    return Math.floor(minutes / 60) + " 小时" + (rest ? " " + rest + " 分" : "");
  }

  function forecast(sample, now = Date.now(), manual = false) {
    const stale = Number.isFinite(sample?.observedAt) && (now < sample.observedAt || now - sample.observedAt > 300000);
    const remaining = sample?.remaining;
    if (manual || stale || !Number.isFinite(remaining) || remaining < 0 || remaining > 100 ||
        (Number.isFinite(sample.resetAt) && sample.resetAt <= now)) {
      return { remaining: null, caption: "—", detail: manual ? "手动额度不参与预测" : "采样中" };
    }
    const info = [];
    if (remaining === 0) info.push("额度已耗尽");
    else if (!Number.isFinite(sample.rate) || sample.rate < 0) info.push("采样中");
    else if (!sample.rate) info.push("观察期内未见消耗");
    else {
      info.push((sample.rate < 0.05 ? "<0.1" : sample.rate.toFixed(1)) + "% / 小时");
      if (Number.isFinite(sample.etaAt)) {
        if (Number.isFinite(sample.resetAt) && sample.etaAt >= sample.resetAt) info.push("预计可撑至重置");
        else if (sample.etaAt > now) info.push("预计 " + minutesText(sample.etaAt - now) + " 后耗尽");
        else info.push("预测时间已过，等待新样本");
      }
    }
    if (Number.isFinite(sample.resetAt) && sample.resetAt > now) info.push("重置还有 " + minutesText(sample.resetAt - now));
    return { remaining, caption: Math.round(remaining) + "% 剩余", detail: info.join(" · ") };
  }

  function hourly(buckets) {
    const counts = Array(24).fill(0);
    for (const row of Array.isArray(buckets) ? buckets : []) {
      if (!Array.isArray(row)) continue;
      const [at, count] = row;
      if (!Number.isFinite(at) || !isCount(count)) continue;
      const hour = new Date(at).getHours();
      if (Number.isInteger(hour)) counts[hour] += count;
    }
    return counts;
  }

  // Instantaneous 7-day uniform pace reference (clean-room MIT math inspired by agy-powertools).
  // Requires a trusted future reset timestamp; suppresses overspeed alerts during the first 6h.
  function weeklyPace(remainingPct, resetInput, now = Date.now(), cycleStartMs = null) {
    if (!Number.isFinite(remainingPct) || remainingPct < 0 || remainingPct > 100 || !Number.isFinite(now)) return null;
    const resetMs = typeof resetInput === "number"
      ? resetInput
      : (typeof resetInput === "string" && /^\d{4}-\d{2}-\d{2}T/.test(resetInput) ? Date.parse(resetInput) : NaN);
    if (!Number.isFinite(resetMs) || resetMs <= now) return null;
    const DAY_MS = 86_400_000;
    const SEVEN_DAYS_MS = 7 * DAY_MS;
    const EARLY_MS = 6 * 3_600_000;
    const startMs = Number.isFinite(cycleStartMs) && cycleStartMs > 0 && cycleStartMs < resetMs
      ? cycleStartMs
      : resetMs - SEVEN_DAYS_MS;
    const durationMs = Math.max(DAY_MS, resetMs - startMs);
    const remainingMs = Math.max(0, resetMs - now);
    const elapsedMs = Math.max(0, Math.min(durationMs, now - startMs));
    const expectedPct = Math.max(0, Math.min(100, (remainingMs / durationMs) * 100));
    const deltaPct = remainingPct - expectedPct;
    let status = "steady";
    if (remainingPct >= 99.9) status = "untouched";
    else if (elapsedMs < EARLY_MS) status = "early";
    else if (deltaPct <= -10 + 1e-6) status = "fast";
    else if (deltaPct >= 5 - 1e-6) status = "surplus";
    const roundedDelta = Math.round(deltaPct);
    const signed = roundedDelta > 0 ? "+" + roundedDelta + "%" : roundedDelta + "%";
    const label = status === "fast" ? `偏快 ${signed}`
      : status === "surplus" ? `充裕 ${signed}`
      : status === "steady" ? "匀速"
      : status === "early" ? "新周期"
      : "满额";
    const detail = `7 天匀速参考余 ${Math.round(expectedPct)}% · 当前 ${Math.round(remainingPct)}%（${label}）`;
    return { expectedPct, deltaPct, status, label, detail };
  }

  // Deterministic rule-based quota recommendation (clean-room MIT).
  // Returns null when manual or no live remaining reading exists.
  function quotaAdvice({
    fiveHour = null,
    weekly = null,
    forecast5h = null,
    pace = null,
    altPool = "",
    altFiveHour = null,
    altWeekly = null,
    now = Date.now(),
    manual = false
  } = {}) {
    if (manual) return null;
    const f5 = Number.isFinite(fiveHour) ? Math.max(0, Math.min(100, fiveHour)) : null;
    const fw = Number.isFinite(weekly) ? Math.max(0, Math.min(100, weekly)) : null;
    if (f5 === null && fw === null) return null;
    const altVal = Number.isFinite(altFiveHour) ? Math.max(0, Math.min(100, altFiveHour)) : null;
    const altWeekVal = Number.isFinite(altWeekly) ? Math.max(0, Math.min(100, altWeekly)) : null;
    // Recommend switching to an alternate pool ONLY when BOTH its 5h and weekly windows have verified headroom.
    const altReady = Boolean(altPool && altVal !== null && altWeekVal !== null && altVal >= 40 && altWeekVal >= 30);
    const altHint = altReady ? `${altPool} 池（5h ${Math.round(altVal)}% / 1周 ${Math.round(altWeekVal)}%）` : "";
    const resetAt = Number.isFinite(forecast5h?.resetAt) && forecast5h.resetAt > now ? forecast5h.resetAt : null;
    const etaAt = Number.isFinite(forecast5h?.etaAt) && forecast5h.etaAt > now ? forecast5h.etaAt : null;

    if (f5 === 0) {
      const headline = altHint
        ? `5h 额度已耗尽，可切 ${altHint}`
        : resetAt
          ? `5h 额度已耗尽，约 ${minutesText(resetAt - now)} 后刷新`
          : "5h 额度已耗尽，等待周期刷新";
      return { level: "critical", headline, detail: headline };
    }
    if (f5 !== null && f5 <= 15) {
      if (resetAt && resetAt - now <= 45 * 60_000) {
        const headline = `5h 仅余 ${Math.round(f5)}%，撑 ${minutesText(resetAt - now)} 刷新`;
        return { level: "critical", headline, detail: `${headline} · 建议先用轻量档收尾` };
      }
      const headline = altHint
        ? `5h 告急（${Math.round(f5)}%），建议切轻量档或 ${altHint}`
        : `5h 告急（${Math.round(f5)}%），建议切轻量档或降思考强度`;
      return { level: "critical", headline, detail: headline };
    }
    if (etaAt && resetAt && etaAt < resetAt) {
      const headline = `按当前燃速约 ${minutesText(etaAt - now)} 后见底，建议降思考档`;
      return { level: "warn", headline, detail: `${headline}（重置还需 ${minutesText(resetAt - now)}）` };
    }
    if (f5 !== null && f5 <= 30) {
      const headline = altHint && altVal >= 50
        ? `5h 偏紧（${Math.round(f5)}%），常规任务可省着用或切 ${altHint}`
        : `5h 偏紧（${Math.round(f5)}%），简单任务建议切轻量档`;
      return { level: "warn", headline, detail: headline };
    }
    if (pace && pace.status === "fast") {
      const headline = `本周消耗${pace.label}，日常任务建议切轻量档均摊周额度`;
      return { level: "warn", headline, detail: `${headline} · ${pace.detail}` };
    }
    if ((f5 === null || f5 >= 70) && (fw === null || fw >= 35) && (!pace || ["surplus", "steady", "untouched", "early"].includes(pace.status))) {
      return { level: "good", headline: "余量充裕，主力模型与高思考档可放心使用", detail: pace ? pace.detail : "5h 与周窗口余量健康" };
    }
    return { level: "info", headline: "余量平稳，按任务复杂度正常分配模型即可", detail: pace ? pace.detail : "当前节奏可控" };
  }

  const metrics = { tokens, cacheShare, forecast, hourly, weeklyPace, quotaAdvice };
  if (typeof module === "object" && module.exports) module.exports = metrics;
  else root.CatstellaUsage = metrics;
})(globalThis);
