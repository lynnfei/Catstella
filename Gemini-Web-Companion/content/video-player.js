// Keep the host document out of the media data path. Only the extension's
// current local selection may be loaded, regardless of the frame URL.
(() => {
  if (window === window.top) return;
  const api = globalThis.browser || chrome;
  const id = location.hash.slice(1);
  if (!/^custom:video-[0-9a-f-]{36}$/.test(id)) return;
  const video = document.querySelector('video');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let releaseTimer, loading, url, position = 0, epoch = 0, inactive = false;
  const visible = () => !inactive && !document.hidden && !reduced.matches;
  function release() {
    clearTimeout(releaseTimer);
    epoch++;
    loading = null;
    if (!url) return;
    if (video.currentTime > 0) position = video.currentTime;
    document.body.classList.remove('ready');
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    url = null;
  }
  async function resume() {
    const current = epoch;
    if (!url) {
      const cfg = await api.storage.local.get(['skinStyle','syncWallpaper','agySyncedWallpaper','wallpaperId',
        'webWallpaperCycle','webWallpaperSlideshow','webWallpaperInterval','webWallpaperFit']);
      const cycle = cfg.webWallpaperCycle;
      const active = cfg.syncWallpaper === false && cfg.webWallpaperSlideshow && cycle?.anchor === cfg.wallpaperId &&
        cycle.minutes === (cfg.webWallpaperInterval || 5) ? cycle.id : cfg.wallpaperId;
      if (active !== id || cfg.skinStyle === 'native' ||
        (cfg.syncWallpaper !== false && cfg.agySyncedWallpaper?.dataUrl) || current !== epoch || !visible()) return;
      const file = await CatstellaVideoDB('get', id);
      if (!file || current !== epoch || !visible()) return;
      video.style.objectFit = cfg.webWallpaperFit === 'contain' ? 'contain' : 'cover';
      video.src = url = URL.createObjectURL(file);
    }
    video.muted = true;
    await video.play();
  }
  function sync() {
    clearTimeout(releaseTimer);
    if (!visible()) {
      video.pause();
      if (reduced.matches || inactive) release();
      else releaseTimer = setTimeout(release, 30000);
    } else if (!loading && video.paused) {
      const current = epoch;
      loading = resume().catch(() => {
        if (current === epoch && visible()) release();
      }).finally(() => { if (current === epoch) loading = null; });
    }
  }
  video.onloadedmetadata = () => {
    if (position && position < video.duration && video.seekable.length) video.currentTime = position;
  };
  video.onplaying = () => {
    if (visible()) document.body.classList.add('ready');
    else video.pause();
  };
  video.onerror = release;
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', sync);
  window.addEventListener('pagehide', () => { inactive = true; sync(); });
  window.addEventListener('pageshow', () => { inactive = false; sync(); });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.webWallpaperFit) {
      video.style.objectFit = changes.webWallpaperFit.newValue === 'contain' ? 'contain' : 'cover';
    }
  });
  sync();
})();
