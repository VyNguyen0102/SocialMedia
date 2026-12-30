import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUpdateService, type Updater } from '../../../src/main/update/service';

const HOUR = 60 * 60_000;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(canInstall: boolean, isBusy = () => false) {
  const events = new EventEmitter();
  const updater = Object.assign(events, {
    autoDownload: true,
    checkForUpdates: vi.fn<Updater['checkForUpdates']>(() => Promise.resolve(null)),
    quitAndInstall: vi.fn(),
  });
  let finishPosts = (): void => undefined;
  const posts = new Promise<void>((done) => (finishPosts = done));
  const holdPosts = vi.fn();
  const openExternal = vi.fn(() => Promise.resolve());
  const onChanged = vi.fn();
  const warn = vi.fn();
  const service = createUpdateService({
    ...{ updater: updater as unknown as Updater, canInstall, holdPosts, openExternal, onChanged },
    ...{ postsDone: () => posts, isBusy, warn },
  });
  return { updater, service, finishPosts, holdPosts, openExternal, onChanged, warn };
}

describe('Windows', () => {
  it('TC-2, TC-6: installs after the posts on their way', async () => {
    const t = setup(true);
    expect(t.updater.autoDownload).toBe(true);
    t.updater.emit('update-available', { version: '2.0.0' });
    expect(t.service.getState().banner).toBeNull();
    t.updater.emit('update-downloaded', { version: '2.0.0' });
    expect(t.service.getState()).toMatchObject({ banner: 'ready', version: '2.0.0' });
    const applied = t.service.apply();
    await vi.advanceTimersByTimeAsync(119_000);
    expect(t.holdPosts.mock.calls).toEqual([[true]]);
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();
    t.finishPosts();
    await applied;
    expect(t.updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('TC-6: gives up after 120 seconds, and during a backup', async () => {
    const t = setup(true);
    t.updater.emit('update-downloaded', { version: '2.0.0' });
    void t.service.apply();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.service.getState().restart).toBe('busy');
    expect(t.holdPosts.mock.calls).toEqual([[true], [false]]);
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled();

    const busy = setup(true, () => true);
    busy.updater.emit('update-downloaded', { version: '2.0.0' });
    await busy.service.apply();
    expect(busy.service.getState().restart).toBe('busy');
    expect(busy.holdPosts).not.toHaveBeenCalled();
  });
});

it('TC-3, TC-7: macOS opens the download page, and each version is shown once', async () => {
  const t = setup(false);
  expect(t.updater.autoDownload).toBe(false);
  t.service.start();
  t.updater.emit('update-available', { version: '2.0.0' });
  await t.service.apply();
  expect(t.openExternal).toHaveBeenCalledWith(
    'https://github.com/VyNguyen0102/SocialMedia-releases/releases/tag/v2.0.0',
  );
  t.service.dismiss();
  await vi.advanceTimersByTimeAsync(6 * HOUR);
  expect(t.updater.checkForUpdates).toHaveBeenCalledTimes(2);
  t.updater.emit('update-available', { version: '2.0.0' });
  expect(t.service.getState().banner).toBeNull();
  t.service.stop();
});

it('TC-4: a failed automatic check is one warning and nothing else', async () => {
  const t = setup(true);
  t.updater.checkForUpdates.mockImplementation(() => {
    t.updater.emit('error', new Error('offline'));
    return Promise.reject(new Error('offline'));
  });
  t.service.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(t.warn).toHaveBeenCalledTimes(1);
  expect(t.onChanged).not.toHaveBeenCalled();
  // A download that fails later is not an unhandled rejection either.
  t.updater.checkForUpdates.mockImplementation(() =>
    Promise.resolve({ downloadPromise: Promise.reject(new Error('x')) }),
  );
  await vi.advanceTimersByTimeAsync(6 * HOUR);
  expect(t.warn).toHaveBeenCalledTimes(2);
  t.service.stop();
});

it('TC-5: development never checks', async () => {
  const deps = { holdPosts: vi.fn(), postsDone: vi.fn(), isBusy: vi.fn(), openExternal: vi.fn() };
  const service = createUpdateService({
    ...{ ...deps, updater: null, canInstall: true, onChanged: vi.fn() },
  });
  service.start();
  expect(vi.getTimerCount()).toBe(0);
  await service.check();
  expect(service.getState()).toMatchObject({ enabled: false, checking: false });
});

it('TC-8: a manual check always ends with an answer', async () => {
  const t = setup(true);
  const cases = [
    ['update-not-available', {}, 'current'],
    ['update-available', { version: '2.0.0' }, 'available'],
    ['error', new Error('offline'), 'failed'],
  ] as const;
  for (const [event, value, result] of cases) {
    t.updater.checkForUpdates.mockImplementation(() => {
      expect(t.service.getState().checking).toBe(true);
      t.updater.emit(event, value);
      return Promise.resolve(null);
    });
    await t.service.check();
    expect(t.service.getState()).toMatchObject({ checking: false, result });
  }
});

it('dismiss cancels an in-flight apply and check clears checking when no event fires', async () => {
  const t = setup(true);
  t.updater.emit('update-downloaded', { version: '2.0.0' });
  const applied = t.service.apply();
  expect(t.holdPosts.mock.calls).toEqual([[true]]);
  t.service.dismiss();
  expect(t.holdPosts.mock.calls).toEqual([[true], [false]]);
  t.finishPosts();
  await applied;
  expect(t.updater.quitAndInstall).not.toHaveBeenCalled();

  t.updater.checkForUpdates.mockResolvedValue(null);
  await t.service.check();
  expect(t.service.getState().checking).toBe(false);
});

it('TC-9: the tag has to be the version', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  const check = (tag: string) =>
    spawnSync(process.execPath, ['scripts/check-tag-version.mjs', tag], { encoding: 'utf8' });
  expect(check(`v${version}`).status).toBe(0);
  for (const tag of ['v99.0.0', version, '']) {
    const { status, stderr } = check(tag);
    expect(status).toBe(1);
    expect(stderr).toContain(`"${tag}"`);
    expect(stderr).toContain(version);
  }
});
