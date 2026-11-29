import { chromium } from 'playwright-core';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  approvedOrigin,
  openSiteProxy,
  configuredEgress,
} from './browser-network.js';
import { demoOrigin, serveDemo } from './browser-demo.js';
import { browserExecutable, browserEnvironment, isWindowsKey, openWindowsKey, sealWindowsKey } from './platform.js';

const run = promisify(execFile);
export const viewport = { width: 1280, height: 800 };
const keys = new Set([
  'Backspace',
  'Delete',
  'Enter',
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
function error(status, message) {
  return Object.assign(new Error(message), { status, statusCode: status });
}
function isMissing(e) {
  return e.code === 'ENOENT';
}

async function loadKey(dir) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const dest = path.join(dir, 'browser.key');
  async function readKey() {
    const bytes = await readFile(dest);
    if (process.platform === 'win32' && isWindowsKey(bytes)) return openWindowsKey(bytes);
    if (bytes.length !== 32) throw new Error('Invalid browser encryption key.');
    if (process.platform === 'win32') {
      // Upgrade an existing raw key without invalidating its encrypted snapshots.
      const replacement = dest + '.' + randomUUID();
      try {
        await writeFile(replacement, await sealWindowsKey(bytes), { mode: 0o600, flag: 'wx' });
        await rename(replacement, dest);
      } finally {
        await rm(replacement, { force: true });
      }
    }
    return bytes;
  }
  try {
    return await readKey();
  } catch (e) {
    if (!isMissing(e)) throw e;
  }
  const tmp = dest + '.' + randomUUID();
  const raw = randomBytes(32);
  const stored = process.platform === 'win32' ? await sealWindowsKey(raw) : raw;
  await writeFile(tmp, stored, { mode: 0o600, flag: 'wx' });
  try {
    await link(tmp, dest);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  } finally {
    await unlink(tmp);
  }
  return readKey();
}

async function readState(file, key, identity) {
  let data;
  try {
    data = await readFile(file);
  } catch (e) {
    if (isMissing(e)) return;
    throw e;
  }
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(identity));
  cipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([cipher.update(data.subarray(28)), cipher.final()])
  );
}
async function saveState(entry) {
  const state = JSON.stringify(
    await entry.context.storageState({ indexedDB: true })
  );
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', entry.key, nonce);
  cipher.setAAD(Buffer.from(entry.identity));
  const bytes = Buffer.concat([cipher.update(state), cipher.final()]);
  const file = entry.file + '.' + randomUUID();
  await writeFile(file, Buffer.concat([nonce, cipher.getAuthTag(), bytes]), {
    mode: 0o600,
    flag: 'wx',
  });
  await rename(file, entry.file);
}

