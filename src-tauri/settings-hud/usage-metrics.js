// Display conventions shared by the quota channel and the standalone usage view.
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

  const metrics = { tokens, cacheShare, forecast, hourly };
  if (typeof module === "object" && module.exports) module.exports = metrics;
  else root.CatstellaUsage = metrics;
})(globalThis);
