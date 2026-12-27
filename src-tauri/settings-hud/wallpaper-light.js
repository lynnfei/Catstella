// Shared by the HUD and the Tauri-only CDP adapter. No page or chat sampling.
function createWallpaperLight() {
  const unit = x => Math.max(0, Math.min(1, x));
  async function sample(src) {
    const bridge = /^http:\/\/127\.0\.0\.1:\d+\/companion\/wallpaper-image\?id=[a-z0-9%_-]+$/i.test(src || "");
    if (!bridge && !/^data:image\/(png|jpe?g|webp|avif|gif);base64,/i.test(src || "")) return null;
    try {
      const img = new Image();
      if (bridge) img.crossOrigin = "anonymous";
      img.src = src;
      await img.decode();
      return sampleImage(img);
    } catch { return null; }
  }
  function sampleImage(img) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 40; canvas.height = 24;
      const ctx = canvas.getContext("2d", { willReadFrequently:true });
      // Sample the centre where the text sits. Ignore transparent margins.
      ctx.drawImage(img, img.naturalWidth * .14, img.naturalHeight * .05,
        img.naturalWidth * .72, img.naturalHeight * .9, 0, 0, 40, 24);
      const pixels = ctx.getImageData(0, 0, 40, 24).data;
      const luma = [];
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i+3] < 64) continue;
        luma.push((.2126*pixels[i] + .7152*pixels[i+1] + .0722*pixels[i+2])/255);
      }
      if (!luma.length) return null;
      luma.sort((a,b) => a-b);
      const at = p => luma[Math.floor((luma.length-1)*p)];
      return { low:at(.1), mid:at(.5), high:at(.9) };
    } catch { return null; }
  }
  function protection(levels, light, strength) {
    if (!levels || strength <= 0) return 0;
    const {low, mid, high} = levels;
    const glare = light ? 1 - (.6*low + .4*mid) : .6*high + .4*mid;
    const risk = unit(.08 + .78*glare + .24*(high-low));
    // Increasing the slider always increases effective wallpaper visibility.
    const weight = 3 * risk * unit(strength);
    return weight / (1 + weight);
  }
  function adaptCDP(opacity, levels, light) {
    return unit(opacity) * (1 - .86 * protection(levels, light, opacity));
  }
  // The CDP layer also carries the movie. Blend it into the host background,
  // leaving the user's manual dark scrim untouched for when smart mode is off.
  async function install(installTheme, config) {
    const levels = await sample(config.image);
    if (!levels) {
      const result = await installTheme(config);
      if (window.__agyDreamSkinV2?.owner === config.owner) delete window.__agyDreamSkinV2.catstellaDim;
      return result;
    }
    let rgb;
    for (let el = document.querySelector("#root, #app"); el; el = el.parentElement) {
      const color = getComputedStyle(el).backgroundColor;
      const channels = color.match(/[\d.]+/g)?.map(Number);
      if (channels?.length >= 3 && channels[3] !== 0) { rgb = channels; break; }
    }
    const light = rgb ? rgb[0]+rgb[1]+rgb[2] >= 360 : !matchMedia("(prefers-color-scheme: dark)").matches;
    const dim = value => adaptCDP(value, levels, light);
    const result = await installTheme({ ...config, scrim:0, opacity:dim(config.opacity) });
    const skin = window.__agyDreamSkinV2;
    if (skin?.owner === config.owner) skin.catstellaDim = dim;
    return result;
  }
  return { sample, sampleImage, protection, adaptCDP, install };
}
