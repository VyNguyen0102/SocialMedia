import { describe, expect, it } from 'vitest';
import { loadVideoRules } from '../../../src/main/media/video-rules';
import type { MediaKind } from '../../../src/shared/media/types';
import {
  checkVideos,
  formatDuration,
  parseVideoRules,
  violationMessage,
  type VideoLimits,
} from '../../../src/shared/media/video-rules';

const video = {
  kind: 'video' as MediaKind,
  ...{ filePath: 'x.mp4', width: 1080, height: 1920, duration: 30, size: 1000 },
  ...{ videoCodec: 'h264', audioCodec: 'aac', fps: 30 },
};
const photo = { ...video, kind: 'image' as MediaKind };
const page = { platform: 'facebook', type: 'fanpage' };
const profile = { platform: 'facebook', type: 'personal' };

const rules = (limits: VideoLimits) => [
  {
    ...{ id: 'r', platform: 'facebook', accountType: 'page', postKind: 'video' },
    ...{ sourceUrl: 'https://x.com', limits },
  },
];
const messages = (changes: object, limits: VideoLimits, target = page) =>
  checkVideos([{ ...video, ...changes }], target, rules(limits)).map(violationMessage);

describe('video rules', () => {
  it('TC-2, TC-20: durations', () => {
    const limits = { minDurationSec: 3, maxDurationSec: 90 };
    expect(messages({ duration: 120 }, limits)).toEqual(['Duration 2:00 exceeds 1:30']);
    expect(messages({ duration: 90.4 }, limits)).toEqual(['Duration 1:30.4 exceeds 1:30.0']);
    expect(messages({ duration: 90.04 }, limits)).toEqual(['Duration 1:30.04 exceeds 1:30.00']);
    expect(messages({ duration: 2.6 }, limits)).toEqual(['Duration 0:02.6 is below 0:03.0']);
    expect(messages({ duration: 90 }, limits)).toEqual([]);
    expect([29.97, 59.99, 3725, 3599.9].map((s) => formatDuration(s))).toEqual([
      ...['0:30', '1:00', '1:02:05', '1:00:00'],
    ]);
  });

  it('TC-5: the shipped rules are complete', () => {
    const shipped = loadVideoRules();
    expect(shipped.map((r) => `${r.platform}/${r.accountType}/${r.postKind}`)).toEqual([
      ...['facebook/page/video', 'instagram/business/reel', 'threads/profile/video'],
    ]);
    const [rule] = rules({ maxFps: 60 });
    for (const wrong of [
      ...[{ limits: {} }, { limits: { maxFps: '60' } }, { limits: { maxfps: 60 } }],
      ...[{ sourceUrl: 'http://x.com' }, { platform: '' }],
    ]) {
      expect(() => parseVideoRules([{ ...rule, ...wrong }])).toThrow('Video rule r');
    }
  });

  it('TC-21: every message', () => {
    const limits = {
      ...{ containers: ['mp4', 'mov'], videoCodecs: ['h264', 'hevc'], audioCodecs: ['aac'] },
      ...{ maxSizeBytes: 300 * 1024 ** 2, minAspectRatio: 0.5, maxAspectRatio: 0.6 },
      ...{ minWidth: 540, maxFps: 60 },
    };
    const bad = {
      ...{ filePath: 'x.webm', videoCodec: 'vp9', audioCodec: 'opus', size: 312.5 * 1024 ** 2 },
      ...{ width: 480, height: 270, fps: 120 },
    };
    expect(messages(bad, limits)).toEqual([
      'Container webm is not allowed (allowed: mp4, mov)',
      'Video codec vp9 is not allowed (allowed: h264, hevc)',
      'Audio codec opus is not allowed (allowed: aac)',
      'Size 312.5 MB exceeds 300.0 MB',
      'Aspect ratio 1.78 is outside 0.50 to 0.60',
      'Width 480 px is below 540 px',
      'Frame rate 120 fps exceeds 60 fps',
    ]);
    expect(messages({ audioCodec: null }, limits)).toEqual([]);
  });

  it('TC-22: refuses a platform without rules', () => {
    const check = (platform: string, type: string) =>
      checkVideos([video], { platform, type }, loadVideoRules()).map(violationMessage);
    expect(check('facebook', 'fanpage')).toEqual([]);
    expect(check('instagram', 'any')).toEqual([]);
    expect(check('threads', 'any')).toEqual([]);
    expect(check('x', 'fanpage')).toEqual(['No video rules for x/page/video']);
  });

  it('TC-23, TC-24: pages refuse, profiles only warn', () => {
    const both = [
      ...checkVideos([video, video], page, rules({ maxFps: 60 })),
      ...checkVideos([video, photo], page, rules({ maxFps: 60 })),
    ];
    expect(both.map(violationMessage)).toEqual([
      'Facebook pages allow only one video per post',
      'Facebook pages cannot mix a video with photos in one post',
    ]);
    expect(both.every(({ severity }) => severity === 'error')).toBe(true);
    const long = { ...video, duration: 120 };
    expect(checkVideos([long, photo], profile, rules({ maxDurationSec: 90 }))).toMatchObject([
      { code: 'TOO_LONG', severity: 'warning' },
      { code: 'MIXED', severity: 'warning' },
    ]);
    expect(checkVideos([photo, photo], page, [])).toEqual([]);
  });
});
