import type { ReviewInput, ReviewResult } from '../../shared/maker/review';
import type { WriteInput, WriteResult } from '../../shared/maker/write';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { PostsService } from '../posts/service';
import type { ProductsRepository } from './products';

export function createMakerHandlers({
  products,
  posts,
  write,
  review,
  onProductsChanged,
  onPostsCreated,
}: {
  products: ProductsRepository;
  posts: Pick<PostsService, 'createDrafts'>;
  write: (input: WriteInput) => Promise<WriteResult>;
  review: (input: ReviewInput) => Promise<ReviewResult>;
  onProductsChanged: () => void;
  onPostsCreated: () => void;
}): IpcHandlers {
  return {
    'products:list': () => toIpcResult(() => products.list()),
    'products:save': (_event, input) =>
      toIpcResult(() => {
        const id = products.save(input);
        onProductsChanged();
        return id;
      }),
    'products:delete': (_event, { id }) =>
      toIpcResult(() => {
        products.delete(id);
        onProductsChanged();
      }),
    'maker:write': (_event, input) => toIpcResultAsync(() => write(input)),
    'maker:review': (_event, input) => toIpcResultAsync(() => review(input)),
    'maker:saveDrafts': (_event, drafts) =>
      toIpcResult(() => {
        const ids = posts.createDrafts(
          drafts.map(({ text, sampleIds }) => ({ text, sampleIds, link: '', accountIds: [] })),
          drafts.some(({ byAi }) => byAi) ? 'llm' : 'manual',
        );
        onPostsCreated();
        return ids;
      }),
  };
}
