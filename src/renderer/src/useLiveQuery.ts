import { useEffect, useState } from 'react';
import type { IpcEvent } from '../../shared/ipc/channels';

/**
 * Data of a query with arguments; null until loaded. Loads again when the event
 * arrives or load changes, so load must come from useCallback.
 */
export function useLiveQuery<T>(load: () => Promise<T>, event: IpcEvent): T | null {
  const [data, setData] = useState<T | null>(null);

  useEffect(() => {
    let latest = 0;
    const run = async (): Promise<void> => {
      const request = ++latest;
      const next = await load();
      if (request === latest) setData(() => next);
    };
    void run();
    const unsubscribe = window.api.on(event, () => void run());
    return () => {
      latest = -1;
      unsubscribe();
    };
  }, [load, event]);

  return data;
}
