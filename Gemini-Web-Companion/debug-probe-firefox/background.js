// 星语探针FF · Background（Firefox MV3 event page，非 service_worker）
// 职责：接收内容脚本采样批次并 POST 到本机收集器；维护最近回传状态供 popup 查询。
const COLLECTOR = 'http://127.0.0.1:17877/kg-probe';
const VERSION = '0.3.0-ff';

const state = { lastFlush: null, okCount: 0, failCount: 0, startedAt: Date.now() };

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'kg-probe-flush' && Array.isArray(msg.batch)) {
    fetch(COLLECTOR, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ probe: 'kg-probe-firefox', v: 3, at: new Date().toISOString(), records: msg.batch }),
      keepalive: true,
    })
      .then((r) => {
        state.lastFlush = { ok: r.ok, at: Date.now(), status: r.status };
        if (r.ok) state.okCount++; else state.failCount++;
        sendResponse({ ok: r.ok, status: r.status });
      })
      .catch((e) => {
        state.failCount++;
        state.lastFlush = { ok: false, err: String(e), at: Date.now() };
        sendResponse({ ok: false, err: String(e) });
      });
    return true; // 异步 sendResponse（event page 要求顶层同步注册）
  }

  if (msg.type === 'kg-probe-status') {
    sendResponse({ probe: 'kg-probe-firefox', version: VERSION, uptimeMs: Date.now() - state.startedAt, ...state });
    return false;
  }

  return false;
});
