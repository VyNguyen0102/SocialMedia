// Usage: node scripts/check-packaged-app.mjs
// Starts the app that electron-builder left in dist/ with an empty data folder, and
// fails if it stops, logs an error or cannot open its database.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const NAME = 'Social Media Manager';
const windows = process.platform === 'win32';
const folder = windows
  ? 'win-unpacked'
  : readdirSync('dist').find((name) => /^mac(-arm64)?$/.test(name));
if (!folder) throw new Error('There is no packaged app in dist/');
const app = resolve('dist', folder, windows ? '' : `${NAME}.app/Contents`);
const program = windows ? join(app, `${NAME}.exe`) : join(app, 'MacOS', NAME);
const modules = join(app, windows ? 'resources' : 'Resources', 'app.asar.unpacked/node_modules');

execFileSync(join(modules, 'ffmpeg-static', windows ? 'ffmpeg.exe' : 'ffmpeg'), ['-version']);

const data = mkdtempSync(join(tmpdir(), 'smm-packaged-'));
const child = spawn(program, [`--user-data-dir=${data}`, '--use-mock-keychain'], {
  stdio: 'inherit',
});
let stopped = null;
child.on('exit', (code) => (stopped = `The app stopped with code ${code}`));
child.on('error', (err) => (stopped = String(err)));

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const read = () => {
  const file = join(data, 'logs', 'app.log');
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};
for (let i = 0; i < 60 && !stopped && !read().includes('Started version'); i++) await wait(1000);
// Long enough for the window and the first checks.
if (!stopped) await wait(8000);
const log = read();
console.log(log);
const problem =
  stopped ??
  (!log.includes('Started version') ? 'The app did not start' : null) ??
  (/\[error\]/.test(log) ? 'The app logged an error' : null) ??
  (!existsSync(join(data, 'app.db')) ? 'The app made no database' : null);
child.kill();
await wait(3000);
try {
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
} catch {
  // Windows may still hold a file. The folder is temporary anyway.
}
if (problem) {
  console.error(problem);
  process.exit(1);
}
console.log('The packaged app starts.');
process.exit(0);
