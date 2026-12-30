import { useState } from 'react';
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
import type { Post } from '../../../shared/posts/types';
import { call, errorText } from '../ipc';
import { DeletePostDialog } from './DeletePostDialog';
import { PostMediaField } from './PostMediaField';
import { TargetsField } from './TargetsField';

interface PostFormProps {
  /** The id is '' for a new post. */
  post: Post;
  accounts: AccountsData;
  library: MediaItem[];
}

export function PostForm({ post, accounts, library }: PostFormProps): React.JSX.Element {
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

  const save = async (): Promise<void> => {
    setTried(true);
    if (lock === null && errors.length > 0) return;
    try {
      await call('posts:save', {
        id: post.id || null,
        text,
        link,
        mediaIds: media.flatMap(({ id }) => id ?? []),
        accountIds: targets.map(({ id }) => id),
      });
      await navigate('/posts');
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
      {error && <p role="alert">{error}</p>}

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
