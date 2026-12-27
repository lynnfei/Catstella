// The backend resolves saved sources and owns all writes. Only one bounded image
// crosses IPC at a time, and only when smart lighting needs a new sample.
async function followNativeThemes(api, passive = false) {
  if (typeof api?.host !== "function") return {updated:0, issues:[]};
  const skip = [];
  let reply = {passive};
  const issues = new Set();
  let updated = 0;
  for (let round = 0; round <= 32; round++) {
    const result = await api.host("agy-theme-follow", reply);
    for (const issue of result?.issues || []) issues.add(issue);
    updated += result?.updated || 0;
    const job = result?.pending;
    if (!job?.token) break;
    const light = createWallpaperLight();
    const levels = (await light.sample(job.preview)) || (await light.sample(job.preview));
    if (!levels) {
      issues.add("壁纸采样失败，保留当前预设");
      skip.push(job.token);
      reply = {passive, skip};
      continue;
    }
    reply = {token:job.token, passive, skip, column:Math.round(light.protection(levels,job.light,job.chat / 100)*100)};
  }
  return {updated, issues:[...issues]};
}

if (document.currentScript?.hasAttribute("data-follow-pet")) {
  const INTERVAL_MS = 5 * 60 * 1000;
  let passive = false;
  let timer = 0;
  let inFlight = false;
  let lastRunAt = 0;
  const schedule = (delay) => {
    clearTimeout(timer);
    timer = setTimeout(() => { void tick(); }, delay);
  };
  const tick = async () => {
    if (inFlight) return;
    inFlight = true;
    clearTimeout(timer);
    try {
      await followNativeThemes(window.widgetApi, passive);
      passive = true;
      lastRunAt = Date.now();
    } catch { /* Offline or incomplete plugin update. Retry on the next scan. */ }
    finally {
      inFlight = false;
      schedule(INTERVAL_MS);
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !inFlight && lastRunAt > 0 && Date.now() - lastRunAt >= INTERVAL_MS) {
      void tick();
    }
  });
  schedule(6000);
}
