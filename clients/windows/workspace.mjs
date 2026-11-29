import { access } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function workspaceOrigin(raw) {
  const text = raw?.trim() || '';
  const parsed = new URL(text);
  if (!/^https:\/\/[^\s\\/@?#]+\/?$/i.test(text) || parsed.protocol !== 'https:' ||
      parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('Enter a trusted HTTPS workspace origin.');
  }
  return parsed.origin;
}

export async function installedBrowser() {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramW6432, process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const app of [['Microsoft', 'Edge', 'Application', 'msedge.exe'], ['Google', 'Chrome', 'Application', 'chrome.exe']]) {
    for (const root of new Set(roots)) {
      const executable = path.join(root, ...app);
      try { await access(executable); return executable; } catch {}
    }
  }
  throw new Error('Install Microsoft Edge or Google Chrome and try again.');
}

export async function openWindow(browser, url, directory) {
  const child = spawn(browser, ['--app=' + url, '--user-data-dir=' + directory,
    '--no-first-run', '--no-default-browser-check', '--disable-background-mode'], {
    detached: true, stdio: 'ignore', windowsHide: false,
  });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  return child;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let url, browser;
  try { url = workspaceOrigin(process.env.MULTI8_WORKSPACE_INPUT); } catch { process.exit(2); }
  try { browser = await installedBrowser(); } catch { process.exit(3); }
  try {
    const child = await openWindow(browser, url, path.join(process.env.LOCALAPPDATA, 'Multi8Browser', 'DesktopTeam'));
    child.unref();
  } catch { process.exitCode = 1; }
}
