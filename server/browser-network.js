import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { once } from 'node:events';

const reserved = new net.BlockList();
for (const [base, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
])
  reserved.addSubnet(base, prefix, 'ipv4');

export function publicIPv4(ip) {
  return net.isIPv4(ip) && !reserved.check(ip, 'ipv4');
}

export function approvedOrigin(raw) {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname.includes('.') ||
    url.hostname.endsWith('.') ||
    url.hostname.endsWith('.localhost') ||
    url.hostname.endsWith('.local') ||
    (net.isIP(url.hostname) && !publicIPv4(url.hostname))
  ) {
    throw new Error('Choose a public HTTPS site on its standard port.');
  }
  return url.origin;
}

// A trusted deployment proxy can supply DNS and public egress in managed networks.
// Only the operator (never a profile) can opt specific origins into this path.
export function configuredEgress() {
  const raw = process.env.MULTI8_BROWSER_PROXY_URL;
  if (!raw) return;
  const endpoint = new URL(raw === 'system' ? process.env.HTTPS_PROXY : raw);
  if (
    !['https:', 'http:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== '/' ||
    endpoint.search ||
    endpoint.hash
  )
    throw new Error('Invalid browser egress proxy configuration.');
  const origins = (process.env.MULTI8_BROWSER_PROXY_ORIGINS || '')
    .split(',')
    .filter(Boolean)
    .map((value) => approvedOrigin(value.trim()));
  if (!origins.length)
    throw new Error('Configure trusted public browser proxy origins.');
  return { endpoint, origins: new Set(origins) };
}

// A separate loopback proxy for each browser. Pin validated A records at connect time
// so a second DNS lookup cannot resolve an approved name to an internal address.
export async function openSiteProxy(origins, egress) {
  const names = new Set(origins.map((origin) => new URL(origin).hostname));
  const sockets = new Set();
  let closed = false;
  const server = http.createServer((_req, res) => {
    res.writeHead(403, { Connection: 'close' });
    res.end();
  });
  function track(socket) {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
    socket.setTimeout(120000, () => socket.destroy());
  }
  server.on('connection', track);
  server.on('connect', async (req, client, head) => {
    const match = /^([a-z\d.-]+):443$/i.exec(req.url);
    if (!match || !names.has(match[1].toLowerCase())) return client.destroy();
    const relay = (upstream) => {
      if (closed || client.destroyed) return upstream.destroy();
      track(upstream);
      client.once('close', () => upstream.destroy());
      upstream.once('close', () => client.destroy());
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    };
    if (egress) {
      if (!egress.origins.has('https://' + match[1].toLowerCase()))
        return client.destroy();
      const request = (
        egress.endpoint.protocol === 'https:' ? https : http
      ).request({
        host: egress.endpoint.hostname,
        port:
          egress.endpoint.port ||
          (egress.endpoint.protocol === 'https:' ? 443 : 80),
        method: 'CONNECT',
        path: req.url,
        headers: { Host: req.url },
        agent: false,
        timeout: 10000,
      });
      request.on('timeout', () => request.destroy());
      request.on('error', () => client.destroy());
      request.on('connect', (resp, socket, bytes) => {
        if (resp.statusCode !== 200 || bytes.length) {
          socket.destroy();
          client.destroy();
          return;
        }
        relay(socket);
      });
      client.once('close', () => request.destroy());
      request.end();
      return;
    }
    try {
      const [{ address }] = await lookup(match[1], { family: 4, all: true });
      if (closed || client.destroyed || !publicIPv4(address))
        return client.destroy();
      const upstream = net.connect({ host: address, port: 443 });
      upstream.once('error', () => client.destroy());
      upstream.setTimeout(10000, () => upstream.destroy());
      upstream.once('connect', () => relay(upstream));
    } catch {
      client.destroy();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close() {
      closed = true;
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
