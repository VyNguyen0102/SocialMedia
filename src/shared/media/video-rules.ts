import en from '../i18n/en.json';
import { INSTAGRAM_IMAGE_RATIO } from '../platforms/limits';
import type { MediaItem } from './types';

export interface VideoLimits {
  containers?: string[];
  videoCodecs?: string[];
  audioCodecs?: string[];
  minDurationSec?: number;
  maxDurationSec?: number;
  maxSizeBytes?: number;
  /** Width divided by height. */
  minAspectRatio?: number;
  maxAspectRatio?: number;
  minWidth?: number;
  maxFps?: number;
}

export interface VideoRule {
  id: string;
  platform: string;
  accountType: string;
  postKind: string;
  /** The page of the platform that states these limits. */
  sourceUrl: string;
  limits: VideoLimits;
}

/** code is a key of the "video" texts, params are its values. */
export interface VideoViolation {
  code: keyof typeof en.video;
  severity: 'error' | 'warning';
  params: Record<string, string>;
}

/** platform is a plain string, so an unknown one is refused instead of accepted. */
export interface VideoTarget {
  platform: string;
  type: string;
}

type Video = Pick<
  MediaItem,
  | 'kind'
  | 'filePath'
  | 'width'
  | 'height'
  | 'duration'
  | 'size'
  | 'videoCodec'
  | 'audioCodec'
  | 'fps'
>;

const LISTS = ['containers', 'videoCodecs', 'audioCodecs'];
const NUMBERS = [
  ...['minDurationSec', 'maxDurationSec', 'maxSizeBytes', 'minAspectRatio', 'maxAspectRatio'],
  ...['minWidth', 'maxFps'],
];

/** Throws if the file is not a list of complete rules. */
export function parseVideoRules(value: unknown): VideoRule[] {
  if (!Array.isArray(value)) throw new Error('Video rules must be a list');
  for (const rule of value as Partial<Record<keyof VideoRule, unknown>>[]) {
    const name = `Video rule ${String(rule.id)}`;
    for (const key of ['id', 'platform', 'accountType', 'postKind', 'sourceUrl'] as const) {
      if (typeof rule[key] !== 'string' || rule[key] === '') throw new Error(`${name}: no ${key}`);
    }
    if (!URL.canParse(String(rule.sourceUrl)) || !String(rule.sourceUrl).startsWith('https://')) {
      throw new Error(`${name}: sourceUrl is not an https address`);
    }
    const limits = Object.entries((rule.limits ?? {}) as Record<string, unknown>);
    const valid = limits.every(([key, limit]) =>
      LISTS.includes(key)
        ? Array.isArray(limit) && limit.every((item) => typeof item === 'string')
        : NUMBERS.includes(key) && Number.isFinite(limit),
    );
    if (limits.length === 0 || !valid) throw new Error(`${name}: wrong limits`);
  }
  return value as VideoRule[];
}

