import type { ImportResult } from '../../shared/media/types';
import type { VideoRule } from '../../shared/media/video-rules';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { ImageCropper } from './crop';
import type { MediaService } from './service';

export function createMediaHandlers(
  media: MediaService,
  videoRules: VideoRule[],
  cropper: ImageCropper,
  onChanged: () => void,
): IpcHandlers {
  return {
    'media:getVideoRules': () => toIpcResult(() => videoRules),
    'media:list': () => toIpcResult(() => media.list()),
    'media:import': (_event, { paths }) =>
      toIpcResultAsync(async () => {
        const results: ImportResult[] = [];
        for (const path of paths) results.push(await media.importFile(path));
        onChanged();
        return results;
      }),
    'media:isAnimated': (_event, { id }) => toIpcResultAsync(() => cropper.isAnimated(id)),
    'media:crop': (_event, request) =>
      toIpcResultAsync(async () => {
        const result = await cropper.crop(request);
        onChanged();
        return result;
      }),
    'media:delete': (_event, { id, confirmed }) =>
      toIpcResultAsync(async () => {
        const result = await media.delete(id, confirmed);
        if (result.status === 'deleted') onChanged();
        return result;
      }),
  };
}
