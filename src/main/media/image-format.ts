export type ImageFormat = 'jpg' | 'png' | 'webp' | 'gif';

export const MIME_TYPES: Record<ImageFormat, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** Finds the format from the first bytes. 'other' is an image the app does not support. */
export function detectImageFormat(data: Buffer): ImageFormat | 'other' | null {
  const text = (start: number, end: number) => data.toString('latin1', start, end);
  if (data.length < 12) return null;
  if (text(0, 3) === '\xff\xd8\xff') return 'jpg';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (/^GIF8[79]a$/.test(text(0, 6))) return 'gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp';

  const isBmp = text(0, 2) === 'BM' && data.readUInt32LE(6) === 0; // Reserved bytes.
  const isTiff = ['II*\0', 'MM\0*'].includes(text(0, 4));
  const isIcon = text(0, 4) === '\0\0\x01\0';
  const isHeif = /^ftyp(avif|avis|heic|heix|heif|mif1|msf1)$/.test(text(4, 12));
  return isBmp || isTiff || isIcon || isHeif || text(0, 4) === '8BPS' ? 'other' : null;
}
