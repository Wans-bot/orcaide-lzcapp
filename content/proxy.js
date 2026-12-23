#!/usr/bin/env node
// orcaide 入口代理：按访问者的 Host 现取一份 pairing 链接（同源 ws 地址），
// 其余请求（含 WebSocket 升级）原样转发给容器内 127.0.0.1:ORCAD_PORT。
const http = require('node:http');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const UPSTREAM = '127.0.0.1';
const UP_PORT = Number(process.env.ORCAD_PORT || 6768);
const LISTEN = 8080;
// orcad 把 orca-runtime.json 写在 $HOME/.orca；ORCA_DATA_DIR 只是兜底。
const RUNTIME_JSON = [
  process.env.ORCA_DATA_DIR && path.join(process.env.ORCA_DATA_DIR, 'orca-runtime.json'),
  path.join(process.env.HOME || '/data', '.orca', 'orca-runtime.json'),
].filter(Boolean);

// 通过 unix socket 向 orcad 要 pairing offer（带 authToken）。
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    let rt;
    const found = RUNTIME_JSON.find((f) => fs.existsSync(f));
    try {
      if (!found) throw new Error('runtime json missing');
      rt = JSON.parse(fs.readFileSync(found, 'utf8'));
    } catch (e) {
      reject(new Error(`runtime json unreadable: ${e.message}`));
      return;
    }
    const unix = (rt.transports || []).find((t) => t.kind === 'unix');
    const sock = net.connect(unix ? unix.endpoint : path.join(path.dirname(found), `o-${rt.pid}.sock`));
    let buf = '';
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error('rpc timeout'));
    }, 4000);
    sock.on('connect', () => {
      sock.write(JSON.stringify({ v: 1, type: 'request', id: '1', method, params, authToken: rt.authToken }) + '\n');
    });
    sock.on('data', (d) => {
      buf += d.toString();
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      clearTimeout(timer);
      sock.destroy();
      try {
        const msg = JSON.parse(buf.slice(0, nl));
        if (msg.ok) resolve(msg.result);
        else reject(new Error(msg.error?.message || 'rpc error'));
      } catch (e) {
        reject(e);
      }
    });
    sock.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

// 把 offer 里的 endpoint 换成访问者实际使用的主机名，保证同源。
function rewriteEndpoint(offer, req) {
  const code = new URL(offer.pairingUrl).searchParams.get('code');
  const json = JSON.parse(Buffer.from(code, 'base64').toString('utf8'));
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const wsBase = `${proto === 'https' ? 'wss' : 'ws'}://${host}`;
  if ('endpoint' in json) json.endpoint = wsBase;
  if (Array.isArray(json.endpoints)) for (const e of json.endpoints) if (e && 'endpoint' in e) e.endpoint = wsBase;
  return Buffer.from(JSON.stringify(json), 'utf8').toString('base64');
}

// 每次请求现取一张票：配对票是一次性的，缓存 30s 会让同一张票被二次打开
// （回归与出图各开一次页面）用掉，页面随即报 "pairing link may have expired
// or already been used"，界面停留在未配对状态。
async function offer() {
  return rpc('pairing.createOffer', { scope: 'runtime' });
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
    return;
  }
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) {
    try {
      const o = await offer();
      const link = `orca://pair?code=${rewriteEndpoint(o, req)}`;
      res.writeHead(302, { location: `/web-index.html#pairing=${encodeURIComponent(link)}`, 'cache-control': 'no-store' });
      res.end();
      return;
    } catch (e) {
      console.error('[orcaide] pairing offer failed:', e.message);
    }
    res.writeHead(302, { location: '/web-index.html', 'cache-control': 'no-store' });
    res.end();
    return;
  }
  const up = http.request(
    { host: UPSTREAM, port: UP_PORT, method: req.method, path: req.url, headers: { ...req.headers, host: `${UPSTREAM}:${UP_PORT}` } },
    (ur) => {
      res.writeHead(ur.statusCode, ur.headers);
      ur.pipe(res);
    },
  );
  up.on('error', (e) => {
    console.error('[orcaide] upstream error:', e.message);
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
    res.end('bad gateway');
  });
  req.pipe(up);
});

server.on('upgrade', (req, socket, head) => {
  const up = net.connect(UP_PORT, UPSTREAM, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (const [k, v] of Object.entries(req.headers)) lines.push(`${k}: ${k === 'host' ? `${UPSTREAM}:${UP_PORT}` : v}`);
    up.write(lines.join('\r\n') + '\r\n\r\n');
    if (head && head.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});

// 不指定 host：Node 会双栈监听（::）并接受 IPv4 映射地址。
// 平台内部把 orcaide.cloud.lazycat.app.orcaide.lzcapp 解析成 IPv6，
// 只绑 0.0.0.0 会让上游 nginx 拿到 connection refused。
server.listen(LISTEN, () => console.log(`[orcaide] proxy listening on ${LISTEN} -> ${UPSTREAM}:${UP_PORT}`));
