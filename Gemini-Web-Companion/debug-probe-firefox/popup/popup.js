// 星语探针FF · Popup：状态展示 + 一键授权（Firefox MV3 host_permissions 是用户手动授权制）
const PERM_ORIGINS = ['*://gemini.google.com/*', 'http://127.0.0.1/*'];

const $ = (id) => document.getElementById(id);
const set = (id, text, cls) => { const el = $(id); el.textContent = text; el.className = cls || ''; };

function renderStatus() {
  // 1) 站点权限
  chrome.permissions.contains({ origins: PERM_ORIGINS }, (hasAll) => {
    const granted = !!hasAll;
    set('perm', granted ? '已授权' : '未授权（点下方按钮）', granted ? 'ok' : 'bad');
    $('grant').hidden = granted;
    if (!granted) {
      set('inject', '未注入（缺站点权限）', 'bad');
      return;
    }
    // 2) 本页注入（权限缺失时 tab.url 不可见，故先拦截提示先授权）
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      const onGemini = tab && tab.url && tab.url.startsWith('https://gemini.google.com/');
      if (!onGemini) { set('inject', '当前页不是 Gemini', 'dim'); return; }
      chrome.tabs.sendMessage(tab.id, { type: 'kg-probe-ping' }, (resp) => {
        if (chrome.runtime.lastError || !resp || !resp.alive) {
          set('inject', '未注入（授权后请刷新页面）', 'bad');
        } else {
          set('inject', `已注入 · seq=${resp.seq} · 缓冲${resp.bufferLen}`, 'ok');
        }
      });
    });
  });
  // 3) 后台回传状态
  chrome.runtime.sendMessage({ type: 'kg-probe-status' }, (resp) => {
    if (chrome.runtime.lastError || !resp) { set('flush', '后台无响应', 'bad'); return; }
    const lf = resp.lastFlush;
    if (!lf) { set('flush', '尚无回传', 'dim'); }
    else if (lf.ok) { set('flush', `正常 (${new Date(lf.at).toLocaleTimeString()})`, 'ok'); }
    else { set('flush', `失败: ${lf.err || 'HTTP ' + lf.status}`, 'bad'); }
    set('counts', `${resp.okCount} / ${resp.failCount}`, lf && lf.ok ? 'ok' : 'dim');
  });
}

$('grant').addEventListener('click', () => {
  chrome.permissions.request({ origins: PERM_ORIGINS }, (granted) => {
    if (chrome.runtime.lastError) set('perm', '授权失败: ' + chrome.runtime.lastError.message, 'bad');
    else if (granted) { renderStatus(); }
  });
});

$('ver').textContent = 'v0.3.0';
renderStatus();
