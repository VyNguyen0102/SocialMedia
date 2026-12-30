import { execFile } from 'node:child_process';
import { open } from 'node:fs/promises';
import { promisify } from 'node:util';
import ffprobe from '@ffprobe-installer/ffprobe';
import ffmpegPath from 'ffmpeg-static';

export type VideoFormat = 'mp4' | 'mov' | 'webm';

export const VIDEO_MIME_TYPES: Record<VideoFormat, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

export interface VideoInfo {
  format: VideoFormat;
  /** Size on screen: rotated, with square pixels. */
  width: number;
  height: number;
  /** Seconds. */
  duration: number;
  videoCodec: string;
  audioCodec: string | null;
  fps: number;
  /** Degrees. */
  rotation: number;
}

/** The parts of ffprobe's JSON that the app reads. */
export interface ProbeOutput {
  format?: { format_name?: string; duration?: string; tags?: { major_brand?: string } };
  streams?: {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    sample_aspect_ratio?: string;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    duration?: string;
    tags?: { rotate?: string };
    side_data_list?: { rotation?: number }[];
    disposition?: { attached_pic?: number };
  }[];
}

const run = promisify(execFile);
const TIMEOUT_MS = 60_000;
const POSTER_MAX_BYTES = 64 * 1024 * 1024;

/** Programs cannot start from inside the app's archive. */
export function unpackedPath(path: string): string {
  return path.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked');
}

export async function readStart(path: string): Promise<Buffer> {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(64), 0, 64, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/** True if the first bytes or the name are those of a video, readable or not. */
export function looksLikeVideo(start: Buffer, name: string): boolean {
  const text = start.toString('latin1');
  return (
    /^.{4}(ftyp|moov|mdat|wide|free|skip)/s.test(text) ||
    text.startsWith('\x1aE\xdf\xa3') ||
    /^RIFF.{4}AVI /s.test(text) ||
    /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|mpe?g|3gp)$/i.test(name)
  );
}

function ratio(text: string | undefined, separator: string): number {
  const [top = 0, bottom = 0] = (text ?? '').split(separator).map(Number);
  return top > 0 && bottom > 0 ? top / bottom : 0;
}

/** Null if there is no video in the file, 'other' if the app does not support it. */
export function readProbe(output: ProbeOutput, start: Buffer): VideoInfo | 'other' | null {
  const names = output.format?.format_name?.split(',') ?? [];
  let format: VideoFormat;
  if (names.includes('mp4')) {
    format = (output.format?.tags?.major_brand ?? 'qt').trim() === 'qt' ? 'mov' : 'mp4';
  } else if (names.includes('webm') && start.includes('webm'))
    format = 'webm'; // Not Matroska.
  else return names.length > 0 ? 'other' : null;

  const streams = output.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const audio = streams.find((s) => s.codec_type === 'audio');
  const formatDuration = Number(output.format?.duration);
  const streamDuration = Number(video?.duration);
  const duration = formatDuration > 0 ? formatDuration : streamDuration;
  if (!video?.width || !video.height || !video.codec_name || !(duration > 0)) return null;

  const matrix = video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation;
  const rotation = Number(video.tags?.rotate ?? matrix ?? 0);
  const width = Math.round(video.width * (ratio(video.sample_aspect_ratio, ':') || 1));
  const turned = Math.abs(rotation) % 180 === 90;
  return {
    format,
    width: turned ? video.height : width,
    height: turned ? width : video.height,
    duration,
    videoCodec: video.codec_name,
    audioCodec: audio?.codec_name ?? null,
    fps: ratio(video.avg_frame_rate, '/') || ratio(video.r_frame_rate, '/'),
    rotation,
  };
}

export async function probeVideo(path: string): Promise<VideoInfo | 'other' | null> {
  const start = await readStart(path);
  try {
    const { stdout } = await run(
      unpackedPath(ffprobe.path),
      ['-v', 'error', '-of', 'json', '-show_format', '-show_streams', path],
      { timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
    );
    return readProbe(JSON.parse(stdout) as ProbeOutput, start);
  } catch (err) {
    // The program ran and refused the file. Anything else is a problem of the app.
    if (typeof (err as { code?: unknown }).code === 'number') return null;
    throw err;
  }
}

/** A JPEG of the picture at one second, or of the first one in shorter videos. */
export async function createPoster(
  path: string,
  { width, height, duration }: Pick<VideoInfo, 'width' | 'height' | 'duration'>,
): Promise<Buffer> {
  if (ffmpegPath === null) throw new Error('No ffmpeg for this computer');
  const binary = unpackedPath(ffmpegPath);
  const extract = async (atSeconds: string): Promise<Buffer> => {
    const { stdout } = await run(
      binary,
      [
        ...['-v', 'error', '-ss', atSeconds, '-i', path, '-frames:v', '1'],
        ...['-vf', `scale=${width}:${height},setsar=1`, '-c:v', 'mjpeg', '-q:v', '3'],
        ...['-f', 'image2pipe', 'pipe:1'],
      ],
      { timeout: TIMEOUT_MS, maxBuffer: POSTER_MAX_BYTES, encoding: 'buffer', windowsHide: true },
    );
    return stdout;
  };
  if (duration > 1) {
    const frame = await extract('1');
    if (frame.length > 0) return frame;
  }
  return extract('0');
}
