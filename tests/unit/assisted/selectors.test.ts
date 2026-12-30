import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as automation from '../../../src/main/assisted/automation';
import { AssistedGuardError, click } from '../../../src/main/assisted/click';
import { createFallbackFolders, orderedFiles } from '../../../src/main/assisted/fallback';
import { loadSelectors, SELECTOR_KEYS } from '../../../src/main/assisted/selectors';

const PLATFORMS = ['facebook', 'instagram', 'threads'] as const;

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'smm-assisted-test-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const load = (content?: string) => {
  const path = join(dir, 'assisted-selectors.json');
  if (content !== undefined) writeFileSync(path, content);
  const warn = vi.fn();
  return { ...loadSelectors('facebook', path, warn), warnings: warn.mock.calls.length };
};

it('TC-3: the automation can only open, fill and attach', () => {
  expect(Object.keys(automation).sort()).toEqual(['attach', 'fill', 'open']);
});

it('TC-3: clicks only what the app may click', async () => {
  const { selectors } = load();
  const evaluate = vi.fn((_script: string) => Promise.resolve<unknown>('clicked'));
  const page = { evaluate, setFiles: () => Promise.resolve() };
  await click(page, selectors, 'composerTrigger');
  await click(page, selectors, 'photoVideoButton');
  await click(page, selectors, 'postMenuItem');
  expect(evaluate).toHaveBeenCalledTimes(3);
  for (const key of ['postButton', 'unknownKey', 'constructor']) {
    await expect(click(page, selectors, key)).rejects.toThrow(AssistedGuardError);
  }
  expect(evaluate).toHaveBeenCalledTimes(3);
  // An allowed key whose element turns out to be the Post button.
  evaluate.mockResolvedValue('forbidden');
  await expect(click(page, selectors, 'composerTrigger')).rejects.toThrow(AssistedGuardError);
});

it('every website has its own complete selectors', () => {
  const all = PLATFORMS.map((platform) => loadSelectors(platform, '/missing').selectors);
  for (const selectors of all) {
    expect(Object.keys(selectors).sort()).toEqual([...SELECTOR_KEYS].sort());
    expect(selectors.postButton.length).toBeGreaterThan(0);
  }
  expect(new Set(all.map((selectors) => JSON.stringify(selectors))).size).toBe(3);
});

it('TC-13: the override replaces only its own keys', () => {
  const base = load();
  expect(Object.keys(base.selectors).sort()).toEqual([...SELECTOR_KEYS].sort());
  expect(base).toMatchObject({ invalid: false, warnings: 0 });
  const mine = [{ css: '#mine' }];
  const { selectors, invalid } = load(
    JSON.stringify({ version: 1, keys: { composerTrigger: mine } }),
  );
  expect(invalid).toBe(false);
  expect(selectors).toEqual({ ...base.selectors, composerTrigger: mine });
});

it.each([
  'not json',
  'null',
  '{"version":2,"keys":{}}',
  '{"version":1,"keys":{"other":[{"css":"a"}]}}',
  '{"version":1,"keys":{"fileInput":[]}}',
  '{"version":1,"keys":{"fileInput":[{"css":""}]}}',
])('TC-13: %s is not used', (content) => {
  const base = load().selectors;
  expect(load(content)).toMatchObject({ selectors: base, invalid: true, warnings: 1 });
});

it('TC-17: fallback files are numbered, and only our own folders are removed', async () => {
  for (const name of ['x.jpg', 'z.mp4']) writeFileSync(join(dir, name), name);
  const files = orderedFiles(['x.jpg', 'y.png', 'z.mp4'].map((name) => join(dir, name)));
  expect(files.map(({ name }) => name)).toEqual(['01.jpg', '02.png', '03.mp4']);
  const { readdirSync } = await import('node:fs');
  const root = join(dir, 'root');
  const folders = createFallbackFolders(root);
  const folder = await folders.create('t1', [files[0]!, files[2]!]);
  await folders.create('other', []);
  expect(readdirSync(folder)).toEqual(['01.jpg', '03.mp4']);
  await folders.cleanUp((id) => id === 't1');
  expect(readdirSync(root)).toEqual(['other']);
});
