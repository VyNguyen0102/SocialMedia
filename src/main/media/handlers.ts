import type { ImportResult } from '../../shared/media/types';
import type { VideoRule } from '../../shared/media/video-rules';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { MediaService } from './service';

export function createMediaHandlers(
  media: MediaService,
  videoRules: VideoRule[],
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
    'media:delete': (_event, { id, confirmed }) =>
      toIpcResultAsync(async () => {
        const result = await media.delete(id, confirmed);
        if (result.status === 'deleted') onChanged();
        return result;
      }),
  };
}
