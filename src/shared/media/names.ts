import type { MediaItem, MediaKind, MediaSource } from './types';

/** Lower case without accents, for searching. */
export function normalizeName(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
}

export interface MediaFilter {
  query: string;
  kind: MediaKind | 'all';
  source: MediaSource | 'all';
}

export function matchesMedia(
  item: Pick<MediaItem, 'originalName' | 'kind' | 'source'>,
  { query, kind, source }: MediaFilter,
): boolean {
  return (
    (kind === 'all' || item.kind === kind) &&
    (source === 'all' || item.source === source) &&
    normalizeName(item.originalName).includes(normalizeName(query.trim()))
  );
}

/** File name of a generated image. The extension has no dot. */
export function generatedName(prompt: string, extension: string): string {
  const slug = normalizeName([...prompt].slice(0, 40).join(''))
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'image'}.${extension}`;
}

/** File name of an edited copy, for example "beach (Instagram 4:5).jpg". */
export function editedName(parentName: string, preset: string, extension: string): string {
  return `${parentName.replace(/\.[^.]+$/, '')} (${preset}).${extension}`;
}