export function createBrowserEngine({
  dataDir,
  executablePath,
  maxBrowsers = 6,
}) {
  if (!Number.isInteger(maxBrowsers) || maxBrowsers < 1 || maxBrowsers > 32) {
    throw new Error('MULTI8_MAX_BROWSERS must be an integer between 1 and 32.');
  }
  const entries = new Map();
  let keyPromise;
  const dir = path.join(dataDir, 'browser-storage');
  function profileDir(profileId) {
    return path.join(dir, createHash('sha256').update(profileId).digest('hex'));
  }
  async function launch(entry, { profileId, url, demo, allowedOrigins }) {
    let target, origins;
    try {
      target = demo ? demoOrigin : new URL(url).href;
      origins = demo
        ? [demoOrigin]
        : [
            ...new Set([
              approvedOrigin(target),
              ...(allowedOrigins || []).map(approvedOrigin),
            ]),
          ];
    } catch {
      throw error(400, 'Choose a public HTTPS site on its standard port.');
    }
    keyPromise ??= loadKey(dir).catch((e) => {
      keyPromise = undefined;
      throw e;
    });
    entry.key = await keyPromise;
    // Binding storage to the full origin set prevents reuse after a profile changes sites.
    entry.identity = JSON.stringify([
      profileId,
      demo === true,
      [...origins].sort(),
    ]);
    await mkdir(profileDir(profileId), { recursive: true, mode: 0o700 });
    entry.file = path.join(
      profileDir(profileId),
      createHash('sha256').update(entry.identity).digest('hex') + '.vault'
    );
    const storageState = await readState(entry.file, entry.key, entry.identity);
    entry.proxy = await openSiteProxy(
      demo ? [] : origins,
      demo ? undefined : configuredEgress()
    );
    entry.browserHome = await mkdtemp(
      path.join(os.tmpdir(), 'multi8-chromium-')
    );
    const childEnv = browserEnvironment(entry.browserHome);
    if (process.platform === 'win32') {
      await Promise.all([childEnv.LOCALAPPDATA, childEnv.APPDATA].map((dir) => mkdir(dir)));
    }
    if (!demo && process.env.MULTI8_BROWSER_CA_FILE) {
      if (process.platform === 'win32') {
        throw error(503, 'Configure custom certificate authorities in the Windows trust store and unset MULTI8_BROWSER_CA_FILE.');
      }
      // Import an operator-supplied trust anchor into this temporary Chromium home.
      const nss = path.join(entry.browserHome, '.pki', 'nssdb');
      await mkdir(nss, { recursive: true, mode: 0o700 });
      await run('certutil', ['-N', '-d', 'sql:' + nss, '--empty-password']);
      await run('certutil', [
        '-A',
        '-d',
        'sql:' + nss,
        '-n',
        'Multi8 operator CA',
        '-t',
        'C,,',
        '-i',
        process.env.MULTI8_BROWSER_CA_FILE,
      ]);
    }
    const executable = executablePath || browserExecutable();
    try {
      entry.browser = await chromium.launch({
        executablePath: executable,
        headless: true,
        chromiumSandbox: true,
        // Browser children do not need bootstrap credentials, network proxy secrets or a user's home.
        env: childEnv,
        proxy: { server: entry.proxy.url, bypass: '<-loopback>' },
        args: [
          '--disable-quic',
          '--disable-background-networking',
          '--disable-sync',
          '--disable-extensions',
          '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
          '--disable-dev-shm-usage',
          '--no-first-run',
          '--disable-breakpad',
          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        ],
        timeout: 18000,
      });
    } catch {
      throw error(
        503,
        'Sandboxed Chromium could not start. Check the browser executable and OS sandbox on the host.'
      );
    }
    entry.context = await entry.browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      ignoreHTTPSErrors: false,
      viewport,
      permissions: [],
      storageState,
    });
    const allowed = (raw) => {
      try {
        const item = new URL(raw);
        return (
          item.protocol === 'https:' &&
          !item.username &&
          !item.password &&
          origins.includes(item.origin)
        );
      } catch {
        return false;
      }
    };
    await entry.context.route('**/*', (route) => {
      if (demo) return serveDemo(route);
      return allowed(route.request().url()) ? route.continue() : route.abort();
    });
    await entry.context.routeWebSocket('**/*', (socket) => {
      if (
        demo ||
        !socket.url().startsWith('wss://') ||
        !allowed(socket.url().replace(/^wss:/, 'https:'))
      ) {
        return socket.close({ code: 1008, reason: 'Origin restricted' });
      }
      socket.connectToServer();
    });
    const page = (entry.page = await entry.context.newPage());
    entry.context.on('page', (popup) => {
      if (popup !== page) popup.close().catch(() => {});
    });
    page.on('download', (download) => download.cancel().catch(() => {}));
    page.on('filechooser', (chooser) => chooser.setFiles([]).catch(() => {}));
    page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));
    entry.allowsUrl = allowed;
    entry.allowed = () => allowed(page.url());
    try {
      await page.goto(target, {
        waitUntil: 'domcontentloaded',
        timeout: 20000,
      });
    } catch {
      throw error(
        502,
        'The approved HTTPS site could not be reached. Check its address, TLS certificate, and host egress.'
      );
    }
    if (!entry.allowed())
      throw error(
        403,
        'The site redirected outside this profile’s approved origins.'
      );
  }
  async function release(entry) {
    try {
      if (entry.browser) await entry.browser.close();
    } finally {
      entry.proxy?.close();
      if (entry.browserHome)
        await rm(entry.browserHome, { recursive: true, force: true, maxRetries: 4 });
    }
  }
  function active(profileId) {
    const entry = entries.get(profileId);
    if (!entry || !entry.ready || entry.stopping)
      throw error(410, 'This browser session has ended.');
    if (!entry.allowed())
      throw error(
        403,
        'This page is outside the approved site. End the session to reopen the profile.'
      );
    return entry;
  }
  function coords(input) {
    if (
      ![input.x, input.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
    )
      throw error(400, 'Invalid pointer position.');
    return [input.x * (viewport.width - 1), input.y * (viewport.height - 1)];
  }
  async function stop(profileId) {
    const entry = entries.get(profileId);
    if (!entry) return;
    if (entry.stopping) return entry.stopping;
    entry.stopping = (async () => {
      try {
        await entry.starting;
        clearInterval(entry.saveTimer);
        await entry.saving;
        await saveState(entry);
      } finally {
        try {
          await release(entry);
        } finally {
          entries.delete(profileId);
        }
      }
    })();
    return entry.stopping;
  }
  return {
    async start(params) {
      if (entries.has(params.profileId))
        throw error(409, 'This profile already has a running session.');
      if (entries.size >= maxBrowsers)
        throw error(
          429,
          'The browser host is at capacity. End an active session and try again.'
        );
      const entry = {};
      entries.set(params.profileId, entry);
      entry.starting = launch(entry, params);
      try {
        await entry.starting;
        entry.ready = true;
        entry.saveTimer = setInterval(() => {
          if (entry.saving || entry.stopping) return;
          // A crashed host can recover the latest committed snapshot. The final save on
          // session end is awaited and surfaces any persistent storage error to the caller.
          entry.saving = saveState(entry)
            .catch(() => {})
            .finally(() => {
              entry.saving = undefined;
            });
        }, 30000);
        entry.saveTimer.unref();
      } catch (e) {
        try {
          await release(entry);
        } finally {
          entries.delete(params.profileId);
        }
        throw e;
      }
    },
    stop,
    async remove(profileId) {
      await stop(profileId);
      await rm(profileDir(profileId), { recursive: true, force: true });
    },
    async frame(profileId) {
      const entry = active(profileId);
      const bytes = await entry.page.screenshot({
        type: 'jpeg',
        quality: 74,
        timeout: 6000,
      });
      active(profileId);
      return bytes;
    },
    async input(profileId, input) {
      const entry = active(profileId);
      const { page } = entry;
      switch (input?.type) {
        case 'click':
          return page.mouse.click(...coords(input));
        case 'scroll':
          if (
            ![input.dx, input.dy].every(
              (n) => Number.isFinite(n) && Math.abs(n) <= 2400
            )
          )
            break;
          if (input.x !== undefined) await page.mouse.move(...coords(input));
          return page.mouse.wheel(input.dx, input.dy);
        case 'text':
          if (
            typeof input.text !== 'string' ||
            input.text.length > 4096 ||
            /[\x00-\x08\x0e-\x1f]/.test(input.text)
          )
            break;
          return page.keyboard.insertText(input.text);
        case 'key':
          if (!keys.has(input.key)) break;
          return page.keyboard.press(input.key);
        case 'navigate': {
          const raw = input.url;
          if (
            typeof raw !== 'string' ||
            raw.length > 4096 ||
            (!raw.startsWith('https://') && !raw.startsWith('/'))
          )
            throw error(
              422,
              'Enter an HTTPS address or a path beginning with /.'
            );
          let dest;
          try {
            dest = new URL(raw, new URL(page.url()).origin);
          } catch {
            throw error(422, 'Enter a valid address.');
          }
          if (!entry.allowsUrl(dest.href))
            throw error(
              422,
              'Choose an address on an approved site, without embedded credentials.'
            );
          try {
            await page.goto(dest.href, {
              waitUntil: 'domcontentloaded',
              timeout: 15000,
            });
          } catch {
            throw error(502, 'The requested page could not be reached.');
          }
          return;
        }
        case 'reload':
          return void (await page.reload({
            waitUntil: 'domcontentloaded',
            timeout: 15000,
          }));
        case 'goBack':
          return void (await page.goBack({
            waitUntil: 'domcontentloaded',
            timeout: 15000,
          }));
        case 'goForward':
          return void (await page.goForward({
            waitUntil: 'domcontentloaded',
            timeout: 15000,
          }));
      }
      throw error(400, 'Unsupported browser input.');
    },
    async close() {
      await Promise.allSettled([...entries.keys()].map(stop));
    },
  };
}
