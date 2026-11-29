import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createBrowserEngine } from '../server/browser.js';
import {
  approvedOrigin,
  publicIPv4,
  openSiteProxy,
} from '../server/browser-network.js';

test('browser network policy limits HTTPS tunnels to approved public destinations', async (t) => {
  for (const ip of [
    '::1',
    '127.1.2.3',
    '10.2.3.4',
    '100.64.0.1',
    '169.254.169.254',
    '192.168.0.1',
    '198.18.0.1',
    '224.1.2.3',
  ])
    assert.equal(publicIPv4(ip), false);
  assert.equal(publicIPv4('1.1.1.1'), true);
  for (const url of [
    'file:///etc/hosts',
    'https://localhost/',
    'http://example.com',
    'https://0x7f000001',
    'https://user@example.com',
    'https://example.com:8443',
    'https://name.local/',
  ])
    assert.throws(() => approvedOrigin(url));
  assert.equal(approvedOrigin('https://example.com/a'), 'https://example.com');
  const proxy = await openSiteProxy(['https://example.com']);
  t.after(() => proxy.close());
  const socket = net.connect(Number(new URL(proxy.url).port), '127.0.0.1');
  await once(socket, 'connect');
  const chunks = [];
  socket.on('data', (data) => chunks.push(data));
  socket.write('CONNECT 127.0.0.1:443 HTTP/1.1\r\nHost: 127.0.0.1:443\r\n\r\n');
  await once(socket, 'close');
  assert.equal(Buffer.concat(chunks).length, 0);
});

test(
  'sandboxed Chromium reopens a signed-in profile; separate profiles start signed out',
  { timeout: 90000 },
  async (t) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'multi8-engine-'));
    const engine = createBrowserEngine({ dataDir: dir });
    t.after(async () => {
      await engine.close();
      await rm(dir, { recursive: true, force: true });
    });
    const profileId = 'session-handoff';
    const params = { profileId, demo: true, url: 'https://example.com' };
    await engine.start(params);
    const signedOut = await engine.frame(profileId);
    assert.equal(signedOut.subarray(0, 2).toString('hex'), 'ffd8');
    await assert.rejects(
      engine.input(profileId, { type: 'key', key: 'Control+Shift+i' })
    );
    for (const url of [
      'https://outside.example',
      'https://name:password@notebook.multi8.invalid/',
      'file:///etc/hosts',
    ]) {
      await assert.rejects(engine.input(profileId, { type: 'navigate', url }), {
        status: 422,
      });
    }
    await engine.input(profileId, { type: 'navigate', url: '/' });
    assert.deepEqual(await engine.frame(profileId), signedOut);
    await engine.input(profileId, { type: 'key', key: 'Tab' });
    await engine.input(profileId, { type: 'key', key: 'Enter' });
    await delay(400);
    const signedIn = await engine.frame(profileId);
    assert.notDeepEqual(signedIn, signedOut);
    await engine.stop(profileId);
    await assert.rejects(engine.frame(profileId), { status: 410 });
    const store = path.join(dir, 'browser-storage');
    const files = (await readdir(store, { recursive: true })).filter((file) =>
      file.endsWith('.vault')
    );
    assert.equal(files.length, 1);
    const vault = await readFile(path.join(store, files[0]));
    assert.ok(
      !vault.includes(Buffer.from('notebook_session')) &&
        !vault.includes(Buffer.from('sample-workspace'))
    );
    const resumed = createBrowserEngine({ dataDir: dir });
    t.after(() => resumed.close());
    await resumed.start(params);
    assert.deepEqual(await resumed.frame(profileId), signedIn);
    await resumed.remove(profileId);
    await resumed.start({ ...params, profileId: 'isolated' });
    assert.deepEqual(await resumed.frame('isolated'), signedOut);
    await resumed.remove('isolated');
  }
);
