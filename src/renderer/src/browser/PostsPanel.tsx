import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { mergePosts, type PagePost } from '../../../shared/browser/page-posts';
import { NO_ANALYSIS } from '../../../shared/samples/analysis';
import { METRICS, type SampleInput } from '../../../shared/samples/types';
import { call, errorText } from '../ipc';

const READ_EVERY_MS = 1500;
/** A page that is left while it is read may never answer. */
const GIVE_UP_MS = 6000;

const toInput = (post: PagePost): SampleInput => ({
  ...{ id: null, platform: post.platform, text: post.text, channel: post.channel },
  ...{ link: post.link, publishedOn: post.publishedOn, note: '', tags: [], imageIds: [] },
  ...{ manualResult: null, analysis: NO_ANALYSIS, metrics: post.metrics, recordedOn: null },
});

function PostCard({
  accountId,
  post,
  onSaved,
}: {
  accountId: string;
  post: PagePost;
  onSaved: (post: PagePost) => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** The post with its whole text; null if the page no longer has it. */
  const whole = async (): Promise<PagePost | null> => {
    if (!post.truncated) return post;
    const { element, text } = post;
    if (!(await call('browser:showWholePost', { id: accountId, element, start: text }))) {
      return null;
    }
    const { posts } = await call('browser:readPosts', { id: accountId });
    const found = posts.find((other) => other.element === element);
    return found && !found.truncated && found.text.startsWith(text) ? found : null;
  };
  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const complete = await whole();
      if (!complete) setError(t('browser.posts.gone'));
      else {
        // A post that is in the library already gets the new numbers.
        const { id } = await call('samples:save', { input: toInput(complete), merge: true });
        onSaved({ ...complete, sampleId: id });
      }
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };

  const numbers = METRICS.flatMap((metric) => {
    const value = post.metrics[metric];
    return value === null
      ? []
      : [`${t(`samples.metric.${metric}`)}: ${value.toLocaleString(i18n.language)}`];
  });
  return (
    <li>
      <strong>{post.channel || t('browser.posts.noName')}</strong>
      <p className="page-post-text">
        {post.text}
        {post.truncated && '…'}
      </p>
      {numbers.length > 0 && <p className="muted">{numbers.join(' · ')}</p>}
      <div className="actions">
        <button className="button" disabled={busy} onClick={() => void save()}>
          {post.sampleId === null ? t('browser.posts.save') : t('browser.posts.update')}
        </button>
        {post.sampleId !== null && (
          <Link to={`/posts/samples/${post.sampleId}`}>{t('browser.posts.saved')}</Link>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </li>
  );
}

/**
 * Lists the posts of the open page while the user scrolls through it. The app does not
 * scroll or load anything itself.
 */
export function PostsPanel({
  accountId,
  onClose,
}: {
  accountId: string;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [posts, setPosts] = useState<PagePost[]>([]);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    let ended = false;
    let startedAt = 0;
    const read = async (): Promise<void> => {
      if (Date.now() - startedAt < GIVE_UP_MS) return;
      const started = (startedAt = Date.now());
      // The page may be changing right now; the next reading comes soon.
      const result = await call('browser:readPosts', { id: accountId }).catch(() => null);
      if (ended || started !== startedAt) return;
      startedAt = 0;
      if (!result) return;
      setSupported(result.supported);
      setPosts((known) => mergePosts(known, result.posts));
    };
    void read();
    const timer = setInterval(() => void read(), READ_EVERY_MS);
    return () => {
      ended = true;
      clearInterval(timer);
    };
  }, [accountId]);

  return (
    <aside className="page-posts" aria-label={t('browser.posts.title')}>
      <header>
        <strong>
          {t('browser.posts.title')} ({posts.length})
        </strong>
        <button className="button" onClick={onClose}>
          {t('common.close')}
        </button>
      </header>
      <p className="muted">
        {t(
          !supported
            ? 'browser.posts.unsupported'
            : posts.length === 0
              ? 'browser.posts.empty'
              : 'browser.posts.hint',
        )}
      </p>
      <ul>
        {posts.map((post, index) => (
          <PostCard
            // Posts are only added at the end or replaced in place.
            key={index}
            accountId={accountId}
            post={post}
            onSaved={(saved) => setPosts((known) => mergePosts(known, [saved]))}
          />
        ))}
      </ul>
    </aside>
  );
}
