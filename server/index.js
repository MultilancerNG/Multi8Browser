import http from 'node:http';
import https from 'node:https';
import { readFileSync, createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  openStore,
  acquireHost,
  fail,
  now,
  authenticate,
  bootstrap,
  makeTicket,
  makeDemo,
  login,
  createInvite,
  acceptInvite,
  addProfile,
  fields,
  getProfile,
  audit,
  state,
} from './core.js';
import { createBrowserEngine } from './browser.js';
import { handleMcp } from './mcp.js';

import { dataLocation, prepareWindowsTemp, protectWindowsDirectory } from './platform.js';

if (process.platform !== 'win32') process.umask(0o077);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const production = process.env.NODE_ENV === 'production';
const demo = process.env.DEMO_MODE === undefined ? !production : process.env.DEMO_MODE === '1';
const cert = process.env.MULTI8_TLS_CERT,
  key = process.env.MULTI8_TLS_KEY;
const host = process.env.HOST || '127.0.0.1',
  port = Number(process.env.PORT || 3001);
if (Boolean(cert) !== Boolean(key)) throw new Error('Set both MULTI8_TLS_CERT and MULTI8_TLS_KEY.');
if (!cert && (!demo || !['127.0.0.1', 'localhost', '::1'].includes(host)))
  throw new Error('HTTPS is required. Configure MULTI8_TLS_CERT and MULTI8_TLS_KEY.');
const origin = process.env.MULTI8_PUBLIC_ORIGIN
  ? new URL(process.env.MULTI8_PUBLIC_ORIGIN).origin
  : null;
