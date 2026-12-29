import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Builds the app with electron-vite so e2e tests never run a stale build. */
export default function globalSetup(): void {
  // Listing tests runs nothing, so it needs no build.
  if (process.argv.includes('--list')) return;
  const root = resolve(__dirname, '../..');
  const bin = resolve(
    root,
    'node_modules/.bin',
    process.platform === 'win32' ? 'electron-vite.cmd' : 'electron-vite',
  );
  execFileSync(bin, ['build'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}
