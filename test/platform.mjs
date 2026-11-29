import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  browserExecutable, browserEnvironment, dataLocation,
  protectWindowsDirectory, sealWindowsKey, openWindowsKey, isWindowsKey,
} from '../server/platform.js';

const winEnv = {
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  ProgramFiles: 'C:\\Program Files',
  LOCALAPPDATA: 'C:\\Users\\A B\\AppData\\Local',
  SystemRoot: 'C:\\Windows',
  MULTI8_ADMIN_PASSWORD: 'private',
  HTTPS_PROXY: 'private',
};

test('Windows discovers the installed browser, supports overrides and reports missing executables', () => {
  const edge = path.win32.join(winEnv['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe');
  const chrome = path.win32.join(winEnv.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe');
  assert.equal(browserExecutable('win32', winEnv, p => [chrome, edge].includes(p)), edge);
  assert.equal(browserExecutable('win32', winEnv, p => p === chrome), chrome);
  assert.throws(() => browserExecutable('win32', winEnv, () => false), /Install Microsoft Edge/);
  assert.equal(browserExecutable('win32', { MULTI8_CHROMIUM_PATH: 'X:\\Custom.exe' }), 'X:\\Custom.exe');
  assert.equal(browserExecutable('linux', {}), '/usr/bin/chromium');
});

test('Windows defaults to per-user storage and isolates each browser child from the host account', () => {
  assert.equal(dataLocation('.', 'win32', winEnv), path.win32.join(winEnv.LOCALAPPDATA, 'Multi8Browser/data'));
  assert.equal(dataLocation('.', 'win32', { MULTI8_DATA_DIR: 'E:\\Multi8' }), 'E:\\Multi8');
  assert.throws(() => dataLocation('.', 'win32', {}), /LOCALAPPDATA/);
  const home = path.win32.join(winEnv.LOCALAPPDATA, 'Multi8Browser/test-session');
  const env = browserEnvironment(home, 'win32', winEnv);
  assert.equal(env.SystemRoot, winEnv.SystemRoot);
  assert.equal(env.TEMP, home);
  assert.equal(env.USERPROFILE, home);
  assert.equal(env.LOCALAPPDATA, path.win32.join(home, 'Local'));
  assert.ok(!Object.values(env).includes('private'));
  assert.ok(!env.PATH.includes(winEnv.LOCALAPPDATA));
});

test('Windows protects storage and round-trips a vault key with current-user DPAPI', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multi8-native-protection-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await protectWindowsDirectory(dir);
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const aclJson = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', `
    $acl = Get-Acl -LiteralPath $env:MULTI8_TEST_DATA
    $sids = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) |
        ForEach-Object { $_.IdentityReference.Value })
    @{ owner = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
       protected = $acl.AreAccessRulesProtected
       grants = $sids } | ConvertTo-Json -Compress
  `], { windowsHide: true, encoding: 'utf8', env: { ...process.env, MULTI8_TEST_DATA: dir } });
  const acl = JSON.parse(aclJson);
  assert.ok(acl.protected);
  assert.deepEqual(new Set(acl.grants), new Set([acl.owner, 'S-1-5-18', 'S-1-5-32-544']));
  const key = randomBytes(32);
  const stored = await sealWindowsKey(key);
  assert.ok(isWindowsKey(stored));
  assert.ok(!stored.includes(key));
  assert.deepEqual(await openWindowsKey(stored), key);
  stored[stored.length - 1] ^= 1;
  await assert.rejects(openWindowsKey(stored));
});

test('the packaged launcher can discover a dynamic loopback port and shut its backend down over IPC', {
  timeout: 30000,
}, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'multi8-launcher-test-'));
  const serverPath = fileURLToPath(new URL('../server/index.js', import.meta.url));
  const child = fork(serverPath, [], {
    execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { ...process.env, MULTI8_DATA_DIR: dir, HOST: '127.0.0.1', PORT: '0',
      DEMO_MODE: '1', MULTI8_TLS_CERT: '', MULTI8_TLS_KEY: '', MULTI8_PUBLIC_ORIGIN: '' },
  });
  const exit = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const [ready] = await Promise.race([
    once(child, 'message'), exit.then(() => { throw new Error('Host exited before startup.'); }),
  ]);
  assert.equal(ready.type, 'ready');
  assert.match(ready.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const response = await fetch(new URL('/api/health', ready.url));
  assert.equal(response.status, 200);
  child.send({ type: 'shutdown' });
  assert.deepEqual(await exit, [0, null]);
});
