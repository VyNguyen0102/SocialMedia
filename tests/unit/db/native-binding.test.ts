import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';

// better-sqlite3 13+ ships Node-API binaries: the same file loads in Node (here)
// and in Electron (see db-startup.spec.ts), so no rebuild step is needed.
it('TC-14: a prebuilt binary loads in Node and exists for every shipped platform', () => {
  const db = new Database(':memory:');
  expect(db.prepare('SELECT 1').pluck().get()).toBe(1);
  db.close();

  const prebuilds = join(dirname(require.resolve('better-sqlite3/package.json')), 'prebuilds');
  for (const target of ['darwin-arm64', 'darwin-x64', 'win32-x64']) {
    expect(existsSync(join(prebuilds, `${target}.node`)), target).toBe(true);
  }
});
