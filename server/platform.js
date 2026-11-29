import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';

export function browserExecutable(platform = process.platform, env = process.env, exists = existsSync) {
  if (env.MULTI8_CHROMIUM_PATH) return env.MULTI8_CHROMIUM_PATH;
  if (platform !== 'win32') return '/usr/bin/chromium';
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean);
  for (const relative of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) {
    for (const root of roots) {
      const file = path.win32.join(root, relative);
      if (exists(file)) return file;
    }
  }
  throw Object.assign(new Error('Install Microsoft Edge or Google Chrome, or set MULTI8_CHROMIUM_PATH.'), { status: 503 });
}

export function dataLocation(appRoot, platform = process.platform, env = process.env) {
  if (env.MULTI8_DATA_DIR) return env.MULTI8_DATA_DIR;
  if (platform !== 'win32') return path.join(appRoot, '.multi8');
  if (!env.LOCALAPPDATA || !path.win32.isAbsolute(env.LOCALAPPDATA)) {
    throw new Error('Set LOCALAPPDATA or MULTI8_DATA_DIR to a private local data directory.');
  }
  return path.win32.join(env.LOCALAPPDATA, 'Multi8Browser', 'data');
}

export function browserEnvironment(home, platform = process.platform, env = process.env) {
  if (platform !== 'win32') {
    return { PATH: env.PATH, HOME: home, LANG: 'C.UTF-8', XDG_RUNTIME_DIR: home };
  }
  const root = env.SystemRoot || env.WINDIR;
  if (!root || !path.win32.isAbsolute(root)) throw new Error('Windows system directory is unavailable.');
  const system32 = path.win32.join(root, 'System32');
  return {
    SystemRoot: root, WINDIR: root, SystemDrive: path.win32.parse(root).root.slice(0, 2),
    PATH: [system32, root].join(';'), TEMP: home, TMP: home, USERPROFILE: home,
    LOCALAPPDATA: path.win32.join(home, 'Local'), APPDATA: path.win32.join(home, 'Roaming'),
  };
}

function powershell(script, { input = '', directory } = {}) {
  // Use the system executable directly. No paths, credentials or payloads are interpolated into code.
  const exe = path.win32.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference = 'Stop'; " + script], {
      windowsHide: true, timeout: 30000, maxBuffer: 16384,
      env: {
        SystemRoot: process.env.SystemRoot, USERPROFILE: process.env.USERPROFILE,
        APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA,
        TEMP: process.env.TEMP, TMP: process.env.TMP,
        MULTI8_PRIVATE_DIRECTORY: directory || '',
      },
    }, (err, stdout) => {
      if (err) reject(new Error('Windows could not apply the account data protection policy.'));
      else resolve(stdout.trim());
    });
    child.stdin.on('error', () => {}); // A failed spawn is reported in the execFile callback.
    child.stdin.end(input);
  });
}

export async function protectWindowsDirectory(dir) {
  await mkdir(dir, { recursive: true });
  await powershell(`
    $dir = Get-Item -LiteralPath $env:MULTI8_PRIVATE_DIRECTORY -Force
    if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetOwner($sid)
    foreach ($user in @($sid.Value, 'S-1-5-18', 'S-1-5-32-544') | Select-Object -Unique) {
      $principal = [Security.Principal.SecurityIdentifier]::new($user)
      $rule = [Security.AccessControl.FileSystemAccessRule]::new($principal, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
      $acl.AddAccessRule($rule)
    }
    $dir.SetAccessControl($acl)
    if (-not $dir.GetAccessControl().AreAccessRulesProtected) { throw 'Private DACL required' }
  `, { directory: dir });
}

// The SDK creates its own ephemeral user-data and artifact directories in the host temp.
// Use the locked workspace's private tree and remove remnants of an interrupted host.
export async function prepareWindowsTemp(dataDir) {
  const root = path.join(dataDir, 'browser-temporary');
  await mkdir(root, { recursive: true });
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (/^(multi8-chromium-|playwright_chromiumdev_profile-|playwright-artifacts-)/.test(item.name)) {
      await rm(path.join(root, item.name), { recursive: true, force: true, maxRetries: 4 });
    }
  }
  process.env.TMP = root;
  process.env.TEMP = root;
}

const prefix = Buffer.from('Multi8-DPAPI-1\0');
export const isWindowsKey = data => data.subarray(0, prefix.length).equals(prefix);

async function dpapi(data, method) {
  const operation = method === 'protect' ? 'Protect' : 'Unprotect';
  const output = await powershell(`
    Add-Type -AssemblyName System.Security
    $data = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $result = [Security.Cryptography.ProtectedData]::${operation}($data, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Convert]::ToBase64String($result))
  `, { input: data.toString('base64') });
  return Buffer.from(output, 'base64');
}

export async function sealWindowsKey(key) {
  return Buffer.concat([prefix, await dpapi(key, 'protect')]);
}

export async function openWindowsKey(blob) {
  if (!isWindowsKey(blob)) throw new Error('Unrecognized Windows browser key.');
  const key = await dpapi(blob.subarray(prefix.length), 'unprotect');
  if (key.length !== 32) throw new Error('Invalid browser key length.');
  return key;
}
