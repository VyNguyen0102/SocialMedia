import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { thumbUrl } from '../../../shared/media/types';
import { countStatuses, derivePostStatus } from '../../../shared/posts/rules';
import type { Post } from '../../../shared/posts/types';
import { useLiveData } from '../useLiveData';
import { DeletePostDialog } from './DeletePostDialog';
import { useStatusText } from './useStatusText';

const THUMBS_MAX = 4;

function PostRow({ post, onDelete }: { post: Post; onDelete: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const listStatuses = useStatusText();
  const status = derivePostStatus(post.targets);
  const more = post.media.length - THUMBS_MAX;

  return (
    <li className="post">
      <Link className="post-link" to={`/posts/${post.id}`}>
        <span className="post-text">{post.text.trim() || post.link || t('posts.untitled')}</span>
        <span className="muted">
          {t('posts.targetCount', { count: post.targets.length })} ·{' '}
          {new Date(post.updatedAt).toLocaleString(i18n.language)}
        </span>
      </Link>
      {post.media.length > 0 && (
        <span className="post-thumbs">
          {post.media.slice(0, THUMBS_MAX).map((item, index) =>
            item.sha256 === null ? (
              <span key={index} className="deleted-media" title={item.name}>
                {t('posts.deletedMedia')}
              </span>
            ) : (
              <img key={index} src={thumbUrl(item.sha256)} alt={item.name} />
            ),
          )}
          {more > 0 && <span className="muted">+{more}</span>}
        </span>
      )}
      <span className="badge" data-status={status}>
        {status === 'mixed'
          ? t('posts.mixed', { statuses: listStatuses(countStatuses(post.targets)) })
          : t(`posts.status.${status}`)}
      </span>
      <button className="button" onClick={onDelete}>
        {t('common.delete')}
      </button>
    </li>
  );
}

export function PostsPage(): React.JSX.Element {
  const { t } = useTranslation();
  const posts = useLiveData('posts:list', 'posts:changed');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const newPost = (
    <Link className="button primary" to="/posts/new">
      {t('posts.new')}
    </Link>
  );
  return (
    <>
      <header className="page-header">
        <h1>{t('nav.posts')}</h1>
        {posts && posts.length > 0 && newPost}
      </header>
      {posts?.length === 0 && (
        <div className="empty">
          <h2>{t('posts.emptyTitle')}</h2>
          <p className="muted">{t('posts.emptyText')}</p>
          {newPost}
        </div>
      )}
      <ul className="post-list">
        {posts?.map((post) => (
          <PostRow key={post.id} post={post} onDelete={() => setDeletingId(post.id)} />
        ))}
      </ul>
      {deletingId !== null && (
        <DeletePostDialog
          postId={deletingId}
          onDeleted={() => setDeletingId(null)}
          onClose={() => setDeletingId(null)}
        />
      )}
    </>
  );
}
