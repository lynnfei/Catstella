'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WorkbenchError, fixedPath, openWorkspace } = require('./model.cjs');

const HOST = '127.0.0.1';
const PORT = 48751;
const MAX_BODY = 512_000;
const ROOT = path.resolve(__dirname, '../..');
const STATIC = new Map([
  ['/', ['tools/workbench/index.html', 'text/html; charset=utf-8']],
  ['/workbench.css', ['tools/workbench/workbench.css', 'text/css; charset=utf-8']],
  ['/workbench.js', ['tools/workbench/workbench.js', 'text/javascript; charset=utf-8']],
  ['/hud.css', ['src-tauri/settings-hud/settings.css', 'text/css; charset=utf-8']]
]);
const HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY'
};

function send(res, status, type, body, extra) {
  res.writeHead(status, { ...HEADERS, 'Content-Type': type, ...extra });
  res.end(body);
}

function json(res, status, value) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

async function body(req) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')) {
    throw new WorkbenchError('只接受 JSON 请求。', 415);
  }
  if (Number(req.headers['content-length']) > MAX_BODY) throw new WorkbenchError('请求超出长度限制。', 413);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new WorkbenchError('请求超出长度限制。', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new WorkbenchError('请求 JSON 格式不正确。', 400); }
}

function createServer(workspace, uiRoot = ROOT) {
  const server = http.createServer({ requestTimeout: 15_000 }, async (req, res) => {
    try {
      const host = HOST + ':' + server.address()?.port;
      const origin = 'http://' + host;
      const url = req.url;
      const method = req.method;
      const writes = method === 'POST' || method === 'PUT';
      if (req.headers.host !== host || (req.headers.origin !== undefined && req.headers.origin !== origin) ||
          (writes && (req.headers.origin !== origin ||
            (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')))) {
        throw new WorkbenchError('请求来源不受支持。', 403);
      }
      if (method === 'GET') {
        if (url === '/api/state') return json(res, 200, workspace.state());
        const route = STATIC.get(url);
        if (route) return send(res, 200, route[1], fs.readFileSync(fixedPath(uiRoot, route[0])));
        const match = /^\/api\/preview\/([a-z0-9][a-z0-9-]{0,62})$/.exec(url);
        const image = match && workspace.preview(match[1]);
        if (image) return send(res, 200, image.mime, image.bytes, { 'Cache-Control': 'private, max-age=3600' });
      } else if (method === 'PUT' && url === '/api/draft') {
        const request = await body(req);
        if (!request || typeof request.revision !== 'string' ||
            Object.keys(request).some(key => !['revision', 'draft'].includes(key))) {
          throw new WorkbenchError('保存请求格式不正确。', 400);
        }
        return json(res, 200, workspace.save(request.revision, request.draft));
      } else if (method === 'POST' && url === '/api/upstreams/refresh') {
        const request = await body(req);
        if (!request || Array.isArray(request) || typeof request !== 'object' || Object.keys(request).length) {
          throw new WorkbenchError('版本检查使用固定官方来源。', 400);
        }
        return json(res, 200, await workspace.refresh());
      }
      return json(res, 404, { error: '页面不存在。' });
    } catch (error) {
      if (error instanceof WorkbenchError) return json(res, error.status, { error: error.message });
      return json(res, 500, { error: '工程文件操作失败，已保留先前配置。' });
    }
  });
  return server;
}

if (require.main === module) {
  try {
    const server = createServer(openWorkspace(ROOT));
    server.on('error', error => {
      console.error(error.code === 'EADDRINUSE' ? '工作台端口已占用，请检查是否已启动。' : '无法启动工作台。');
      process.exitCode = 1;
    });
    server.listen(PORT, HOST, () => console.log('Catstella 开发工作台  http://' + HOST + ':' + PORT));
  } catch {
    console.error('无法读取工作台的固定工程来源。');
    process.exitCode = 1;
  }
}

module.exports = { HOST, PORT, createServer };

