import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { sendEvent, type WebContentsLike } from '../../../src/main/ipc/events';
import { createAppHandlers } from '../../../src/main/ipc/handlers';
import {
  registerIpcHandlers,
  type IpcHandlers,
  type IpcMainLike,
} from '../../../src/main/ipc/register';
import { createApi, type IpcRendererLike } from '../../../src/preload/api';
import { IPC_CHANNELS, IPC_EVENTS } from '../../../src/shared/ipc/channels';

const pkgVersion = (
  JSON.parse(readFileSync(resolve(__dirname, '../../../package.json'), 'utf8')) as {
    version: string;
  }
).version;

type Registered = (...args: unknown[]) => void;

function fakeIpcRenderer() {
  const registered: { channel: string; fn: Registered }[] = [];
  const invoke = vi.fn((channel: string) =>
    channel === 'app:getVersion' ? Promise.resolve(pkgVersion) : Promise.resolve(undefined),
  );
  const on = vi.fn((channel: string, fn: Registered) => {
    registered.push({ channel, fn });
  });
  const removeListener = vi.fn();
  const ipc = { invoke, on, removeListener } as unknown as IpcRendererLike;
  return { ipc, invoke, on, removeListener, registered };
}

describe('TC-4: preload getVersion uses the allowed channel', () => {
  it('TC-4 resolves to package.json version via app:getVersion', async () => {
    const fake = fakeIpcRenderer();
    const api = createApi(fake.ipc);

    await expect(api.app.getVersion()).resolves.toBe(pkgVersion);
    expect(fake.invoke).toHaveBeenCalledTimes(1);
    expect(fake.invoke).toHaveBeenCalledWith('app:getVersion');
  });

  it('TC-4 main handler for app:getVersion returns app.getVersion()', () => {
    const handlers = createAppHandlers({ getVersion: () => pkgVersion });
    const handler = handlers['app:getVersion'];
    expect(handler).toBeDefined();
    expect(handler?.({} as never)).toBe(pkgVersion);
  });
});

describe('TC-5: allow-lists for channels and events', () => {
  it('TC-5 allow-lists contain the first channel and event', () => {
    expect(Object.keys(IPC_CHANNELS)).toContain('app:getVersion');
    expect(Object.keys(IPC_EVENTS)).toContain('app:ready');
  });

  it('TC-5 step 1: invoke with an unknown channel rejects and never calls ipcRenderer.invoke', async () => {
    const fake = fakeIpcRenderer();
    const api = createApi(fake.ipc);
    const invokeUnknown = api.invoke as (channel: string) => Promise<unknown>;

    await expect(invokeUnknown('not:a-channel')).rejects.toThrow('Unknown IPC channel');
    await expect(invokeUnknown('not:a-channel')).rejects.toThrow(
      'Unknown IPC channel: not:a-channel',
    );
    expect(fake.invoke).not.toHaveBeenCalled();
  });

  it('TC-5 step 1b: inherited object keys are not treated as channels', async () => {
    const fake = fakeIpcRenderer();
    const invokeUnknown = createApi(fake.ipc).invoke as (channel: string) => Promise<unknown>;
    await expect(invokeUnknown('toString')).rejects.toThrow('Unknown IPC channel');
    expect(fake.invoke).not.toHaveBeenCalled();
  });

  it('TC-5 step 2: registerIpcHandlers throws for an unlisted channel and registers nothing for it', () => {
    const handle = vi.fn();
    const ipcMain = { handle } as unknown as IpcMainLike;
    const handlers = { 'not:a-channel': () => 'x' } as unknown as IpcHandlers;

    expect(() => registerIpcHandlers(ipcMain, handlers)).toThrow('Unknown IPC channel');
    expect(handle).not.toHaveBeenCalledWith('not:a-channel', expect.anything());
    expect(handle).not.toHaveBeenCalled();
  });

  it('TC-5 step 2b: registerIpcHandlers registers listed channels', () => {
    const handle = vi.fn();
    const ipcMain = { handle } as unknown as IpcMainLike;
    registerIpcHandlers(ipcMain, createAppHandlers({ getVersion: () => '1.2.3' }));
    expect(handle).toHaveBeenCalledTimes(1);
    expect(handle).toHaveBeenCalledWith('app:getVersion', expect.any(Function));
  });

  it('TC-5 steps 3-4: on() forwards only the payload and unsubscribe removes the same wrapper once', () => {
    const fake = fakeIpcRenderer();
    const api = createApi(fake.ipc);
    const listener = vi.fn();

    const unsubscribe = api.on('app:ready', listener);
    expect(fake.on).toHaveBeenCalledTimes(1);
    expect(fake.on.mock.calls[0]?.[0]).toBe('app:ready');

    const stored = fake.registered[0];
    expect(stored).toBeDefined();
    const fakeEvent = { sender: {}, senderId: 0 };
    stored?.fn(fakeEvent, { version: '1.2.3' });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]).toHaveLength(1);
    expect(listener.mock.calls[0]?.[0]).toEqual({ version: '1.2.3' });

    unsubscribe();
    unsubscribe();
    expect(fake.removeListener).toHaveBeenCalledTimes(1);
    expect(fake.removeListener.mock.calls[0]?.[0]).toBe('app:ready');
    expect(fake.removeListener.mock.calls[0]?.[1]).toBe(stored?.fn);
  });

  it('TC-5 step 5: on() with an unlisted event throws synchronously and never calls ipcRenderer.on', () => {
    const fake = fakeIpcRenderer();
    const api = createApi(fake.ipc);
    const onUnknown = api.on as (event: string, listener: () => void) => () => void;

    expect(() => onUnknown('not:an-event', vi.fn())).toThrow('Unknown IPC event');
    expect(() => onUnknown('not:an-event', vi.fn())).toThrow('Unknown IPC event: not:an-event');
    expect(fake.on).not.toHaveBeenCalled();
  });

  it('TC-5 step 6: sendEvent sends a listed event once', () => {
    const send = vi.fn();
    const webContents = { send } as unknown as WebContentsLike;

    sendEvent(webContents, 'app:ready', { version: '1.2.3' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('app:ready', { version: '1.2.3' });
  });

  it('TC-5 step 7: sendEvent with an unlisted event throws and never calls webContents.send', () => {
    const send = vi.fn();
    const webContents = { send } as unknown as WebContentsLike;
    const sendUnknown = sendEvent as (wc: WebContentsLike, event: string, payload: unknown) => void;

    expect(() => sendUnknown(webContents, 'not:an-event', {})).toThrow('Unknown IPC event');
    expect(send).not.toHaveBeenCalled();
  });
});