/** Seconds as m:ss or h:mm:ss. */
export function formatDuration(seconds: number, decimals = 0): string {
  const total = Number(seconds.toFixed(decimals));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = (total % 60).toFixed(decimals).padStart(decimals === 0 ? 2 : 3 + decimals, '0');
  return hours > 0
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${String(minutes)}:${rest}`;
}

/** Both durations, with decimals only if they would look the same without. */
function durations(actual: number, limit: number): { actual: string; limit: string } {
  let decimals = 0;
  const text = (seconds: number): string => formatDuration(seconds, decimals);
  while (decimals < 3 && text(actual) === text(limit)) decimals++;
  return { actual: text(actual), limit: text(limit) };
}

function formatBytes(bytes: number): string {
  const megabytes = bytes / 1024 ** 2;
  return megabytes >= 1024 ? `${(megabytes / 1024).toFixed(1)} GB` : `${megabytes.toFixed(1)} MB`;
}

function ruleKey({ platform, type }: VideoTarget): string {
  if (platform === 'instagram') return 'instagram/business/reel';
  if (platform === 'threads') return 'threads/profile/video';
  // Profiles have no rules of their own; the page rules only warn there.
  return `${platform}/${type === 'fanpage' || type === 'personal' ? 'page' : type}/video`;
}

function checkOne(video: Video, target: VideoTarget, rules: VideoRule[]) {
  const found: Omit<VideoViolation, 'severity'>[] = [];
  const add = (code: VideoViolation['code'], params: Record<string, string>): void => {
    found.push({ code, params });
  };
  const key = ruleKey(target);
  const rule = rules.find((r) => `${r.platform}/${r.accountType}/${r.postKind}` === key);
  if (!rule) {
    add('NO_RULES', { key });
    return found;
  }
  const { limits } = rule;
  const allow = (code: VideoViolation['code'], value: string | null, list?: string[]): void => {
    if (value !== null && list && !list.includes(value)) {
      add(code, { value, list: list.join(', ') });
    }
  };
  allow('CONTAINER', video.filePath.split('.').pop() ?? '', limits.containers);
  allow('VIDEO_CODEC', video.videoCodec, limits.videoCodecs);
  allow('AUDIO_CODEC', video.audioCodec, limits.audioCodecs);

  const duration = video.duration ?? 0;
  if (limits.maxDurationSec !== undefined && duration > limits.maxDurationSec) {
    add('TOO_LONG', durations(duration, limits.maxDurationSec));
  }
  if (limits.minDurationSec !== undefined && duration < limits.minDurationSec) {
    add('TOO_SHORT', durations(duration, limits.minDurationSec));
  }
  if (limits.maxSizeBytes !== undefined && video.size > limits.maxSizeBytes) {
    const [actual, limit] = [formatBytes(video.size), formatBytes(limits.maxSizeBytes)];
    add('TOO_BIG', { actual, limit });
  }
  const ratio = video.width / video.height;
  const { minAspectRatio: min = 0, maxAspectRatio: max = Infinity } = limits;
  if (ratio < min || ratio > max) {
    add('ASPECT', { ratio: ratio.toFixed(2), min: min.toFixed(2), max: max.toFixed(2) });
  }
  if (limits.minWidth !== undefined && video.width < limits.minWidth) {
    add('TOO_NARROW', { width: String(video.width), min: String(limits.minWidth) });
  }
  if (limits.maxFps !== undefined && (video.fps ?? 0) > limits.maxFps) {
    add('FRAME_RATE', { fps: String(Number(video.fps?.toFixed(2))), max: String(limits.maxFps) });
  }
  return found;
}

/** Images that Instagram would refuse. */
function checkImages(media: Video[]): Omit<VideoViolation, 'severity'>[] {
  const { min, max, tolerance } = INSTAGRAM_IMAGE_RATIO;
  return media.flatMap(({ kind, width, height }) => {
    const ratio = width / height;
    if (kind !== 'image' || (ratio >= min - tolerance && ratio <= max + tolerance)) return [];
    return [{ code: 'IMAGE_ASPECT' as const, params: { ratio: ratio.toFixed(2) } }];
  });
}

/** Checks the videos of a post for one account, and its images for Instagram. Personal profiles only get warnings. */
export function checkVideos(
  media: Video[],
  target: VideoTarget,
  rules: VideoRule[],
): VideoViolation[] {
  const videos = media.filter(({ kind }) => kind === 'video');
  const found = videos.flatMap((video) => checkOne(video, target, rules));
  if (target.platform === 'instagram') found.push(...checkImages(media).slice(0, 1));
  if (target.platform === 'facebook') {
    if (videos.length > 1) found.push({ code: 'ONE_VIDEO', params: {} });
    if (videos.length > 0 && videos.length < media.length)
      found.push({ code: 'MIXED', params: {} });
  }
  const severity = target.type === 'personal' ? 'warning' : 'error';
  return found.map((violation) => ({ ...violation, severity }));
}

/** English text for logs and stored errors. */
export function violationMessage({ code, params }: VideoViolation): string {
  return en.video[code].replace(/{{(\w+)}}/g, (_all, name: string) => params[name] ?? '');
}
