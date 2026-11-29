import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { approvedOrigin } from './browser-network.js';

const derive = promisify(scrypt);
const hour = 3_600_000;
export const now = () => new Date().toISOString();
export const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const tokenHash = (value) => createHash('sha256').update(value).digest('hex');
export const clean = (v, max, label) => {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max || /[\x00-\x1f\x7f]/.test(v))
    fail(400, `Invalid ${label}.`);
  return v.trim();
};
function emailOf(raw) {
  const email = clean(raw, 254, 'email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
  return email;
}
export async function passwordHash(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 256)
    fail(400, 'Choose a password between 12 and 256 characters.');
  const salt = randomBytes(16).toString('hex');
  return salt + '.' + (await derive(value, salt, 64)).toString('hex');
}
async function matches(value, encoded) {
  if (typeof value !== 'string' || !value.length || value.length > 256) return false;
  const [salt, hash] = (encoded || '00000000000000000000000000000000.' + '0'.repeat(128)).split(
    '.'
  );
  const result = await derive(value, salt, 64);
  return timingSafeEqual(result, Buffer.from(hash, 'hex')) && !!encoded;
}

// Browser workers live in one host process. A distinct SQLite file lets the OS
// release this exclusive lock even when the host exits without a shutdown hook.
export function acquireHost(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(path.join(dir, 'browser-host.lock.sqlite'));
  try {
    lock.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE');
  } catch (err) {
    lock.close();
    if (err.errcode === 5)
      throw new Error('Another Multi8Browser host already owns this data directory.');
    throw err;
  }
  return () => lock.close();
}

