(() => {
  const api = globalThis.browser || chrome;
  const input = document.querySelector('input'), video = document.querySelector('video');
  const pick = document.querySelector('#pick'), save = document.querySelector('#save');
  const say = text => { document.querySelector('#status').textContent = text; };
  let file, url, timer;
  function clear() {
    clearTimeout(timer);
    save.disabled = true;
    video.onloadeddata = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.hidden = true;
    if (url) URL.revokeObjectURL(url);
    url = file = null;
    input.value = '';
  }
  document.querySelector('#close').onclick = () => window.close();
  pick.onclick = () => input.click();
  window.addEventListener('pagehide', clear);
  input.onchange = () => {
    const selected = input.files[0];
    if (!selected) return;
    clear();
    if (!/\.(mp4|webm)$/i.test(selected.name) || !selected.size) return say('请选择有效的 MP4 或 WebM。');
    file = selected;
    say('正在读取首帧…');
    const fail = () => { clear(); say('无法解码此视频，请尝试其他编码或文件。'); };
    timer = setTimeout(fail, 15000);
    video.onerror = fail;
    video.onloadeddata = () => {
      if (!video.videoWidth || !video.videoHeight) return fail();
      clearTimeout(timer);
      video.hidden = false;
      save.disabled = false;
      say(file.name + ' · ' + (file.size / 1048576).toFixed(1) + ' MiB · 可拖动进度条选择封面');
    };
    video.src = url = URL.createObjectURL(file);
  };
  save.onclick = async () => {
    if (!file || video.readyState < 2 || video.seeking) return say('请等待当前画面加载完成。');
    save.disabled = pick.disabled = true;
    video.pause();
    const id = 'custom:video-' + crypto.randomUUID();
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.max(1,Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1,Math.round(video.videoHeight * scale));
      canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
      const item = {id, kind:'video', title:'▶ ' + file.name.slice(0,100), dataUrl:canvas.toDataURL('image/jpeg', .8)};
      // Materialize an extension-owned Blob even when the picker supplied
      // a disk-backed File. No base64 conversion or large JS byte array.
      const copy = await new Response(file).blob();
      await CatstellaVideoDB('add', id, copy);
      let result;
      try {
        result = await api.runtime.sendMessage({type:'KG_VIDEO_SAVE', item});
        if (!result?.ok) throw Error('metadata');
      } catch (err) {
        await CatstellaVideoDB('delete', id);
        throw err;
      }
      clear();
      say(result.synced ? '已保存。切换到「独立设置」即可使用。' : '已保存，返回 Gemini 查看壁纸。');
    } catch {
      say('未能保存。请检查本机剩余空间和扩展存储配额。');
      save.disabled = !file;
    } finally { pick.disabled = false; }
  };
})();