const dataDir = path.resolve(
  dataLocation(root),
  demo ? 'demo' : 'team'
);
if (process.platform === 'win32') await protectWindowsDirectory(dataDir);
const releaseHost = acquireHost(dataDir);
if (process.platform === 'win32') await prepareWindowsTemp(dataDir);
const s = openStore(dataDir);
if (!demo) await bootstrap(s, process.env.MULTI8_ADMIN_EMAIL, process.env.MULTI8_ADMIN_PASSWORD);
const cookieName = cert ? '__Host-multi8_session' : 'multi8_session';
const profilesDir = path.join(dataDir, 'profiles');
const engine = createBrowserEngine({
  dataDir: profilesDir,
  maxBrowsers: Number(process.env.MULTI8_MAX_BROWSERS ?? 6),
});
const dist = path.join(root, 'dist');
const expireIdleMs = 30 * 60_000;
const locks = new Map();
const rateLimits = new Map();

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
function auth(req) {
  return authenticate(s, req.headers.cookie, cookieName);
}
function setSession(res, user) {
  const value = makeTicket(s, user);
  res.setHeader(
    'Set-Cookie',
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${cert ? '; Secure' : ''}`
  );
}
function limit(req, key, max) {
  const id = key + ' ' + req.socket.remoteAddress;
  const entry = rateLimits.get(id);
  if (!entry || entry.until <= Date.now())
    rateLimits.set(id, { n: 1, until: Date.now() + 600_000 });
  else if (++entry.n > max) fail(429, 'Too many attempts. Try again in ten minutes.');
}
async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json')
    fail(415, 'Send an application/json request.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32768) fail(413, 'Request is too large.');
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString() || '{}');
  } catch {
    fail(400, 'Invalid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    fail(400, 'Expected a JSON object.');
  return parsed;
}
function verifyOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Cross-site access is forbidden.');
  const incoming = req.headers.origin;
  if (!incoming) return;
  // Local development may use an HTTPS preview of the loopback demo proxy.
  const allowed = origin || `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;
  if (incoming !== allowed && !(demo && !origin && incoming === 'https://' + req.headers.host))
    fail(403, 'Untrusted request origin.');
}
function queue(id, operation) {
  const previous = locks.get(id) || Promise.resolve();
  const result = previous.then(operation);
  const tail = result.catch(() => {});
  locks.set(id, tail);
  tail.then(() => {
    if (locks.get(id) === tail) locks.delete(id);
  });
  return result;
}
function sessionAccess(req, sid, control = false) {
  const user = auth(req);
  if (!user) fail(401, 'Sign in to the workspace.');
  const session = s.one(
    'SELECT * FROM sessions WHERE id=? AND ready=1 AND lastActive>?',
    sid,
    Date.now() - expireIdleMs
  );
  if (!session) fail(404, 'Session has ended.');
  getProfile(s, user, session.profileId, control ? 'use' : 'view');
  if (session.userId !== user.id || session.ticketHash !== user.ticketHash)
    fail(403, 'Open a session with your own sign-in.');
  return { user, session };
}
function closeSession(session, user, action) {
  const removed = s.tx(() => {
    if (!s.run('DELETE FROM sessions WHERE id=?', session.id).changes) return false;
    const actor = user || s.one('SELECT * FROM users WHERE id=?', session.userId);
    if (actor)
      audit(
        s,
        actor,
        action,
        s.one('SELECT name FROM profiles WHERE id=?', session.profileId)?.name || 'Browser session',
        session.profileId
      );
    return true;
  });
  if (!removed) return Promise.resolve();
  return queue(session.profileId, () => engine.stop(session.profileId));
}
async function openSession(req, user, id) {
  getProfile(s, user, id);
  return queue(id, async () => {
    const live = auth(req);
    if (!live) fail(401, 'Sign in to the workspace.');
    const p = getProfile(s, live, id);
    const existing = s.one('SELECT * FROM sessions WHERE profileId=?', id);
    if (existing) {
      if (
        existing.userId === live.id &&
        existing.ticketHash === live.ticketHash &&
        existing.ready &&
        existing.lastActive > Date.now() - expireIdleMs
      )
        return { id: existing.id, profileId: id, userId: live.id, startedAt: existing.startedAt };
      fail(409, 'This profile already has an open session. End it before starting another.');
    }
    const session = { id: randomUUID(), profileId: id, userId: live.id, startedAt: now() };
    s.run(
      'INSERT INTO sessions VALUES(?,?,?,?,?,?,0)',
      session.id,
      id,
      live.id,
      live.ticketHash,
      session.startedAt,
      Date.now()
    );
    try {
      await engine.start({
        profileId: id,
        url: p.startUrl,
        allowedOrigins: p.allowedOrigins,
        demo,
      });
      if (!auth(req) || !s.one('SELECT 1 FROM sessions WHERE id=?', session.id))
        fail(403, 'Session access changed.');
      getProfile(s, live, id);
      s.tx(() => {
        s.run('UPDATE sessions SET ready=1 WHERE id=?', session.id);
        audit(s, live, 'Session opened', p.name, id);
      });
      return session;
    } catch (e) {
      s.run('DELETE FROM sessions WHERE id=?', session.id);
      await engine.stop(id).catch(() => {});
      if (!e.status) {
        console.warn('Browser could not start:', e.name);
        fail(503, 'Browser unavailable. Check the host browser and sandbox configuration.');
      }
      throw e;
    }
  });
}
async function cleanup() {
  const ended = s.all(
    'SELECT s.* FROM sessions s LEFT JOIN tickets t ON t.hash=s.ticketHash WHERE t.hash IS NULL OR t.expires<=? OR s.lastActive<=?',
    Date.now(),
    Date.now() - expireIdleMs
  );
  await Promise.all(ended.map((row) => closeSession(row, null, 'Session expired')));
  s.run('DELETE FROM tickets WHERE expires<=?', Date.now());
  s.run('DELETE FROM invites WHERE expires<=?', Date.now());
  for (const [k, v] of rateLimits) if (v.until <= Date.now()) rateLimits.delete(k);
  if (demo) {
    const old = s.all(
      'SELECT id FROM spaces WHERE createdAt<? AND id NOT IN (SELECT u.wid FROM users u JOIN tickets t ON t.uid=u.id) AND id NOT IN (SELECT wid FROM invites)',
      Date.now() - 86_400_000
    );
    for (const space of old) {
      const profiles = s.all('SELECT id FROM profiles WHERE wid=?', space.id);
      s.run('DELETE FROM spaces WHERE id=?', space.id);
      for (const p of profiles) await engine.remove(p.id);
    }
  }
}
// Browser workers belong to this process. A restart invalidates outstanding leases.
for (const session of s.all('SELECT * FROM sessions')) {
  const actor = s.one('SELECT * FROM users WHERE id=?', session.userId);
  if (actor) audit(s, actor, 'Session ended', 'Browser host restarted', session.profileId);
}
s.run('DELETE FROM sessions');
const cleaner = setInterval(
  () => cleanup().catch((e) => console.warn('Session cleanup failed:', e.name)),
  30_000
);
cleaner.unref();

async function secureApi(req, res, pathname) {
  verifyOrigin(req);
  const method = req.method;
  if (pathname === '/mcp')
    return handleMcp(req, res, {
      state: () => {
        const u = auth(req);
        return u ? state(s, u, demo) : null;
      },
      allowLocalHttp: demo,
    });
  if (method === 'GET' && pathname === '/api/health') return json(res, 200, { ok: true });
  const body = method === 'GET' || method === 'HEAD' ? {} : await readJson(req);
  let user = auth(req);
  if (pathname === '/api/login' && method === 'POST') {
    limit(req, 'login', 40);
    const account = await login(s, body);
    setSession(res, account);
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/accept' && method === 'POST') {
    limit(req, 'accept', 40);
    const account = await acceptInvite(s, body);
    setSession(res, account);
    return json(res, 201, { ok: true });
  }
  if (!user && demo && method === 'GET' && pathname === '/api/state') {
    limit(req, 'demo', 100);
    user = makeDemo(s);
    setSession(res, user);
  }
  if (!user) fail(401, 'Sign in to the workspace.');
  if (pathname === '/api/state' && method === 'GET') return json(res, 200, state(s, user, demo));
  if (pathname === '/api/logout' && method === 'POST') {
    const sessions = s.all('SELECT * FROM sessions WHERE ticketHash=?', user.ticketHash);
    s.run('DELETE FROM tickets WHERE hash=?', user.ticketHash);
    res.setHeader(
      'Set-Cookie',
      `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${cert ? '; Secure' : ''}`
    );
    audit(s, user, 'Signed out', 'Workspace account');
    await Promise.all(sessions.map((item) => closeSession(item, user, 'Session ended')));
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/invites' && method === 'POST')
    return json(res, 201, createInvite(s, user, body));
  if (pathname === '/api/profiles' && method === 'POST')
    return json(
      res,
      201,
      s.tx(() => addProfile(s, user, body))
    );
  let match = /^\/api\/profiles\/([\w-]+)$/.exec(pathname);
  if (match && ['PATCH', 'DELETE'].includes(method)) {
    const id = match[1],
      p = getProfile(s, user, id, 'manage');
    if (method === 'PATCH') {
      const f = fields(body, p);
      if (
        (f.startUrl !== p.startUrl ||
          JSON.stringify(f.allowedOrigins) !== JSON.stringify(p.allowedOrigins)) &&
        s.one('SELECT id FROM sessions WHERE profileId=?', id)
      )
        fail(409, 'End the session before changing its approved sites.');
      s.tx(() => {
        s.run(
          'UPDATE profiles SET name=?,"group"=?,color=?,icon=?,platform=?,startUrl=?,allowedOrigins=?,updatedAt=? WHERE id=?',
          f.name,
          f.group,
          f.color,
          f.icon,
          f.platform,
          f.startUrl,
          JSON.stringify(f.allowedOrigins),
          now(),
          id
        );
        audit(s, user, 'Profile updated', f.name, id);
      });
    } else {
      const session = s.one('SELECT * FROM sessions WHERE profileId=?', id);
      const closing = session ? closeSession(session, user, 'Session ended') : Promise.resolve();
      s.tx(() => {
        s.run('DELETE FROM profiles WHERE id=?', id);
        audit(s, user, 'Profile deleted', p.name, id);
      });
      // A deleted profile needs no final browser checkpoint. Still purge the
      // vault if the previous worker failed while saving that checkpoint.
      await closing.catch((err) =>
        console.warn('Browser checkpoint failed during removal:', err.name)
      );
      await queue(id, () => engine.remove(id));
    }
    return json(res, 200, { ok: true });
  }
  match = /^\/api\/profiles\/([\w-]+)\/grants\/([\w-]+)$/.exec(pathname);
  if (match && ['PUT', 'DELETE'].includes(method)) {
    const [, id, uid] = match,
      p = getProfile(s, user, id, 'manage');
    const member = s.one('SELECT * FROM users WHERE wid=? AND id=?', user.wid, uid);
    if (!member) fail(404, 'Member unavailable.');
    if (uid === p.ownerId || member.role === 'admin')
      fail(400, 'Owners and administrators already manage this profile.');
    if (method === 'PUT' && !['view', 'use', 'manage'].includes(body.permission))
      fail(400, 'Choose view, use, or manage.');
    const prior = s.one('SELECT permission FROM grants WHERE profileId=? AND userId=?', id, uid);
    const permission = method === 'PUT' ? body.permission : undefined;
    if (prior?.permission === permission) return json(res, 200, { ok: true });
    s.tx(() => {
      if (method === 'PUT') {
        s.run(
          'INSERT INTO grants VALUES(?,?,?) ON CONFLICT(profileId,userId) DO UPDATE SET permission=excluded.permission',
          id,
          uid,
          body.permission
        );
      } else s.run('DELETE FROM grants WHERE profileId=? AND userId=?', id, uid);
      audit(
        s,
        user,
        method === 'PUT' ? 'Access granted' : 'Access revoked',
        `${member.name} · ${p.name}${method === 'PUT' ? ' · ' + body.permission : ''}`,
        id
      );
    });
    const active = s.one('SELECT * FROM sessions WHERE profileId=? AND userId=?', id, uid);
    if (active) await closeSession(active, user, 'Session ended after permission change');
    return json(res, 200, { ok: true });
  }
  match = /^\/api\/profiles\/([\w-]+)\/sessions$/.exec(pathname);
  if (match && method === 'POST') return json(res, 201, await openSession(req, user, match[1]));
  match = /^\/api\/sessions\/([\w-]+)(?:\/(frame|input))?$/.exec(pathname);
  if (match) {
    const [, sid, action] = match;
    if (!action && method === 'DELETE') {
      const session = s.one('SELECT * FROM sessions WHERE id=?', sid);
      if (!session) fail(404, 'Session has ended.');
      getProfile(s, user, session.profileId, session.userId === user.id ? 'view' : 'manage');
      await closeSession(session, user, 'Session ended');
      return json(res, 200, { ok: true });
    }
    if ((action === 'frame' && method === 'GET') || (action === 'input' && method === 'POST')) {
      const control = action === 'input';
      const { session } = sessionAccess(req, sid, control);
      s.run('UPDATE sessions SET lastActive=? WHERE id=?', Date.now(), sid);
      if (control) {
        await engine.input(session.profileId, body);
        return json(res, 200, { ok: true });
      }
      const jpeg = await engine.frame(session.profileId);
      sessionAccess(req, sid);
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(jpeg);
    }
  }
  fail(404, 'Unknown API route.');
}
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
};
function serveStatic(req, res, pathname) {
  if (!['GET', 'HEAD'].includes(req.method)) fail(405, 'Use GET or HEAD.');
  let file = path.resolve(dist, '.' + decodeURIComponent(pathname));
  if (file !== dist && !file.startsWith(dist + path.sep)) fail(404, 'File unavailable.');
  if (pathname === '/' || !path.extname(file)) file = path.join(dist, 'index.html');
  let stat;
  try {
    stat = statSync(file);
  } catch {
    fail(404, 'File unavailable. Build the frontend with npm run build.');
  }
  if (!stat.isFile()) fail(404, 'File unavailable.');
  res.writeHead(200, {
    'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
    'Content-Length': stat.size,
  });
  if (req.method === 'HEAD') res.end();
  else
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
}
async function handle(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'"
  );
  if (cert) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname.startsWith('/api/') || pathname === '/mcp') await secureApi(req, res, pathname);
    else serveStatic(req, res, pathname);
  } catch (e) {
    if (!e.status) console.warn('Request failed:', e.name, e.code || '');
    if (res.headersSent) return res.destroy();
    json(res, e.status || 500, { error: e.status ? e.message : 'Request could not be completed.' });
  }
}
const server = cert
  ? https.createServer(
      { cert: readFileSync(cert), key: readFileSync(key), minVersion: 'TLSv1.2' },
      handle
    )
  : http.createServer(handle);
server.requestTimeout = 20_000;
server.headersTimeout = 12_000;
server.listen(port, host, () => {
  const hostname = host.includes(':') ? '[' + host + ']' : host;
  const url = `${cert ? 'https' : 'http'}://${hostname}:${server.address().port}`;
  console.log(`Multi8Browser listening at ${url} (${demo ? 'demo' : 'team'})`);
  if (process.connected) process.send({ type: 'ready', url }, () => {});
});
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(cleaner);
  const fallback = setTimeout(() => process.exit(1), 15_000);
  fallback.unref();
  await new Promise((resolve) => server.close(resolve));
  await engine.close();
  s.close();
  releaseHost();
  if (process.connected) process.disconnect();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
if (process.send) {
  process.on('message', (message) => {
    if (message?.type === 'shutdown') void shutdown();
  });
  process.once('disconnect', shutdown);
}
