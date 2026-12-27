// A revocable effect on native wallpaper pixels only. The host keeps its own
// opacity, gradient, image source, styles and preference files.
function installNativeLight() {
  const key = "__catstellaNativeLight";
  const owner = "catstella-native-light-1";
  if (window[key]?.owner === owner) return window[key].renew();
  if (window[key]) return false;
  const api = createWallpaperLight();
  const images = 'img[data-testid="plugin-theme-chat-wallpaper"],img[data-testid="plugin-theme-home-wallpaper"]';
  const layers = new Map();
  let lease;
  const clear = img => { layers.get(img)?.animation?.cancel(); layers.delete(img); };
  const scan = () => {
    const blocked = !!(window.__agyDreamSkinV2 || window.__catstellaLocalVisualTheme ||
      document.querySelector("#agy-monitor-cdp-theme,#agy-monitor-wp-backdrop"));
    const active = new Set(blocked || document.hidden ? [] : document.querySelectorAll(images));
    for (const image of layers.keys()) if (!active.has(image)) clear(image);
      const light = !(document.body.matches(".dark,.dark-theme,.theme-dark") ||
        document.documentElement.classList.contains("dark") ||
        document.querySelector("#root > .dark, #root .h-full.w-full.dark"));
    for (const img of active) {
      const slot = img.closest('[data-plugin-theme-wallpaper]');
      const source = img.currentSrc || img.src;
      if (!slot || !img.complete || !img.naturalWidth || !/^(blob:|data:image\/)/.test(source)) { clear(img); continue; }
      const column = slot.querySelector('img[data-testid="plugin-theme-chat-column-wallpaper"]');
      const strength = img.style.opacity === "" ? 1 : Number(img.style.opacity);
      const signature = [light, strength, column?.style.opacity, Boolean(column)].join("/");
      const previous = layers.get(img);
      if (previous?.source === source && previous.signature === signature) continue;
      clear(img);
      const sample = previous?.source === source ? previous.sample : api.sampleImage(img);
      const entry = {source,signature,sample};
      layers.set(img,entry);
      if (!sample || !Number.isFinite(strength) || strength<=0) continue;
      const protection = api.protection(sample,light,strength);
      const existing = column ? Number(column.style.opacity || "1") : 0;
      // The column can be a translucent gradient, even at 100% opacity.
      // Credit its contribution without suppressing protection on the full wallpaper.
      const alpha = strength * (1 - protection * (1 - .4 * Math.max(0,Math.min(1,existing))));
      if (alpha >= strength-.005) continue;
      entry.animation = img.animate([{opacity:alpha},{opacity:alpha}],{duration:1,fill:"both"});
    }
    return layers.size;
  };
  const loaded = e => { if (e.target?.matches?.(images)) { clear(e.target); scan(); } };
  const watcher = new MutationObserver(scan);
  watcher.observe(document.body,{attributes:true,attributeFilter:["class"]});
  watcher.observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
  document.addEventListener("load",loaded,true);
  document.addEventListener("visibilitychange",scan);
  function remove() {
    clearTimeout(lease);
    watcher.disconnect();
    document.removeEventListener("load",loaded,true);
    document.removeEventListener("visibilitychange",scan);
    for (const img of layers.keys()) clear(img);
    if (window[key]?.owner === owner) delete window[key];
  }
  function renew() {
    clearTimeout(lease);
    lease = setTimeout(remove,15000);
    return scan();
  }
  window[key] = {owner,renew,remove};
  return renew();
}
