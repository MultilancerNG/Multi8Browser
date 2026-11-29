import { fork, spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { installedBrowser, openWindow } from './workspace.mjs';

const runtime = path.dirname(fileURLToPath(import.meta.url));
const local = path.join(process.env.LOCALAPPDATA, 'Multi8Browser');
const pipe = '\\\\.\\pipe\\Multi8Browser-' + createHash('sha256').update(local.toLowerCase()).digest('hex').slice(0, 32);
await mkdir(local, { recursive: true });
const keyFile = path.join(local, 'demo-control.key');
let token;
try {
  token = randomBytes(32).toString('hex');
  await writeFile(keyFile, token, { mode: 0o600, flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  token = await readFile(keyFile, 'utf8');
}
function command(action) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipe);
    const timeout = setTimeout(() => socket.destroy(new Error('Local demo did not respond.')), 25000);
    socket.once('connect', () => socket.write(token + ' ' + action + '\n'));
    socket.once('error', reject);
    socket.once('close', () => { clearTimeout(timeout); resolve(); });
  });
}

async function run() {
  if (process.argv[2] === '--stop') {
    try { await command('STOP'); } catch (e) { if (!['ENOENT', 'ECONNREFUSED'].includes(e.code)) throw e; }
    return;
  }
  const browser = await installedBrowser();
  let child, window, url, closing;
  const broker = net.createServer(socket => {
    socket.setTimeout(3000, () => socket.destroy());
    let message = '';
    socket.on('error', () => socket.destroy());
    socket.on('data', chunk => {
      message += chunk.toString('utf8');
      if (message.length > 74) return socket.destroy();
      if (!message.endsWith('\n')) return;
      socket.removeAllListeners('data');
      const [secret, action] = message.trimEnd().split(' ');
      const candidate = Buffer.from(secret), expected = Buffer.from(token);
      if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) return socket.destroy();
      if (action === 'STOP') {
        socket.setTimeout(0);
        shutdown().finally(() => socket.end());
      } else if (action === 'SHOW' && url && !closing) {
        openWindow(browser, url, path.join(local, 'DesktopDemo')).then(p => p.unref()).catch(() => {}).finally(() => socket.end());
      } else socket.end();
    });
  });
  try { broker.listen({ path: pipe, exclusive: true }); await once(broker, 'listening'); }
  catch (error) { if (error.code !== 'EADDRINUSE') throw error; await command('SHOW'); return; }

  function shutdown() {
    if (closing) return closing;
    closing = (async () => {
      broker.close();
      window?.unref();
      if (!child || child.exitCode !== null || child.signalCode) return;
      const stopped = once(child, 'exit');
      try { if (child.connected) child.send({ type: 'shutdown' }); } catch {}
      const watchdog = setTimeout(() => child.kill(), 18000);
      try { await stopped; } finally { clearTimeout(watchdog); }
    })();
    return closing;
  }
  try {
    const env = {};
    for (const key of ['SystemRoot','windir','ComSpec','Path','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA',
      'ProgramFiles','ProgramFiles(x86)','ProgramW6432','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    Object.assign(env, { NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '0', DEMO_MODE: '1',
      MULTI8_DATA_DIR: path.join(local, 'data'), MULTI8_CHROMIUM_PATH: browser });
    child = fork(path.join(runtime, 'server', 'index.js'), [], { cwd: runtime, execPath: process.execPath,
      execArgv: [], windowsHide: true, env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const ready = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new Error('Local workspace startup timed out.')), 25000);
      function fail(e) { clearTimeout(timer); reject(e); }
      child.once('error', fail);
      child.once('exit', () => fail(new Error('The local workspace closed before startup.')));
      child.on('message', message => {
        if (message?.type !== 'ready') return;
        if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(message.url)) return fail(new Error('Unexpected local workspace address.'));
        clearTimeout(timer); resolve(message.url);
      });
    });
    if (closing) return;
    url = ready;
    const started = Date.now();
    window = await openWindow(browser, url, path.join(local, 'DesktopDemo'));
    // Existing Chromium installations may hand the window to another browser process.
    // The explicit Stop local demo shortcut handles that case.
    window.once('exit', () => { if (Date.now() - started > 2000) shutdown(); });
    child.once('exit', () => shutdown());
  } catch (e) { await shutdown(); throw e; }
}

try { await run(); }
catch (error) {
  await writeFile(path.join(local, 'demo-status.txt'), new Date().toISOString() + ' ' + error.message + '\n', { mode: 0o600 });
  if (process.argv[2] !== '--stop') {
    const notice = spawn(path.resolve(runtime, '..', 'Multi8Browser.exe'), ['/DEMOERROR'], { detached: true, stdio: 'ignore' });
    notice.on('error', () => {}); notice.unref();
  }
  process.exitCode = 1;
}
