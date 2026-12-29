import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Anything with a Playwright-like screenshot() method. */
export interface Screenshottable {
  screenshot(options: { path: string; type?: 'png' }): Promise<Buffer>;
}

export function evidenceDir(): string {
  const fromEnv = process.env['CTT_EVIDENCE_DIR'];
  return resolve(fromEnv && fromEnv.length > 0 ? fromEnv : join(tmpdir(), 'ctt-evidence'));
}

/**
 * Saves a PNG screenshot into CTT_EVIDENCE_DIR (or <tmpdir>/ctt-evidence),
 * creating the folder if needed. Returns the absolute file path.
 */
export async function takeScreenshot(page: Screenshottable, name: string): Promise<string> {
  const dir = evidenceDir();
  mkdirSync(dir, { recursive: true });
  const safeName = name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const file = join(dir, safeName.endsWith('.png') ? safeName : `${safeName}.png`);
  await page.screenshot({ path: file, type: 'png' });
  return file;
}
