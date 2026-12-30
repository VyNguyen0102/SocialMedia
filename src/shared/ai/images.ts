import type { AiFailure } from './types';

export const IMAGE_SHAPES = ['1:1', '4:5', '16:9', '9:16'] as const;
export type ImageShape = (typeof IMAGE_SHAPES)[number];

export const IMAGE_COUNT_MAX = 4;

export interface GenerateImagesInput {
  /** Chosen by the dialog; identifies its images until they are saved or dropped. */
  session: string;
  providerId: string;
  prompt: string;
  shape: ImageShape;
  count: number;
}

export interface GenerateImagesResult {
  /** Previews as data: URLs. */
  previews: string[];
  /** How many of the requested images are missing. */
  failed: number;
  failure: AiFailure | null;
}
