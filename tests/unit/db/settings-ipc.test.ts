import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { registerIpcHandlers, type IpcMainLike } from '../../../src/main/ipc/register';
import { createSettingsHandlers } from '../../../src/main/settings/handlers';
import { createSettingsRepository } from '../../../src/main/settings/repository';
import { createApi, type IpcRendererLike } from '../../../src/preload/api';
import { IPC_CHANNELS } from '../../../src/shared/ipc/channels';
import { getIpcErrorCode } from '../../../src/shared/ipc/errors';
import {
  SETTINGS_SCHEMA,
  type SettingsContext,
  type UiLanguage,
} from '../../../src/shared/settings/schema';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();

type Handler = (event: unknown, ...args: unknown[]) => unknown;

/** Real handlers and preload API joined by a fake ipcMain / ipcRenderer pair. */
function setup() {
  const db = openDb();
  migrate(db, bundledMigrations);
  const getOsLocale = vi.fn(() => 'en-US');
  const handlers = new Map<string, Handler>();
  const ipcMain = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
  } as unknown as IpcMainLike;
  registerIpcHandlers(
    ipcMain,
    createSettingsHandlers(createSettingsRepository(db, () => ({ osLocale: getOsLocale() }))),
  );

  const invoke = (channel: string, ...args: unknown[]) =>
    Promise.resolve(handlers.get(channel)?.({}, ...args));
  const api = createApi({ invoke } as unknown as IpcRendererLike);
  return { db, api, invoke, getOsLocale };
}

describe('settings IPC', () => {
  it('TC-12: handlers return error envelopes and the preload rethrows them with a code', async () => {
    const { api, invoke } = setup();
    await api.settings.set('ui.language', 'vi');

    const failure = (code: string) => ({ ok: false, error: { code, message: expect.any(String) } });
    expect(await invoke('settings:get', { key: 'accessToken' })).toEqual(
      failure('UNKNOWN_SETTING'),
    );
    expect(await invoke('settings:set', { key: 'ui.language', value: 'xx' })).toEqual(
      failure('INVALID_SETTING_VALUE'),
    );
    expect(await invoke('settings:get', { key: 'ui.language' })).toEqual({ ok: true, value: 'vi' });

    const err = await (api.settings.get as (key: string) => Promise<unknown>)('accessToken').catch(
      (e: unknown) => e,
    );
    expect((err as Error).message).toMatch(/^\[UNKNOWN_SETTING\] /);
    expect(getIpcErrorCode(err)).toBe('UNKNOWN_SETTING');
    expect(getIpcErrorCode(new Error('plain'))).toBeNull();

    for (const key of Object.keys(SETTINGS_SCHEMA)) {
      expect(key).not.toMatch(/token|secret|password|api.?key|credential/i);
    }
  });

  it('TC-12: unexpected failures and malformed requests also become envelopes', async () => {
    const { db, invoke } = setup();
    expect(await invoke('settings:get')).toMatchObject({ ok: false });
    db.exec('DROP TABLE settings');
    expect(await invoke('settings:get', { key: 'ui.language' })).toMatchObject({
      ok: false,
      error: { code: 'INTERNAL_ERROR' },
    });
  });

  it('TC-22: settings channels are allow-listed and reachable through the bridge', async () => {
    expect(IPC_CHANNELS).toMatchObject({ 'settings:get': true, 'settings:set': true });
    const { api } = setup();
    await expect(api.invoke('settings:get', { key: 'ui.language' })).resolves.toEqual({
      ok: true,
      value: 'en',
    });
    await expect(api.settings.get('ui.language')).resolves.toBe('en');
  });

  it('TC-24: every call reads the locale through getOsLocale()', async () => {
    const { api, getOsLocale } = setup();
    const defaultValue = vi.spyOn(
      SETTINGS_SCHEMA['ui.language'] as { default: (context: SettingsContext) => UiLanguage },
      'default',
    );

    getOsLocale.mockReturnValue('vi-VN');
    expect(await api.settings.get('ui.language')).toBe('vi');
    expect(defaultValue).toHaveBeenLastCalledWith({ osLocale: 'vi-VN' });
    getOsLocale.mockReturnValue('en-US');
    expect(await api.settings.get('ui.language')).toBe('en');
    expect(defaultValue).toHaveBeenLastCalledWith({ osLocale: 'en-US' });
    expect(getOsLocale).toHaveBeenCalledTimes(2);
    defaultValue.mockRestore();

    const main = resolve(__dirname, '../../../src/main');
    const callers = readdirSync(main, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .filter((file) =>
        /\.(getLocale|getPreferredSystemLanguages)\(/.test(readFileSync(join(main, file), 'utf8')),
      );
    expect(callers).toEqual([join('locale', 'os-locale.ts')]);
  });
});
