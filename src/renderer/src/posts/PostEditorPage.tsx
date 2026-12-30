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
  const [loaded, setLoaded] = useState<{ id: string; post: Post } | null>(null);
  const [loadError, setLoadError] = useState<{ id: string; text: string } | null>(null);
  const navigate = useNavigate();
  const passedOn = (useLocation().state as EditorState | null)?.skipped ?? [];
  const [refusedState, setRefusedState] = useState<{
    id: string;
    skipped: SkippedTarget[];
  } | null>(null);
  // A new form starts from the saved post.
  const [version, setVersion] = useState(0);

  const reload = async (id: string, skipped: SkippedTarget[]): Promise<void> => {
    if (id !== postId) {
      await navigate(`/posts/${id}`, { replace: true, state: { skipped } satisfies EditorState });
      return;
    }
    const fresh = await call('posts:get', { id });
    setLoaded({ id, post: fresh });
    setRefusedState({ id, skipped });
    setVersion((v) => v + 1);
  };

  useEffect(() => {
    if (postId === 'new') return;
    let active = true;
    call('posts:get', { id: postId }).then(
      (next) => {
        if (active) {
          setLoaded({ id: postId, post: next });
          setLoadError(null);
        }
      },
      (err: unknown) => {
        if (active) setLoadError({ id: postId, text: errorText(t, err) });
      },
    );
    return () => {
      active = false;
    };
  }, [postId, t]);

  const post = postId === 'new' ? NEW_POST : loaded?.id === postId ? loaded.post : null;
  const error = loadError?.id === postId ? loadError.text : null;
  const refused = refusedState?.id === postId ? refusedState.skipped : null;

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
