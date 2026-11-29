// 星语探针FF · 本机收集器（零依赖，Node ≥ 18）
// 用途：接收 Firefox 探针回传的诊断批次，落盘 NDJSON + 控制台摘要。
// 启动：node collector.cjs        停止：Ctrl+C
// 端口：127.0.0.1:17877（与 Chromium 版 debug-probe 用的端口相同，但两者不会同时需要）
// CORS：允许任意来源（简单请求直连兜底），OPTIONS 预检一律放行。
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 17877;
const CAPTURE_DIR = path.join(__dirname, 'capture');

const corsHeaders = (req) => {
  const origin = req.headers?.origin || '';
  const allow = origin === 'https://gemini.google.com' || /^(?:moz|chrome)-extension:\/\//.test(origin);
  return {
    ...(allow ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
};

function summary(records) {
  const kinds = {};
  let jankWorst = 0;
  let ltWorst = 0;
  let mutAdd = 0;
  let mutRem = 0;
  let mutAttr = 0;
  let skinPages = 0;
  for (const r of records) {
    kinds[r.kind] = (kinds[r.kind] || 0) + 1;
    if (r.kind === 'jank' && r.gap > jankWorst) jankWorst = r.gap;
    if ((r.kind === 'longtask' || r.kind === 'loaf') && r.dur > ltWorst) ltWorst = r.dur;
    if (r.mut) { mutAdd += r.mut.add || 0; mutRem += r.mut.rem || 0; mutAttr += r.mut.attr || 0; }
    if (r.skin) skinPages++;
  }
  return { kinds, jankWorst, ltWorst, mutAdd, mutRem, mutAttr, skinPages };
}

const server = http.createServer((req, res) => {
  const cors = corsHeaders(req);
  // 预检一律放行
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }

  if (req.method === 'GET' && (req.url === '/healthz' || req.url === '/kg-probe')) {
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, probe: 'kg-probe-firefox', collector: 'up' }));
    return;
  }

  if (req.method === 'POST' && req.url === '/kg-probe') {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > 25 * 1024 * 1024) { aborted = true; res.writeHead(413, cors); res.end('{"ok":false,"err":"too-large"}'); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      let payload = null;
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { payload = null; }
      if (!payload || !Array.isArray(payload.records)) {
        res.writeHead(400, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, err: 'bad-json' }));
        return;
      }
      fs.mkdirSync(CAPTURE_DIR, { recursive: true });
      const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const file = path.join(CAPTURE_DIR, `kg-probe-firefox-${day}.ndjson`);
      const recvAt = new Date().toISOString();
      const via = payload.via || 'bg';
      const lines = payload.records.map((r) => JSON.stringify({ recvAt, via, ...r }) + '\n').join('');
      if (lines) fs.appendFileSync(file, lines);
      const s = summary(payload.records);
      const kindStr = Object.entries(s.kinds).map(([k, n]) => `${k}:${n}`).join(' ');
      const mutStr = s.mutAdd || s.mutRem || s.mutAttr ? ` mut(+${s.mutAdd}/-${s.mutRem}/@${s.mutAttr})` : '';
      const jankStr = s.jankWorst ? ` jank最大${s.jankWorst}ms` : '';
      const ltStr = s.ltWorst ? ` 长任务最大${s.ltWorst}ms` : '';
      console.log(`[${new Date().toLocaleTimeString()}] ${payload.records.length}条 (${kindStr})${mutStr}${jankStr}${ltStr} → ${path.basename(file)}`);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, received: payload.records.length }));
      return;
    });
    req.on('error', () => {});
    return;
  }

  res.writeHead(404, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: false, err: 'not-found' }));
});

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用：可能已有收集器（或 Chromium 版探针收集器）在运行。先用它，或结束占用后重试。`);
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[星语探针FF 收集器] 已就绪 http://127.0.0.1:${PORT}/kg-probe`);
  console.log(`  落盘目录: ${CAPTURE_DIR}`);
  console.log('  停止: Ctrl+C（资源卫生：测试完请关闭）');
});