export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dir, 'workspace.sqlite'));
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS spaces(id TEXT PRIMARY KEY, name TEXT NOT NULL, createdAt INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, wid TEXT NOT NULL REFERENCES spaces ON DELETE CASCADE, name TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, hash TEXT, UNIQUE(wid,email));
    CREATE INDEX IF NOT EXISTS login_email ON users(email) WHERE hash IS NOT NULL;
    CREATE TABLE IF NOT EXISTS tickets(hash TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY, wid TEXT NOT NULL REFERENCES spaces ON DELETE CASCADE, email TEXT NOT NULL, role TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, wid TEXT NOT NULL REFERENCES spaces ON DELETE CASCADE, ownerId TEXT NOT NULL REFERENCES users, name TEXT NOT NULL, "group" TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL, platform TEXT NOT NULL, startUrl TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS grants(profileId TEXT NOT NULL REFERENCES profiles ON DELETE CASCADE, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, permission TEXT NOT NULL, PRIMARY KEY(profileId,userId));
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, profileId TEXT NOT NULL UNIQUE REFERENCES profiles ON DELETE CASCADE, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE, ticketHash TEXT NOT NULL, startedAt TEXT NOT NULL, lastActive INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY, wid TEXT NOT NULL REFERENCES spaces ON DELETE CASCADE, actorId TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, profileId TEXT, at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS audit_space ON audit(wid,at);
  `);
  if (
    !db
      .prepare('PRAGMA table_info(profiles)')
      .all()
      .some((c) => c.name === 'allowedOrigins')
  ) {
    db.exec("ALTER TABLE profiles ADD COLUMN allowedOrigins TEXT NOT NULL DEFAULT '[]'");
  }
  const one = (q, ...args) => db.prepare(q).get(...args);
  const all = (q, ...args) => db.prepare(q).all(...args);
  const run = (q, ...args) => db.prepare(q).run(...args);
  const tx = (f) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = f();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  return { one, all, run, tx, close: () => db.close() };
}
function newUser(s, wid, name, email, role, hash) {
  const user = { id: randomUUID(), wid, name, email, role };
  s.run('INSERT INTO users VALUES(?,?,?,?,?,?)', user.id, wid, name, email, role, hash);
  return user;
}
export function audit(s, user, action, detail, pid = null) {
  s.run(
    'INSERT INTO audit VALUES(?,?,?,?,?,?,?,?)',
    randomUUID(),
    user.wid,
    user.id,
    user.name,
    action,
    detail,
    pid,
    now()
  );
}
export async function bootstrap(s, email, password) {
  if (s.one('SELECT 1 FROM users WHERE role=? AND hash IS NOT NULL', 'admin')) return;
  const normalized = emailOf(email);
  const hash = await passwordHash(password);
  s.tx(() => {
    const wid = randomUUID();
    s.run('INSERT INTO spaces VALUES(?,?,?)', wid, 'Team workspace', Date.now());
    const user = newUser(s, wid, 'Workspace admin', normalized, 'admin', hash);
    audit(s, user, 'Workspace created', 'Administrator account initialized');
  });
}
export async function login(s, body) {
  const email = emailOf(body.email);
  const user = s.one('SELECT * FROM users WHERE email=? AND hash IS NOT NULL', email);
  if (!(await matches(body.password, user?.hash))) fail(401, 'Incorrect email or password.');
  audit(s, user, 'Signed in', 'Workspace account');
  return user;
}
export function makeTicket(s, user) {
  const value = randomBytes(32).toString('base64url');
  s.run('INSERT INTO tickets VALUES(?,?,?)', tokenHash(value), user.id, Date.now() + 8 * hour);
  return value;
}
export function authenticate(s, cookie = '', name = 'multi8_session') {
  const matches = cookie
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + '='));
  if (matches.length !== 1) return null;
  const token = matches[0].slice(name.length + 1);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return s.one(
    'SELECT u.id,u.wid,u.name,u.email,u.role,t.hash AS ticketHash FROM users u INNER JOIN tickets t ON t.uid=u.id WHERE t.hash=? AND t.expires>?',
    tokenHash(token),
    Date.now()
  );
}

export function createInvite(s, user, body) {
  if (user.role !== 'admin') fail(403, 'Administrator access is required.');
  const email = emailOf(body.email),
    role = body.role ?? 'member';
  if (!['admin', 'member'].includes(role)) fail(400, 'Choose member or admin.');
  if (s.one('SELECT id FROM users WHERE wid=? AND email=?', user.wid, email))
    fail(409, 'This person is already a member.');
  const token = randomBytes(32).toString('base64url'),
    expires = Date.now() + 24 * hour;
  s.tx(() => {
    s.run('DELETE FROM invites WHERE wid=? AND email=?', user.wid, email);
    s.run(
      'INSERT INTO invites VALUES(?,?,?,?,?)',
      tokenHash(token),
      user.wid,
      email,
      role,
      expires
    );
    audit(s, user, 'Invitation created', email);
  });
  return { token, email, expiresAt: new Date(expires).toISOString() };
}
export async function acceptInvite(s, body) {
  const name = clean(body.name, 80, 'name');
  if (typeof body.token !== 'string' || !/^[\w-]{43}$/.test(body.token))
    fail(400, 'Invalid invitation.');
  const digest = tokenHash(body.token);
  if (!s.one('SELECT 1 FROM invites WHERE hash=? AND expires>?', digest, Date.now()))
    fail(410, 'This invitation has expired or was used.');
  const hash = await passwordHash(body.password);
  return s.tx(() => {
    const invite = s.one('SELECT * FROM invites WHERE hash=? AND expires>?', digest, Date.now());
    if (!invite) fail(410, 'This invitation has expired or was used.');
    if (s.one('SELECT id FROM users WHERE wid=? AND email=?', invite.wid, invite.email))
      fail(409, 'Already a member.');
    s.run('DELETE FROM invites WHERE hash=?', digest);
    const user = newUser(s, invite.wid, name, invite.email, invite.role, hash);
    audit(s, user, 'Invitation accepted', 'Joined the workspace');
    return user;
  });
}
const colors = new Set([
  'violet',
  'blue',
  'green',
  'amber',
  'pink',
  'teal',
  'orange',
  'purple',
  'slate',
  'indigo',
]);
const icons = new Set([
  'globe',
  'shopping-bag',
  'megaphone',
  'chart',
  'figma',
  'package',
  'briefcase',
  'notebook',
  'code',
]);

export function fields(body, existing = {}) {
  const str = (key, fallback, n = 40) => clean(body[key] ?? existing[key] ?? fallback, n, key);
  const color = str('color', 'blue');
  const icon = str('icon', 'globe');
  if (!colors.has(color) || !icons.has(icon))
    fail(400, 'Choose a supported profile color and icon.');
  let url;
  try {
    url = new URL(str('startUrl', 'https://example.com/', 2048));
    approvedOrigin(url.href);
  } catch {
    fail(400, 'Enter a public HTTPS start URL on the standard port.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search)
    fail(400, 'Use an HTTPS URL without credentials, query, or fragment.');
  const extra = body.allowedOrigins ?? existing.allowedOrigins ?? [];
  if (!Array.isArray(extra) || extra.length > 16)
    fail(400, 'Specify up to 16 additional HTTPS origins.');
  const allowedOrigins = new Set();
  for (const raw of extra) {
    try {
      const site = new URL(clean(raw, 260, 'origin'));
      if (site.pathname !== '/' || site.search || site.hash || site.hostname.includes('*'))
        throw new Error();
      const origin = approvedOrigin(site.href);
      if (origin !== url.origin) allowedOrigins.add(origin);
    } catch {
      fail(400, 'Additional origins must be exact public HTTPS sites without paths or wildcards.');
    }
  }
  return {
    allowedOrigins: [...allowedOrigins].sort(),
    name: str('name', '', 80),
    group: str('group', 'General', 64),
    color,
    icon,
    platform: str('platform', 'Chromium'),
    startUrl: url.href,
  };
}
export function addProfile(s, user, body) {
  const p = fields(body);
  if (s.one('SELECT COUNT(*) AS n FROM profiles WHERE wid=?', user.wid).n >= 200)
    fail(409, 'The workspace has reached its profile limit.');
  const id = randomUUID(),
    at = now();
  s.run(
    'INSERT INTO profiles(id,wid,ownerId,name,"group",color,icon,platform,startUrl,createdAt,updatedAt,allowedOrigins) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    id,
    user.wid,
    user.id,
    p.name,
    p.group,
    p.color,
    p.icon,
    p.platform,
    p.startUrl,
    at,
    at,
    JSON.stringify(p.allowedOrigins)
  );
  audit(s, user, 'Profile created', p.name, id);
  return { id, ...p };
}
const ranks = { view: 1, use: 2, manage: 3 };
export function getProfile(s, user, id, level = 'view') {
  const profile = s.one(
    'SELECT p.*, g.permission FROM profiles p LEFT JOIN grants g ON g.profileId=p.id AND g.userId=? WHERE p.id=? AND p.wid=?',
    user.id,
    id,
    user.wid
  );
  if (!profile) fail(404, 'Profile unavailable.');
  if (user.role === 'admin' || profile.ownerId === user.id) profile.permission = 'manage';
  if (!profile.permission) fail(404, 'Profile unavailable.');
  if (ranks[profile.permission] < ranks[level])
    fail(403, 'This action needs a higher profile permission.');
  profile.allowedOrigins = JSON.parse(profile.allowedOrigins);
  return profile;
}
export function state(s, user, demo) {
  const profiles = s.all(
    `SELECT p.id,p.name,p."group",p.color,p.icon,p.platform,p.createdAt,p.updatedAt,p.ownerId,p.startUrl,p.allowedOrigins,
      CASE WHEN ?='admin' OR p.ownerId=? THEN 'manage' ELSE g.permission END AS permission,
      CASE WHEN sessions.ready=1 THEN 'Running' ELSE 'Ready' END AS status,
      (SELECT COUNT(*) FROM grants WHERE profileId=p.id) AS sharedCount
      FROM profiles p LEFT JOIN grants g ON g.profileId=p.id AND g.userId=? LEFT JOIN sessions ON sessions.profileId=p.id
      WHERE p.wid=? AND (?='admin' OR p.ownerId=? OR g.permission IS NOT NULL) ORDER BY p.createdAt DESC,p.rowid DESC`,
    user.role,
    user.id,
    user.id,
    user.wid,
    user.role,
    user.id
  );
  for (const profile of profiles) profile.allowedOrigins = JSON.parse(profile.allowedOrigins);
  const ids = new Map(profiles.map((p) => [p.id, p]));
  const members = s.all(
    'SELECT id,name,email,role FROM users WHERE wid=? ORDER BY rowid',
    user.wid
  );
  const grants = s
    .all('SELECT g.* FROM grants g JOIN profiles p ON p.id=g.profileId WHERE p.wid=?', user.wid)
    .filter((g) => ids.get(g.profileId)?.permission === 'manage' || g.userId === user.id);
  const sessions = s
    .all(
      'SELECT s.id,s.profileId,s.userId,s.startedAt,s.ticketHash FROM sessions s JOIN profiles p ON p.id=s.profileId WHERE p.wid=? AND s.ready=1',
      user.wid
    )
    .filter((r) => ids.has(r.profileId))
    .map(({ ticketHash, ...r }) => ({
      ...r,
      canOpen: r.userId === user.id && ticketHash === user.ticketHash,
      canEnd: r.userId === user.id || ids.get(r.profileId)?.permission === 'manage',
    }));
  const entries = s.all(
    `SELECT a.id,a.actor,a.action,a.detail,a.at FROM audit a WHERE a.wid=? AND (?='admin' OR a.actorId=? OR EXISTS(SELECT 1 FROM profiles p LEFT JOIN grants g ON g.profileId=p.id AND g.userId=? WHERE p.id=a.profileId AND (p.ownerId=? OR g.permission='manage'))) ORDER BY a.rowid DESC LIMIT 300`,
    user.wid,
    user.role,
    user.id,
    user.id,
    user.id
  );
  const { id, name, email, role } = user;
  return {
    user: { id, name, email, role },
    workspace: s.one('SELECT id,name FROM spaces WHERE id=?', user.wid),
    demo,
    profiles,
    members,
    grants,
    sessions,
    audit: entries,
  };
}
export function makeDemo(s) {
  return s.tx(() => {
    const wid = randomUUID();
    s.run('INSERT INTO spaces VALUES(?,?,?)', wid, 'Studio workspace', Date.now());
    const owner = newUser(s, wid, 'Alex Morgan', 'alex@example.test', 'admin', null);
    const maya = newUser(s, wid, 'Maya Chen', 'maya@example.test', 'member', null);
    const theo = newUser(s, wid, 'Theo Brooks', 'theo@example.test', 'member', null);
    const seeds = [
      ['Shopify Admin', 'Commerce', 'green', 'shopping-bag'],
      ['Meta Business', 'Marketing', 'blue', 'megaphone'],
      ['Google Analytics', 'Analytics', 'orange', 'chart'],
      ['Figma Workspace', 'Design', 'purple', 'figma'],
      ['Amazon Seller', 'Commerce', 'amber', 'package'],
      ['LinkedIn Campaigns', 'Marketing', 'blue', 'briefcase'],
      ['Notion Studio', 'Operations', 'slate', 'notebook'],
      ['GitHub Projects', 'Engineering', 'indigo', 'code'],
    ];
    for (const [i, [name, group, color, icon]] of [...seeds.entries()].reverse()) {
      const p = addProfile(s, owner, { name, group, color, icon, platform: 'Chromium' });
      if (i < 3)
        s.run(
          'INSERT INTO grants VALUES(?,?,?)',
          p.id,
          [maya, theo][i % 2].id,
          i === 1 ? 'view' : 'use'
        );
    }
    audit(s, owner, 'Workspace created', 'Sample profiles are ready');
    return owner;
  });
}
