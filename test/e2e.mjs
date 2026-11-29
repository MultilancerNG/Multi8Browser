import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import https from 'node:https';
import net from 'node:net';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium, devices } from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const ownerEmail = 'owner@multi8.example';
const memberEmail = 'member@multi8.example';

async function availablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

function getHealth(url, cert) {
  return new Promise((resolve, reject) => {
    https
      .get(url + '/api/health', { ca: cert, timeout: 2000 }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve(res.statusCode === 200 && JSON.parse(body).ok));
      })
      .on('error', reject);
  });
}

async function instance(t, demo) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multi8-e2e-'));
  let server;
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
      if (server && server.exitCode === null && !server.signalCode) {
        const exited = once(server, 'exit');
        server.kill('SIGTERM');
        const timer = setTimeout(() => server.kill('SIGKILL'), 2000);
        try {
          await exited;
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  const certPath = path.join(dir, 'cert.pem');
  const keyPath = path.join(dir, 'key.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=IP:127.0.0.1,DNS:localhost',
    ],
    { stdio: 'ignore' }
  );
  const cert = await readFile(certPath);
  const publicKey = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const pin = createHash('sha256').update(publicKey).digest('base64');
  const port = await availablePort();
  const url = 'https://127.0.0.1:' + port;
  const password = randomBytes(24).toString('base64url');
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DEMO_MODE: demo ? '1' : '0',
      HOST: '127.0.0.1',
      PORT: String(port),
      MULTI8_DATA_DIR: path.join(dir, 'data'),
      MULTI8_ADMIN_EMAIL: ownerEmail,
      MULTI8_ADMIN_PASSWORD: password,
      MULTI8_TLS_CERT: certPath,
      MULTI8_TLS_KEY: keyPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (data) => {
    log = (log + data).slice(-4096);
  });
  server.stderr.on('data', (data) => {
    log = (log + data).slice(-4096);
  });
  let ready = false;
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    if (await getHealth(url, cert).catch(() => false)) {
      ready = true;
      break;
    }
    await delay(100);
  }
  assert.ok(ready, 'HTTPS backend readiness failed: ' + log);
  const executablePath =
    process.env.CHROMIUM_PATH ||
    (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : chromium.executablePath());
  browser = await chromium.launch({ executablePath, args: ['--ignore-certificate-errors-spki-list=' + pin] });
  return { browser, url, password };
}

async function pageFor(browser, mobile) {
  const options = mobile
    ? { ...devices['Pixel 7'], deviceScaleFactor: 1 }
    : { viewport: { width: 1440, height: 960 } };
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (response) => {
    const resource = response.request().resourceType();
    if (response.status() >= 400 && !['fetch', 'xhr'].includes(resource)) {
      errors.push(resource + ' returned ' + response.status() + ' at ' + new URL(response.url()).pathname);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('Failed to load resource:')) errors.push(msg.text());
  });
  page.setDefaultTimeout(8000);
  return { page, context, errors };
}

async function capture(page, size) {
  const dir = process.env.MULTI8_SCREENSHOT_DIR;
  if (dir) {
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, 'multi8-' + size + '.png'), animations: 'disabled' });
  }
}

async function state(page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/state');
    if (!response.ok) throw new Error('Could not read workspace, HTTP ' + response.status);
    return response.json();
  });
}

async function assertLayout(page) {
  const layout = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    overlays: document.querySelectorAll('vite-error-overlay, nextjs-portal').length,
    secure: window.isSecureContext,
  }));
  assert.equal(layout.overlays, 0);
  assert.ok(layout.secure);
  assert.ok(layout.content <= layout.width + 1, 'Document overflows horizontally: ' + JSON.stringify(layout));
}

