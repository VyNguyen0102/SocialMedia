import { execFileSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';

/** Creates a short test video. args come before the output file. */
export function makeVideo(
  path: string,
  { size = '64x36', seconds = 2, args = [] as string[], input = [] as string[] } = {},
): string {
  if (ffmpegPath === null) throw new Error('No ffmpeg');
  const source = `testsrc=size=${size}:rate=10:duration=${seconds}`;
  execFileSync(ffmpegPath, [
    ...['-v', 'error', '-y', '-f', 'lavfi', ...input, '-i', source],
    ...['-f', 'lavfi', '-i', `sine=duration=${seconds}`, '-pix_fmt', 'yuv420p', ...args, path],
  ]);
  return path;
}
