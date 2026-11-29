import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  acquireHost,
  openStore,
  makeDemo,
  getProfile,
  state,
  makeTicket,
  authenticate,
  createInvite,
  acceptInvite,
  login,
  fields,
} from '../server/core.js';

function workspace(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'multi8-data-test-'));
  const store = openStore(dir);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return store;
}

test('Account cookies expire and the API omits credential material', async (t) => {
  const s = workspace(t);
  const owner = makeDemo(s);
  const cookie = 'multi8_session=' + makeTicket(s, owner);
  const user = authenticate(s, cookie);
  assert.equal(user.id, owner.id);
  const metadata = state(s, user, true);
  assert.deepEqual(Object.keys(metadata.user).sort(), ['email', 'id', 'name', 'role']);
  assert.ok(metadata.members.every((row) => !('hash' in row)));
  assert.ok(!JSON.stringify(metadata).includes(user.ticketHash));
  s.run('UPDATE tickets SET expires=0 WHERE hash=?', user.ticketHash);
  assert.ok(!authenticate(s, cookie));
});

test('A replacement invite invalidates its predecessor and concurrent acceptance succeeds once', async (t) => {
  const s = workspace(t);
  const owner = makeDemo(s);
  const email = 'qa@example.test';
  const first = createInvite(s, owner, { email });
  const next = createInvite(s, owner, { email });
  const credentials = { name: 'Test member', password: 'local testing only, 01' };
  await assert.rejects(acceptInvite(s, { ...credentials, token: first.token }), { status: 410 });
  const results = await Promise.allSettled(
    [1, 2].map(() => acceptInvite(s, { ...credentials, token: next.token }))
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 410);
  const account = await login(s, { email, password: credentials.password });
  assert.equal(account.role, 'member');
  assert.throws(() => createInvite(s, account, { email: 'another@example.test' }), { status: 403 });
});

test('Workspace isolation applies to administrators, delegated managers, and audit records', (t) => {
  const s = workspace(t);
  const owner = makeDemo(s);
  const other = makeDemo(s);
  const { profiles, members } = state(s, owner, true);
  const member = s.one('SELECT * FROM users WHERE id=?', members[1].id);
  const privateProfile = profiles.find((row) => !row.sharedCount);
  assert.throws(() => getProfile(s, other, privateProfile.id), { status: 404 });
  assert.throws(() => getProfile(s, member, privateProfile.id), { status: 404 });
  s.run('INSERT INTO grants VALUES(?,?,?)', privateProfile.id, member.id, 'view');
  assert.throws(() => getProfile(s, member, privateProfile.id, 'manage'), { status: 403 });
  assert.ok(!state(s, member, true).audit.some((row) => row.detail === privateProfile.name));
  s.run(
    'UPDATE grants SET permission=? WHERE profileId=? AND userId=?',
    'manage',
    privateProfile.id,
    member.id
  );
  assert.equal(getProfile(s, member, privateProfile.id, 'manage').permission, 'manage');
  assert.ok(state(s, member, true).audit.some((row) => row.detail === privateProfile.name));
});

test('Origin permissions require exact public HTTPS sites and normalize duplicates', () => {
  const options = { name: 'Site', startUrl: 'https://work.example.org/home' };
  assert.deepEqual(
    fields({
      ...options,
      allowedOrigins: [
        'https://work.example.org',
        'https://cdn.example.org/',
        'https://cdn.example.org',
      ],
    }).allowedOrigins,
    ['https://cdn.example.org']
  );
  for (const raw of [
    'http://cdn.example.org',
    'https://localhost',
    'https://*.example.org',
    'https://cdn.example.org/path',
    'https://127.0.0.1',
    'https://login.example.org:8443',
  ]) {
    assert.throws(() => fields({ ...options, allowedOrigins: [raw] }), { status: 400 });
  }
});

test('The browser process limit counts pending launches and releases failed reservations', async (t) => {
  const { createBrowserEngine } = await import('../server/browser.js');
  const dataDir = mkdtempSync(path.join(tmpdir(), 'multi8-cap-test-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  for (const maxBrowsers of [-1, 0, 1.5, 33, NaN]) {
    assert.throws(() => createBrowserEngine({ dataDir, maxBrowsers }), /MULTI8_MAX_BROWSERS/);
  }
  const engine = createBrowserEngine({
    dataDir,
    maxBrowsers: 1,
    executablePath: path.join(dataDir, 'absent-browser'),
  });
  t.after(() => engine.close());
  const first = engine.start({ profileId: 'first', demo: true });
  const starting = assert.rejects(first, { status: 503 });
  await assert.rejects(engine.start({ profileId: 'second', demo: true }), { status: 429 });
  await starting;
  await assert.rejects(engine.start({ profileId: 'third', demo: true }), { status: 503 });
});

test('A second host cannot invalidate a running host’s browser leases', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'multi8-host-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const release = acquireHost(dir);
  try {
    assert.throws(() => acquireHost(dir), /already owns/);
  } finally {
    release();
  }
  const next = acquireHost(dir);
  next();
});