test('Demo profile manager renders and isolates desktop and touch workspaces', async (t) => {
  const { browser, url } = await instance(t, true);
  const workspaceIds = [];
  for (const mobile of [false, true]) {
    const { page, context, errors } = await pageFor(browser, mobile);
    await page.goto(url);
    await page.getByRole('heading', { name: /browser profiles/i }).waitFor();
    assert.match(await page.title(), /multi8browser/i);
    assert.equal(new URL(page.url()).origin, url);
    const data = await state(page);
    workspaceIds.push(data.workspace.id);
    assert.ok(data.demo && data.profiles.length);
    if (mobile) {
      const manifest = await page.evaluate(async () => {
        const doc = await (await fetch(document.querySelector('link[rel=manifest]').href)).json();
        const icons = await Promise.all(
          doc.icons.map(async (icon) => {
            const image = await createImageBitmap(await (await fetch(icon.src)).blob());
            return image.width + 'x' + image.height === icon.sizes;
          })
        );
        return { name: doc.name, display: doc.display, icons };
      });
      assert.equal(manifest.name, 'Multi8Browser');
      assert.equal(manifest.display, 'standalone');
      assert.ok(manifest.icons.length && manifest.icons.every(Boolean));
    }
    await assertLayout(page);
    await capture(page, mobile ? 'mobile' : 'desktop');
    const themeSwitch = page.getByRole('button', { name: /Switch to (dark|light) mode/i });
    const targetTheme = (await themeSwitch.getAttribute('aria-label'))
      .match(/(dark|light)/i)[0]
      .toLowerCase();
    await themeSwitch.click();
    const opposite = targetTheme === 'dark' ? 'light' : 'dark';
    await page.reload();
    await page.getByRole('button', { name: 'Switch to ' + opposite + ' mode' }).waitFor();
    await page.getByRole('heading', { name: /browser profiles/i }).waitFor();
    await assertLayout(page);
    await capture(page, (mobile ? 'mobile-' : 'desktop-') + targetTheme);
    const create = page.getByRole('button', { name: /create profile|new profile/i }).first();
    await create.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Profile name').waitFor();
    await assertLayout(page);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (mobile) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('button', { name: 'Getting started', exact: true }).first().click();
    await page.getByText('Connect from your phone', { exact: true }).click();
    await page.getByRole('button', { name: 'Test connection' }).click();
    await page
      .getByText('Connected. MCP returned ' + data.profiles.length + ' accessible profiles', { exact: false })
      .waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  }
  assert.notEqual(...workspaceIds);
});

