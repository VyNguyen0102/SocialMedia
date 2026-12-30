import { useEffect, useState } from 'react';
import type { IpcArgs, IpcChannel, IpcEvent } from '../../shared/ipc/channels';
import { call, type CallValue } from './ipc';

type NoArgsChannel = {
  [C in IpcChannel]: IpcArgs<C> extends [] ? C : never;
}[IpcChannel];

/** Data of a channel; null until loaded. Loads again whenever the event arrives. */
export function useLiveData<C extends NoArgsChannel>(
  channel: C,
  event: IpcEvent,
): CallValue<C> | null {
  const [data, setData] = useState<CallValue<C> | null>(null);

  useEffect(() => {
    let latest = 0;
    const load = async (): Promise<void> => {
      const request = ++latest;
      const next = await call(channel, ...([] as unknown as IpcArgs<C>));
      if (request === latest) setData(() => next);
    };
    void load();
    const unsubscribe = window.api.on(event, () => void load());
    return () => {
      latest = -1;
      unsubscribe();
    };
  }, [channel, event]);

  return data;
}
