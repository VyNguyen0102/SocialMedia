import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { takeScreenshot, type Screenshottable } from '../../e2e/helpers/screenshot';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Smallest valid PNG: 1x1 transparent pixel.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** Fake page that behaves like Playwright: writes the PNG to options.path. */
const fakePage: Screenshottable = {
  screenshot: ({ path }) => {
    writeFileSync(path, PNG_1X1);
    return Promise.resolve(PNG_1X1);
  },
};

function expectPng(file: string): void {
  expect(isAbsolute(file)).toBe(true);
  expect(existsSync(file)).toBe(true);
  expect(readFileSync(file).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
}

describe('TC-6: screenshot helper', () => {
  const saved = process.env['CTT_EVIDENCE_DIR'];
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'ctt-tc6-'));
  });

  afterEach(() => {
    if (saved === undefined) delete process.env['CTT_EVIDENCE_DIR'];
    else process.env['CTT_EVIDENCE_DIR'] = saved;
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('TC-6 case 1: writes into an existing CTT_EVIDENCE_DIR', async () => {
    process.env['CTT_EVIDENCE_DIR'] = tempRoot;
    const file = await takeScreenshot(fakePage, 'tc6');
    expect(dirname(file)).toBe(resolve(tempRoot));
    expectPng(file);
  });

  it('TC-6 case 2: creates a missing nested CTT_EVIDENCE_DIR recursively', async () => {
    const nested = join(tempRoot, 'a', 'b', 'c');
    expect(existsSync(nested)).toBe(false);
    process.env['CTT_EVIDENCE_DIR'] = nested;
    const file = await takeScreenshot(fakePage, 'tc6');
    expect(dirname(file)).toBe(resolve(nested));
    expectPng(file);
  });

  it('TC-6 case 3: falls back to <os.tmpdir()>/ctt-evidence when unset', async () => {
    delete process.env['CTT_EVIDENCE_DIR'];
    const file = await takeScreenshot(fakePage, 'tc6');
    expect(dirname(file)).toBe(resolve(join(tmpdir(), 'ctt-evidence')));
    expectPng(file);
    rmSync(file, { force: true });
  });
});
