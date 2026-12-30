import type { PostMedia } from '../posts/types';

export const VIDEO_ASPECTS = ['16:9', '9:16', '1:1'] as const;
export type VideoAspect = (typeof VIDEO_ASPECTS)[number];

export interface VideoParams {
  aspect: VideoAspect;
  /** Seconds; null leaves it to the model. */
  duration: number | null;
}

/** What a provider type offers. The first of each is preselected. */
export const VIDEO_OPTIONS: Record<
  string,
  { aspects: VideoAspect[]; durations: (number | null)[] } | undefined
> = {
  gemini: { aspects: ['16:9', '9:16'], durations: [5, 8, 10, 15] },
  // Every model has its own limits.
  replicate: { aspects: [...VIDEO_ASPECTS], durations: [null, 5, 8, 10] },
  fal: { aspects: [...VIDEO_ASPECTS], durations: [null, 5, 8, 10] },
};

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type JobErrorCode =
  | 'submit_failed'
  | 'provider_error'
  | 'timeout'
  | 'provider_missing'
  | 'interrupted'
  | 'download_failed'
  | 'expired';

export interface VideoJob {
  id: string;
  prompt: string;
  status: JobStatus;
  /** 0 to 100; null if the provider does not tell. */
  progress: number | null;
  queuePosition: number | null;
  errorCode: JobErrorCode | null;
  /** The provider's own words. */
  error: string | null;
  mayCharge: boolean;
  mediaId: string | null;
  createdAt: string;
}

export interface CreateJobInput {
  providerId: string;
  prompt: string;
  params: VideoParams;
  /** The post that gets the video, or one account's version of it. */
  target: { postId: string; accountId: string | null } | null;
}

/** Tells an open editor that a video was added to its post. */
export interface AttachedVideo {
  postId: string;
  accountId: string | null;
  media: PostMedia;
}

export const isActive = ({ status }: VideoJob): boolean =>
  status === 'queued' || status === 'running';
export const canRetryDownload = ({ errorCode }: VideoJob): boolean =>
  errorCode === 'download_failed';
