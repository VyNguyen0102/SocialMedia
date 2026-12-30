import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import type { Post } from '../../../shared/posts/types';
import { useAccounts } from '../accounts/useAccounts';
import { call, errorText } from '../ipc';
import { useMedia } from '../media/useMedia';
import { PostForm } from './PostForm';

const NEW_POST: Post = { id: '', text: '', link: '', updatedAt: '', media: [], targets: [] };

/** Loads what the editor needs. The route is /posts/new or /posts/<id>. */
export function PostEditorPage(): React.JSX.Element {
  const { t } = useTranslation();
  const { postId = 'new' } = useParams();
  const accounts = useAccounts();
  const library = useMedia();
  const [post, setPost] = useState<Post | null>(postId === 'new' ? NEW_POST : null);
  const [error, setError] = useState<string | null>(null);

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
        <PostForm post={post} accounts={accounts} library={library} />
      )}
    </>
  );
}
