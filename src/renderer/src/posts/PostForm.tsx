import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { AccountsData } from '../../../shared/accounts/types';
import type { MediaItem } from '../../../shared/media/types';
import {
  contentLock,
  countCharacters,
  FACEBOOK_TEXT_MAX,
  hasFacebookTarget,
  validatePost,
} from '../../../shared/posts/rules';
import { selectedAccounts, type TargetSelection } from '../../../shared/posts/selection';
import { checkVideos, type VideoRule } from '../../../shared/media/video-rules';
import type { Post } from '../../../shared/posts/types';
import { parseLocalTime, toLocalInput } from '../../../shared/scheduler/slots';
import { canSchedule } from '../../../shared/scheduler/status';
import type { ChangeResult, SkippedTarget } from '../../../shared/scheduler/types';
import { call, errorText } from '../ipc';
import { SkippedList } from '../scheduler/SkippedList';
import { DeletePostDialog } from './DeletePostDialog';
import { PostMediaField } from './PostMediaField';
import { TargetsField } from './TargetsField';

interface PostFormProps {
  /** The id is '' for a new post. */
  post: Post;
  accounts: AccountsData;
  library: MediaItem[];
  /** Targets that could not be scheduled just now. */
  skipped: SkippedTarget[];
  /** Shows the saved post again. */
  onReload: (postId: string, skipped: SkippedTarget[]) => Promise<void>;
}

export function PostForm({
  post,
  accounts,
  library,
  skipped,
  onReload,
}: PostFormProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [text, setText] = useState(post.text);
  const [link, setLink] = useState(post.link);
  const [media, setMedia] = useState(post.media);
  const [selection, setSelection] = useState<TargetSelection>({
    manual: post.targets.flatMap(({ accountId }) => accountId ?? []),
    tags: {},
  });
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const lock = contentLock(post.targets);
  const accountIds = selectedAccounts(selection);
  const targets = accounts.accounts.filter(({ id }) => accountIds.includes(id));
  const { errors, warnings } = validatePost({
    text,
    link,
    mediaKinds: media.map(({ id }) => library.find((item) => item.id === id)?.kind ?? 'image'),
    accounts: targets,
  });
  const count = countCharacters(text);
  const limited = hasFacebookTarget(targets);
  const number = (value: number): string => value.toLocaleString(i18n.language);

  const [videoRules, setVideoRules] = useState<VideoRule[]>([]);
  useEffect(() => {
    call('media:getVideoRules').then(setVideoRules, (err: unknown) => setError(errorText(t, err)));
  }, [t]);
  // Without the rules, nothing can be said about a video yet.
  const postMedia =
    videoRules.length === 0
      ? []
      : media.flatMap(({ id }) => library.find((item) => item.id === id) ?? []);

  const [time, setTime] = useState(() => toLocalInput(new Date(Date.now() + 60 * 60 * 1000)));

  /** Saves the post, then plans its targets that can still be planned. */
  const save = async (plan?: (ids: string[]) => Promise<ChangeResult>): Promise<void> => {
    setTried(true);
    if (lock === null && errors.length > 0) return;
    try {
      const id = await call('posts:save', {
        id: post.id || null,
        text,
        link,
        mediaIds: media.flatMap(({ id }) => id ?? []),
        accountIds: targets.map((account) => account.id),
      });
      if (plan) {
        const saved = await call('posts:get', { id });
        const ids = saved.targets
          .filter(({ status, accountId }) => accountId !== null && canSchedule(status))
          .map((target) => target.id);
        const result = await plan(ids);
        if (result.skipped.length > 0) return await onReload(id, result.skipped);
      }
      await navigate('/posts');
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  const schedule = (): void => {
    const at = parseLocalTime(time);
    if (at === null) return setError(t('errors.INVALID_TIME'));
    void save((ids) => call('targets:schedule', { ids, at: at.toISOString() }));
  };
  const takeSlot = async ({ id }: SkippedTarget, at: string): Promise<void> => {
    const result = await call('targets:schedule', { ids: [id], at });
    const rest = skipped.filter((target) => target.id !== id);
    await onReload(post.id, [...rest, ...result.skipped]);
  };
  const unschedule = async (id: string): Promise<void> => {
    await call('targets:unschedule', { ids: [id] });
    await onReload(post.id, []);
  };

  return (
    <form
      className="post-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {lock && <p className="warning-text">{t(`posts.lock.${lock}`)}</p>}
      <div className="field">
        <label htmlFor="post-text">{t('posts.text')}</label>
        <textarea
          id="post-text"
          rows={8}
          value={text}
          readOnly={lock !== null}
          onChange={(event) => setText(event.target.value)}
        />
        <span
          className="counter"
          data-testid="counter"
          data-over={(limited && count > FACEBOOK_TEXT_MAX) || undefined}
        >
          {limited ? `${number(count)} / ${number(FACEBOOK_TEXT_MAX)}` : number(count)}
        </span>
      </div>
      <label className="field">
        <span>{t('posts.link')}</span>
        <input
          value={link}
          placeholder="https://"
          readOnly={lock !== null}
          onChange={(event) => setLink(event.target.value)}
        />
      </label>
      <PostMediaField
        media={media}
        library={library}
        readOnly={lock !== null}
        onChange={setMedia}
      />
      <TargetsField
        accounts={accounts}
        targets={post.targets}
        selection={selection}
        lock={lock}
        onChange={setSelection}
        checkVideo={(account) => checkVideos(postMedia, account, videoRules)}
        onError={setError}
        onUnschedule={(id) => void unschedule(id)}
      />

      {warnings.map((problem) => (
        <p key={problem} className="warning-text">
          {t(`posts.problem.${problem}`)}
        </p>
      ))}
      {tried &&
        lock === null &&
        errors.map((problem) => (
          <p key={problem} role="alert">
            {t(`posts.problem.${problem}`)}
          </p>
        ))}
      {skipped.length > 0 && (
        <SkippedList skipped={skipped} onUseSlot={(target, at) => void takeSlot(target, at)} />
      )}
      {error && <p role="alert">{error}</p>}

      {lock === null && targets.length > 0 && (
        <div className="actions">
          <input
            type="datetime-local"
            aria-label={t('schedule.time')}
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
          <button type="button" className="button" onClick={schedule}>
            {t('schedule.schedule')}
          </button>
          <button
            type="button"
            className="button"
            title={t('schedule.queueHint')}
            onClick={() => void save((ids) => call('targets:addToQueue', { ids }))}
          >
            {t('schedule.addToQueue')}
          </button>
        </div>
      )}

      <div className="actions">
        <button className="button primary" disabled={lock === 'publishing'}>
          {post.id === '' ? t('posts.saveDraft') : t('common.save')}
        </button>
        {post.id !== '' && (
          <button type="button" className="button danger" onClick={() => setDeleting(true)}>
            {t('common.delete')}
          </button>
        )}
      </div>
      {deleting && (
        <DeletePostDialog
          postId={post.id}
          onDeleted={() => void navigate('/posts')}
          onClose={() => setDeleting(false)}
        />
      )}
    </form>
  );
}
