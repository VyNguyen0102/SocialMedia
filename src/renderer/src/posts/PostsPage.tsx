import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { thumbUrl } from '../../../shared/media/types';
import { countStatuses, derivePostStatus } from '../../../shared/posts/rules';
import type { Post } from '../../../shared/posts/types';
import { AiButton } from '../ai/AiButton';
import { AssistedButton } from '../assisted/AssistedButton';
import { useLiveData } from '../useLiveData';
import { formatTime } from '../scheduler/format';
import { DeletePostDialog } from './DeletePostDialog';
import { GeneratePostsDialog } from './GeneratePostsDialog';
import { PostsHeader } from './PostsHeader';
import { useStatusText } from './useStatusText';

const THUMBS_MAX = 4;

function PostRow({
  post,
  onDelete,
  onError,
}: {
  post: Post;
  onDelete: () => void;
  onError: (message: string | null) => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const listStatuses = useStatusText();
  const status = derivePostStatus(post.targets);
  // ISO times sort as text.
  const [next] = post.targets
    .flatMap((target) => (target.status === 'scheduled' ? (target.scheduledAt ?? []) : []))
    .sort();
  const more = post.media.length - THUMBS_MAX;

  return (
    <li className="post">
      <Link className="post-link" to={`/posts/${post.id}`}>
        <span className="post-text">{post.text.trim() || post.link || t('posts.untitled')}</span>
        <span className="muted">
          {t('posts.targetCount', { count: post.targets.length })} ·{' '}
          {next === undefined
            ? new Date(post.updatedAt).toLocaleString(i18n.language)
            : t('schedule.next', { time: formatTime(next, i18n.language) })}
        </span>
      </Link>
      {post.targets.some(({ accountType }) => accountType === 'personal') && (
        <span className="assisted-links">
          {post.targets
            .filter(({ accountType }) => accountType === 'personal')
            .map((target) => (
              <AssistedButton
                key={target.id}
                target={target}
                withName
                className="link"
                onError={onError}
              />
            ))}
        </span>
      )}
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
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  return (
    <>
      <PostsHeader>
        <Link className="button" to="/posts/maker">
          {t('maker.title')}
        </Link>
        <AiButton kind="llm" onClick={() => setGenerating(true)}>
          {t('generate.open')}
        </AiButton>
        <Link className="button" to="/posts/import">
          {t('import.open')}
        </Link>
      </PostsHeader>
      {notice !== null && <p role="status">{notice}</p>}
      {posts?.length === 0 && (
        <div className="empty">
          <h2>{t('posts.emptyTitle')}</h2>
          <p className="muted">{t('posts.emptyText')}</p>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <ul className="post-list">
        {posts?.map((post) => (
          <PostRow
            key={post.id}
            post={post}
            onDelete={() => setDeletingId(post.id)}
            onError={setError}
          />
        ))}
      </ul>
      {generating && (
        <GeneratePostsDialog
          onDone={(created, count) => {
            setGenerating(false);
            setNotice(
              created < count
                ? t('generate.got', { created, count })
                : t('generate.created', { count }),
            );
          }}
          onClose={() => setGenerating(false)}
        />
      )}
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
