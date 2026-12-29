import type { WebContents } from 'electron';
import {
  isIpcEvent,
  unknownEventError,
  type IpcEvent,
  type IpcEventPayload,
} from '../../shared/ipc/channels';

/** The subset of WebContents needed to push events. Lets tests pass a fake. */
export type WebContentsLike = Pick<WebContents, 'send'>;

/** Pushes an allow-listed event to a renderer. */
export function sendEvent<E extends IpcEvent>(
  webContents: WebContentsLike,
  event: E,
  payload: IpcEventPayload<E>,
): void {
  if (!isIpcEvent(event)) {
    throw unknownEventError(event);
  }
  webContents.send(event, payload);
}