test('Two members share and revoke a profile over HTTPS across desktop and touch', async (t) => {
  const { browser, url, password } = await instance(t, false);
  const owner = await pageFor(browser, false);
  const member = await pageFor(browser, true);
  const page = owner.page;
  await page.goto(url);
  await page.getByLabel('Email address').fill(ownerEmail);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: /browser profiles/i }).waitFor();
  const cookies = await owner.context.cookies();
  assert.doesNotMatch(await page.evaluate(() => document.cookie), /multi8_session=/);
  assert.ok(
    cookies.some((cookie) => cookie.secure && cookie.httpOnly && ['Lax', 'Strict'].includes(cookie.sameSite))
  );

  const name = 'Editorial workspace';
  await page
    .getByRole('button', { name: /new profile|create profile/i })
    .first()
    .click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Profile name').fill(name);
  await dialog.getByLabel('Start URL').fill('https://example.org/');
  await dialog.getByRole('button', { name: 'Create profile', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const profile = (await state(page)).profiles.find((profile) => profile.name === name);
  assert.ok(profile);

  await page.getByRole('button', { name: 'Team members', exact: true }).click();
  await page.getByRole('button', { name: 'Invite member' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email address').fill(memberEmail);
  await dialog.getByRole('button', { name: 'Create invitation' }).click();
  const link = await dialog.getByRole('textbox', { name: /Invitation link/ }).inputValue();
  assert.equal(new URL(link).origin, url);
  assert.match(new URL(link).hash, /invite=/);
  await member.page.goto(link);
  await member.page.getByLabel('Your name').fill('Editorial teammate');
  await member.page.getByLabel(/^Password/).fill(randomBytes(24).toString('hex'));
  await member.page.getByRole('button', { name: 'Join workspace', exact: true }).click();
  await member.page.getByRole('heading', { name: /browser profiles/i }).waitFor();
  const initial = await state(member.page);
  assert.ok(!initial.profiles.some((p) => p.id === profile.id));
  const memberId = initial.user.id;
  await page.reload();
  await page.getByRole('button', { name: 'Browser profiles', exact: true }).click();
  const actions = page.getByRole('button', { name: 'Actions for ' + name });
  await actions.click();
  await page.getByText('Share access', { exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Team member').selectOption(memberId);
  await dialog.getByLabel(/^Permission/).selectOption('view');
  await dialog.getByRole('button', { name: 'Grant access' }).click();
  await dialog.getByRole('button', { name: /revoke access for/i }).waitFor();
  await member.page.reload();
  await member.page.getByText(name, { exact: true }).first().waitFor();
  assert.equal((await state(member.page)).profiles.find((p) => p.id === profile.id).permission, 'view');
  await assertLayout(member.page);
  const decision = await member.page.evaluate(async (id) => {
    const response = await fetch('/api/profiles/' + id, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Unpermitted change' }),
    });
    return response.status;
  }, profile.id);
  assert.equal(decision, 403);
  await dialog.getByRole('button', { name: /revoke access for/i }).click();
  await dialog.getByRole('button', { name: /revoke access for/i }).waitFor({ state: 'hidden' });
  await member.page.reload();
  await member.page.getByRole('heading', { name: /browser profiles/i }).waitFor();
  assert.ok(!(await state(member.page)).profiles.some((p) => p.id === profile.id));
  assert.equal(await member.page.getByText(name, { exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Audit log', exact: true }).click();
  await page.getByRole('heading', { name: 'Audit log' }).waitFor();
  assert.ok((await state(page)).audit.some((entry) => JSON.stringify(entry).toLowerCase().includes('revok')));
  assert.deepEqual([...owner.errors, ...member.errors], []);
});

async function api(page, url, method = 'GET', data) {
  return page.evaluate(
    async ({ url, method, data }) => {
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      });
      if (response.headers.get('content-type')?.startsWith('image/jpeg')) {
        const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        return { status: response.status, fingerprint: Array.from(new Uint8Array(digest)).join('.') };
      }
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    { url, method, data }
  );
}

test('A teammate views an existing upstream login and revocation ends active access', async (t) => {
  const { browser, url } = await instance(t, true);
  const { page: owner } = await pageFor(browser, false);
  const { page: member } = await pageFor(browser, true);
  await owner.goto(url);
  await owner.getByRole('heading', { name: 'Browser profiles' }).waitFor();
  const profile = (await state(owner)).profiles[0];
  await owner
    .getByRole('article')
    .filter({ hasText: profile.name })
    .getByRole('button', { name: 'Launch' })
    .click();
  await owner.getByRole('img', { name: 'Live remote browser page' }).waitFor();
  const endpoint =
    '/api/sessions/' + (await state(owner)).sessions.find((s) => s.profileId === profile.id).id;
  const navigated = owner.waitForResponse(
    (response) =>
      response.url().endsWith('/input') &&
      response.request().postDataJSON().type === 'navigate' &&
      response.ok()
  );
  await owner.getByRole('textbox', { name: 'Approved site address or path' }).fill('/');
  await owner.getByRole('button', { name: 'Go', exact: true }).click();
  await navigated;
  const before = await api(owner, endpoint + '/frame');
  assert.ok(before.fingerprint);
  await owner.getByRole('button', { name: 'Text and keyboard controls' }).click();
  await owner.getByRole('button', { name: 'Tab', exact: true }).click();
  const sent = owner.waitForResponse(
    (response) =>
      response.url().endsWith('/input') && response.request().postDataJSON().key === 'Enter' && response.ok()
  );
  await owner.getByRole('button', { name: 'Press Enter' }).click();
  await sent;
  let signedIn;
  for (let i = 0; i < 30; i++) {
    signedIn = (await api(owner, endpoint + '/frame')).fingerprint;
    if (signedIn && signedIn !== before.fingerprint) break;
    await delay(100);
  }
  assert.ok(signedIn && signedIn !== before.fingerprint);
  const stopped = owner.waitForResponse(
    (response) =>
      response.url().endsWith(endpoint) && response.request().method() === 'DELETE' && response.ok()
  );
  await owner.getByRole('button', { name: 'End session', exact: true }).click();
  await stopped;
  const invite = await api(owner, '/api/invites', 'POST', { email: memberEmail, role: 'member' });
  assert.ok(invite.body.token);
  await member.goto(url);
  await member.getByRole('heading', { name: 'Browser profiles' }).waitFor();
  const accepted = await api(member, '/api/accept', 'POST', {
    token: invite.body.token,
    name: 'Reader',
    password: randomBytes(24).toString('hex'),
  });
  assert.ok([200, 201].includes(accepted.status));
  const memberId = (await state(member)).user.id;
  const grant = '/api/profiles/' + profile.id + '/grants/' + memberId;
  assert.ok([200, 201, 204].includes((await api(owner, grant, 'PUT', { permission: 'view' })).status));
  await member.reload();
  const shared = member.getByRole('article').filter({ hasText: profile.name });
  await shared.getByRole('button', { name: 'Launch' }).click();
  await member.getByRole('img', { name: 'Live remote browser page' }).waitFor();
  await member.getByText('View-only browser', { exact: true }).waitFor();
  assert.ok(await member.getByRole('button', { name: 'Text and keyboard controls' }).isDisabled());
  assert.equal(await member.getByRole('textbox', { name: 'Approved site address or path' }).count(), 0);
  await assertLayout(member);
  const memberEndpoint =
    '/api/sessions/' + (await state(member)).sessions.find((s) => s.profileId === profile.id).id;
  const nextFrame = await api(member, memberEndpoint + '/frame');
  assert.equal(nextFrame.fingerprint, signedIn);
  assert.ok(!(await member.context().cookies()).some((cookie) => cookie.name === 'notebook_session'));
  assert.doesNotMatch(
    JSON.stringify(await state(member)),
    /notebook_session|ticketHash|passwordHash|storageState/
  );
  assert.equal(
    (await api(member, memberEndpoint + '/input', 'POST', { type: 'key', key: 'Tab' })).status,
    403
  );
  assert.ok([200, 204].includes((await api(owner, grant, 'DELETE')).status));
  assert.ok([403, 404, 410].includes((await api(member, memberEndpoint + '/frame')).status));
  assert.ok(!(await state(member)).profiles.some((p) => p.id === profile.id));
  await member.getByRole('img', { name: 'Live remote browser page' }).waitFor({ state: 'hidden' });
});
