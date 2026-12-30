import type { IpcHandlers } from '../ipc/register';
import { toIpcResult } from '../ipc/result';
import type { PostsService } from './service';

export function createPostsHandlers(
  posts: PostsService,
  /** savedId: the post whose content may have changed. */
  onChanged: (savedId?: string) => void,
): IpcHandlers {
  return {
    'posts:list': () => toIpcResult(() => posts.list()),
    'posts:get': (_event, { id }) => toIpcResult(() => posts.get(id)),
    'posts:save': (_event, input) =>
      toIpcResult(() => {
        const id = posts.save(input);
        onChanged(id);
        return id;
      }),
    'posts:delete': (_event, { id, confirmed }) =>
      toIpcResult(() => {
        const result = posts.delete(id, confirmed);
        if (result.status === 'deleted') onChanged();
        return result;
      }),
  };
}
