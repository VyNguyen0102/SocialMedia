import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { AccountsData } from '../../../shared/accounts/types';
import type { MediaItem } from '../../../shared/media/types';
import { applyVariation, contentLock, validatePost } from '../../../shared/posts/rules';
import {
  countText,
  publishedText,
  strictestPlatform,
  TEXT_MAX,
} from '../../../shared/platforms/limits';
import { selectedAccounts, type TargetSelection } from '../../../shared/posts/selection';
import { checkVideos, type VideoRule } from '../../../shared/media/video-rules';
import type { Post, PostMedia, PostVariation } from '../../../shared/posts/types';
import { parseLocalTime, toLocalInput } from '../../../shared/scheduler/slots';
import { canSchedule } from '../../../shared/scheduler/status';
import type { ChangeResult, SkippedTarget } from '../../../shared/scheduler/types';
import { call, errorText } from '../ipc';
import { SkippedList } from '../scheduler/SkippedList';
import { DeletePostDialog } from './DeletePostDialog';
import { PostMediaField } from './PostMediaField';
import { TargetsField } from './TargetsField';
import { VariationWriter } from './VariationWriter';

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

/** Sets the text or the media of one account and keeps the rest. */
function changeVariation(
  all: PostVariation[],
  accountId: string,
  change: Partial<Pick<PostVariation, 'text' | 'media'>>,
): PostVariation[] {
  const before = all.find((item) => item.accountId === accountId);
  const rest = all.filter((item) => item !== before);
  return [...rest, { ...{ accountId, text: null, media: null }, ...before, ...change }];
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
  const [variations, setVariations] = useState(post.variations);
  const [tabId, setTabId] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const lock = contentLock(post.targets);
  const accountIds = selectedAccounts(selection);
  const targets = accounts.accounts.filter(({ id }) => accountIds.includes(id));
  const kindsOf = (items: PostMedia[]) =>
    items.map(({ id }) => library.find((item) => item.id === id)?.kind ?? 'image');
  const own = variations.filter(({ accountId }) => accountIds.includes(accountId));
  // The others have content of their own, which is checked below.
  const onBase = targets.filter(({ id }) => own.every(({ accountId }) => accountId !== id));
  const { errors, warnings } =
    onBase.length > 0 || targets.length === 0
      ? validatePost({ text, link, mediaKinds: kindsOf(media), accounts: onBase })
      : { errors: [], warnings: [] };
  const ownProblems = own.flatMap((variation) => {
    const account = targets.find(({ id }) => id === variation.accountId);
    if (!account) return [];
    const content = applyVariation({ text, media }, variation);
    const found = validatePost({
      ...{ text: content.text, link, mediaKinds: kindsOf(content.media), accounts: [account] },
    });
    return found.errors.map((problem) => ({ name: account.name, problem }));
  });
  // A tab closes when its account is no longer a target.
  const tab = targets.find(({ id }) => id === tabId) ?? null;
  const tabVariation = own.find(({ accountId }) => accountId === tab?.id);
  const shown = tab ? applyVariation({ text, media }, tabVariation) : { text, media };
  const changeShown = (change: Partial<{ text: string; media: PostMedia[] }>): void => {
    if (tab) return setVariations((all) => changeVariation(all, tab.id, change));
    if (change.text !== undefined) setText(change.text);
    if (change.media !== undefined) setMedia(change.media);
  };
  const strictest = strictestPlatform(tab ? [tab] : targets);
  const hasMedia = shown.media.length > 0;
  const count = strictest
    ? countText(strictest, publishedText(strictest, { text: shown.text, link, hasMedia }))
    : countText('facebook', shown.text);
  const limit = strictest && TEXT_MAX[strictest];
  const number = (value: number): string => value.toLocaleString(i18n.language);

  const [videoRules, setVideoRules] = useState<VideoRule[]>([]);
  useEffect(() => {
    call('media:getVideoRules').then(setVideoRules, (err: unknown) => setError(errorText(t, err)));
  }, [t]);
  // Without the rules, nothing can be said about a video yet.
  const mediaOn = (accountId: string): MediaItem[] => {
    const variation = own.find((item) => item.accountId === accountId);
    const items = applyVariation({ text, media }, variation).media;
    return videoRules.length === 0
      ? []
      : items.flatMap(({ id }) => library.find((item) => item.id === id) ?? []);
  };

  // The main process has already added it to the saved post.
  useEffect(
    () =>
      window.api.on('jobs:attached', ({ postId, accountId, media: added }) => {
        if (postId !== post.id) return;
        const add = (items: PostMedia[]): PostMedia[] =>
          items.some(({ id }) => id === added.id) ? items : [...items, added];
        if (accountId === null) return setMedia(add);
        setVariations((all) => {
          const before = all.find((item) => item.accountId === accountId)?.media ?? media;
          return changeVariation(all, accountId, { media: add(before) });
        });
      }),
    [post.id, media],
  );

  const [time, setTime] = useState(() => toLocalInput(new Date(Date.now() + 60 * 60 * 1000)));
  const [saving, setSaving] = useState(false);

  /** Saves the post, then plans its targets that can still be planned. */
  const save = async (plan?: (ids: string[]) => Promise<ChangeResult>): Promise<void> => {
    if (saving) return;
    setTried(true);
    if (lock === null && errors.length + ownProblems.length > 0) return;
    setSaving(true);
    try {
      const id = await call('posts:save', {
        id: post.id || null,
        text,
        link,
        mediaIds: media.flatMap(({ id }) => id ?? []),
        accountIds: targets.map((account) => account.id),
        variations: own.map(({ accountId, text: ownText, media: ownMedia }) => ({
          ...{ accountId, text: ownText },
          mediaIds: ownMedia?.flatMap(({ id }) => id ?? []) ?? null,
        })),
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
    } finally {
      setSaving(false);
    }
  };

  const schedule = (): void => {
    const at = parseLocalTime(time);
    if (at === null) return setError(t('errors.INVALID_TIME'));
    void save((ids) => call('targets:schedule', { ids, at: at.toISOString() }));
  };
  const takeSlot = async ({ id }: SkippedTarget, at: string): Promise<void> => {
    setError(null);
    try {
      const result = await call('targets:schedule', { ids: [id], at });
      const rest = skipped.filter((target) => target.id !== id);
      await onReload(post.id, [...rest, ...result.skipped]);
    } catch (err) {
      setError(errorText(t, err));
    }
  };
  const unschedule = async (id: string): Promise<void> => {
    setError(null);
    try {
      await call('targets:unschedule', { ids: [id] });
      await onReload(post.id, []);
    } catch (err) {
      setError(errorText(t, err));
    }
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
      {targets.length > 0 && (
        <div className="tabs" role="tablist" aria-label={t('variation.tabs')}>
          {[null, ...targets].map((account) => (
            <button
              key={account?.id ?? ''}
              type="button"
              role="tab"
              className="tag-button"
              aria-selected={account?.id === tab?.id}
              onClick={() => setTabId(account?.id ?? null)}
            >
              {account?.name ?? t('variation.all')}
              {own.some(({ accountId }) => accountId === account?.id) && (
                <span className="dot customized" title={t('variation.customized')} />
              )}
            </button>
          ))}
        </div>
      )}
      {tab && lock === null && (
        <p className="muted">
          {t('variation.hint', { name: tab.name })}{' '}
          {tabVariation && (
            <button
              type="button"
              className="link"
              onClick={() =>
                setVariations(variations.filter(({ accountId }) => accountId !== tab.id))
              }
            >
              {t('variation.reset')}
            </button>
          )}
        </p>
      )}
      <div className="field">
        <label htmlFor="post-text">{t('posts.text')}</label>
        <textarea
          id="post-text"
          rows={8}
          value={shown.text}
          readOnly={lock !== null}
          onChange={(event) => changeShown({ text: event.target.value })}
        />
        <span
          className="counter"
          data-testid="counter"
          data-over={(limit !== null && count > limit) || undefined}
        >
          {limit === null ? number(count) : `${number(count)} / ${number(limit)}`}
        </span>
      </div>
      {lock === null && (
        <VariationWriter
          text={text}
          accounts={targets}
          customized={own.flatMap((item) => (item.text === null ? [] : item.accountId))}
          onText={(accountId, next) =>
            setVariations((all) => changeVariation(all, accountId, { text: next }))
          }
        />
      )}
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
        media={shown.media}
        text={shown.text}
        postId={post.id}
        accountId={tab?.id ?? null}
        library={library}
        readOnly={lock !== null}
        onChange={(next) => changeShown({ media: next })}
      />
      <TargetsField
        accounts={accounts}
        targets={post.targets}
        selection={selection}
        lock={lock}
        onChange={setSelection}
        checkVideo={(account) => checkVideos(mediaOn(account.id), account, videoRules)}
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
      {tried &&
        lock === null &&
        ownProblems.map(({ name, problem }) => (
          <p key={`${name} ${problem}`} role="alert">
            {name}: {t(`posts.problem.${problem}`)}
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
          <button type="button" className="button" disabled={saving} onClick={schedule}>
            {t('schedule.schedule')}
          </button>
          <button
            type="button"
            className="button"
            disabled={saving}
            title={t('schedule.queueHint')}
            onClick={() => void save((ids) => call('targets:addToQueue', { ids }))}
          >
            {t('schedule.addToQueue')}
          </button>
        </div>
      )}

      <div className="actions">
        <button className="button primary" disabled={saving || lock === 'publishing'}>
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
