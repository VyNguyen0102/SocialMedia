import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { Post } from '../../../shared/posts/types';
import type { SkippedTarget } from '../../../shared/scheduler/types';
import { useAccounts } from '../accounts/useAccounts';
import { call, errorText } from '../ipc';
import { useMedia } from '../media/useMedia';
import { PostForm } from './PostForm';

/** Refused targets of a new post, passed on while its own page opens. */
interface EditorState {
  skipped?: SkippedTarget[];
}

const NEW_POST: Post = {
  id: '',
  text: '',
  link: '',
  updatedAt: '',
  media: [],
  targets: [],
  variations: [],
};

/** Loads what the editor needs. The route is /posts/new or /posts/<id>. */
export function PostEditorPage(): React.JSX.Element {
  const { t } = useTranslation();
  const { postId = 'new' } = useParams();
  const accounts = useAccounts();
  const library = useMedia();
  const [post, setPost] = useState<Post | null>(postId === 'new' ? NEW_POST : null);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const passedOn = (useLocation().state as EditorState | null)?.skipped ?? [];
  const [refused, setRefused] = useState<SkippedTarget[] | null>(null);
  // A new form starts from the saved post.
  const [version, setVersion] = useState(0);

  const reload = async (id: string, skipped: SkippedTarget[]): Promise<void> => {
    if (id !== postId) {
      await navigate(`/posts/${id}`, { replace: true, state: { skipped } satisfies EditorState });
      return;
    }
    setPost(await call('posts:get', { id }));
    setRefused(skipped);
    setVersion(version + 1);
  };

  useEffect(() => {
    if (postId === 'new') return;
    call('posts:get', { id: postId }).then(setPost, (err: unknown) => setError(errorText(t, err)));
  }, [postId, t]);

  return (
    <>
      <Link to="/posts">{t('posts.back')}</Link>
      <h1>{postId === 'new' ? t('posts.new') : t('posts.edit')}</h1>
      {error && <p role="alert">{error}</p>}
      {post && accounts && library && (
        <PostForm
          key={`${post.id} ${String(version)}`}
          post={post}
          accounts={accounts}
          library={library}
          skipped={refused ?? passedOn}
          onReload={reload}
        />
      )}
    </>
  );
}
