/** In pixels of the image as it is shown, after its EXIF rotation. */
export interface CropRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropRequest {
  id: string;
  /** Null keeps the size of the region. */
  presetId: string | null;
  region: CropRegion;
}

export interface CropPreset {
  id: string;
  /** Names of networks are not translated. */
  platform: 'Facebook' | 'Instagram' | 'Threads';
  shape: 'square' | 'portrait' | 'landscape' | 'story';
  width: number;
  height: number;
}

const preset = (
  platform: CropPreset['platform'],
  shape: CropPreset['shape'],
  width: number,
  height: number,
): CropPreset => ({ id: `${platform}-${shape}`, platform, shape, width, height });

export const CROP_PRESETS: CropPreset[] = [
  preset('Facebook', 'square', 1080, 1080),
  preset('Facebook', 'portrait', 1080, 1350),
  preset('Facebook', 'landscape', 1200, 630),
  preset('Facebook', 'story', 1080, 1920),
  preset('Instagram', 'square', 1080, 1080),
  preset('Instagram', 'portrait', 1080, 1350),
  preset('Instagram', 'landscape', 1080, 566),
  preset('Threads', 'portrait', 1080, 1350),
];

type Size = Pick<CropRegion, 'width' | 'height'>;

/** The largest region in the middle of an image with the ratio of the target. */
export function centeredRegion(image: Size, target: Size): CropRegion {
  const scale = Math.min(image.width / target.width, image.height / target.height);
  const width = target.width * scale;
  const height = target.height * scale;
  return { x: (image.width - width) / 2, y: (image.height - height) / 2, width, height };
}

export function isUpscaled(region: Size, target: Size): boolean {
  // Dragging gives fractions of a pixel.
  return Math.round(region.width) < target.width || Math.round(region.height) < target.height;
}

/** Whole pixels inside the image, or null if nothing is left. */
export function clampRegion(region: CropRegion, image: Size): CropRegion | null {
  const values = [region.x, region.y, region.width, region.height];
  if (!values.every(Number.isFinite)) return null;
  const [x = 0, y = 0, width = 0, height = 0] = values.map(Math.round);
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.min(image.width, x + width);
  const bottom = Math.min(image.height, y + height);
  if (width < 1 || height < 1 || right - left < 1 || bottom - top < 1) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
