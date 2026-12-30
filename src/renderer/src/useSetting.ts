import { useEffect, useState } from 'react';
import type { SettingKey, SettingValue } from '../../shared/settings/schema';

/** A saved setting; the default is shown until it is loaded. set only changes what is shown. */
export function useSetting<K extends SettingKey>(
  key: K,
  initial: SettingValue<K>,
): [SettingValue<K>, (value: SettingValue<K>) => void] {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    void window.api.settings.get(key).then(setValue);
  }, [key]);
  return [value, setValue];
}
