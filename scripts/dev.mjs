import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const api = spawn(process.execPath, ['server/index.js'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: '3001',
    DEMO_MODE: '1',
  },
});
let ui;
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  api.kill();
  ui?.kill();
  process.exitCode = code;
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
api.on('exit', (code) => stop(code || 0));
let ready = false;
for (let i = 0; i < 100 && !stopping; i++) {
  try {
    const response = await fetch('http://127.0.0.1:3001/api/health');
    if (response.ok && (await response.json()).ok) {
      ready = true;
      break;
    }
  } catch {
    /* Backend still opening its database. */
  }
  await delay(100);
}
if (!stopping && !ready) {
  console.error('The demo backend did not become ready on port 3001.');
  stop(1);
}
if (!stopping) {
  ui = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', ...process.argv.slice(2)],
    { stdio: 'inherit' }
  );
  ui.on('exit', (code) => stop(code || 0));
}
