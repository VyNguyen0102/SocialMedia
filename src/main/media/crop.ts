import { join } from 'node:path';
import sharp from 'sharp';
import { clampRegion, CROP_PRESETS, type CropRequest } from '../../shared/media/crop';
import type { ImportResult } from '../../shared/media/types';
import { CodedError } from '../ipc/result';
import type { MediaService } from './service';

const QUALITY = 90;

export interface ImageCropper {
  crop(request: CropRequest): Promise<ImportResult>;
  isAnimated(id: string): Promise<boolean>;
}

/** Cuts a region out of a library image and stores it as a new item. */
export function createImageCropper(
  media: Pick<MediaService, 'get' | 'importData'>,
  folder: string,
): ImageCropper {
  return {
    async crop({ id, presetId, region }) {
      const item = media.get(id);
      const preset = CROP_PRESETS.find((candidate) => candidate.id === presetId);
      const area = clampRegion(region, item);
      if (item.kind !== 'image' || (presetId !== null && !preset) || !area) {
        throw new CodedError('INVALID_CROP', 'The region is not inside the image');
      }
      const { x, y, width, height } = area;
      let image = sharp(join(folder, item.filePath))
        .autoOrient()
        .extract({ left: x, top: y, width, height });
      if (preset) image = image.resize(preset.width, preset.height, { fit: 'fill' });
      if (item.mime === 'image/jpeg') image = image.jpeg({ quality: QUALITY });
      else if (item.mime === 'image/webp') image = image.webp({ quality: QUALITY });
      else image = image.png();
      const data = await image.toBuffer();
      return media.importData(data, item.originalName, { source: 'edited', parentId: id });
    },
    async isAnimated(id) {
      const { pages = 1 } = await sharp(join(folder, media.get(id).filePath)).metadata();
      return pages > 1;
    },
  };
}
