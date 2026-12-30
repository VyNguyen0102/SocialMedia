export type MediaKind = 'image' | 'video';
export type MediaSource = 'upload' | 'generated' | 'edited';

export interface MediaItem {
  id: string;
  kind: MediaKind;
  /** Relative to userData/media. */
  filePath: string;
  sha256: string;
  mime: string;
  width: number;
  height: number;
  /** Seconds; null for images. */
  duration: number | null;
  /** These are null for images. */
  videoCodec: string | null;
  audioCodec: string | null;
  fps: number | null;
  rotation: number | null;
  posterPath: string | null;
  size: number;
  source: MediaSource;
  prompt: string | null;
  parentId: string | null;
  originalName: string;
  createdAt: string;
}

export type RejectReason =
  'FILE_TOO_LARGE' | 'UNSUPPORTED_FORMAT' | 'INVALID_IMAGE' | 'INVALID_VIDEO' | 'IMPORT_FAILED';

export type ImportResult =
  | { name: string; status: 'added' | 'duplicate'; item: MediaItem }
  | { name: string; status: 'rejected'; reason: RejectReason };

/** A post that needs the media, so it cannot be deleted. */
export interface BlockingUsage {
  postTitle: string;
  accountName: string;
  status: string;
}

export type DeleteMediaResult =
  | { status: 'deleted' }
  | { status: 'blocked'; usages: BlockingUsage[] }
  /** The titles of the drafts and the texts of the samples that would lose the media. */
  | { status: 'needs_confirm'; drafts: string[]; samples: string[] };

export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;

/** Served by the main process; see src/main/media/protocol.ts. */
export function mediaUrl({ filePath }: Pick<MediaItem, 'filePath'>): string {
  return `media://file/${filePath}`;
}

export function posterUrl(sha256: string): string {
  return `media://poster/${sha256}`;
}

export function thumbUrl(sha256: string): string {
  return `media://thumb/${sha256}`;
}
