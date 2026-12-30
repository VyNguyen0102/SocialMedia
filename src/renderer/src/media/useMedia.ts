import type { MediaItem } from '../../../shared/media/types';
import { useLiveData } from '../useLiveData';

export function useMedia(): MediaItem[] | null {
  return useLiveData('media:list', 'media:changed');
}

export function formatSize(bytes: number, language: string): string {
  const megabytes = bytes / 1024 / 1024;
  const [value, unit] = megabytes >= 1 ? [megabytes, 'MB'] : [bytes / 1024, 'KB'];
  return `${value.toLocaleString(language, { maximumFractionDigits: 1 })} ${unit}`;
}
