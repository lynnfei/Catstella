function installCatstellaLocalTheme(payload) {
  const key = "__catstellaLocalVisualTheme";
  if (!document.body) return null;
  if (window[key]?.digest === payload.digest && window[key].connected()) {
    window[key].renew();
    return payload.digest;
  }

  window[key]?.remove();
  const style = document.createElement("style");
  style.textContent = payload.css;
  document.head.append(style);
  let frame;
  if (payload.script) {
    frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;pointer-events:none;z-index:1";
    const assets = JSON.stringify(payload.images).replace(/</g, "\\u003c");
    const boot = [
      'const canvas = document.querySelector("canvas");',
      'if (canvas.transferControlToOffscreen) {',
      '  // The theme runs in an opaque-origin worker. The iframe only owns the canvas.',
      '  const offscreen = canvas.transferControlToOffscreen();',
      '  const source = document.querySelector("meta[name=theme-script]").content;',
      '  const code = Uint8Array.from(atob(source), char => char.charCodeAt(0));',
      '  const url = URL.createObjectURL(new Blob([code], {type:"text/javascript"}));',
      '  const worker = new Worker(url);',
      '  const size = () => ({width: Math.min(1920, innerWidth), height: Math.min(1080, innerHeight)});',
      '  worker.postMessage({type:"init", canvas:offscreen, images:JSON.parse(document.querySelector("template").content.textContent), ...size()}, [offscreen]);',
      '  new ResizeObserver(() => worker.postMessage({type:"resize", ...size()})).observe(document.body);',
      '}',
    ].join("\n");
    frame.srcdoc = '<!doctype html><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; ' +
      'script-src \'unsafe-inline\'; worker-src blob:; style-src \'unsafe-inline\'; ' +
      'img-src data: blob:; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
      '<meta name="theme-script" content="' + payload.script + '">' +
      '<style>html,body,canvas{margin:0;width:100%;height:100%;overflow:hidden}</style>' +
      '<template>' + assets.replace(/&/g, "&amp;") + '</template><canvas></canvas><script>' + boot + '</script>';
    document.body.append(frame);
  }
  let lease;
  const remove = () => {
    clearTimeout(lease);
    frame?.remove();
    style.remove();
    delete window[key];
  };
  const renew = () => {
    clearTimeout(lease);
    lease = setTimeout(remove, 25_000);
  };
  const connected = () => style.isConnected && (!frame || frame.isConnected);
  window[key] = { digest: payload.digest, remove, renew, connected };
  renew();
  return payload.digest;
}
