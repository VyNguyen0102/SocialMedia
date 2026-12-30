import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AccountRow, Platform } from '../../../shared/accounts/types';
import type { ConnectResult, FacebookPage, ReconnectResult } from '../../../shared/facebook/types';
import type { ThreadsConnectResult } from '../../../shared/threads/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

type Result = ConnectResult | ReconnectResult | ThreadsConnectResult;

const TEXTS = {
  facebook: {
    title: 'accounts.addFanpage',
    intro: 'facebook.intro',
    button: 'facebook.connect',
    none: 'facebook.noPages',
    noneHint: 'facebook.noPagesHint',
    choose: 'facebook.choosePages',
  },
  instagram: {
    title: 'instagram.add',
    intro: 'instagram.intro',
    button: 'facebook.connect',
    none: 'instagram.none',
    noneHint: 'instagram.noneHint',
    choose: 'instagram.choose',
  },
  // A login has exactly one account, so there is nothing to choose.
  threads: {
    title: 'threads.add',
    intro: 'threads.intro',
    button: 'threads.connect',
    none: 'threads.intro',
    noneHint: 'threads.intro',
    choose: 'threads.intro',
  },
} as const;

function PagePicker({
  platform,
  pages,
  onSaved,
  onCancel,
}: {
  platform: Platform;
  pages: FacebookPage[];
  onSaved: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(() => new Set(pages.map((page) => page.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: string): void => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };
  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      await call('facebook:savePages', { ids: [...selected] });
      onSaved();
    } catch (err) {
      setError(errorText(t, err));
      setBusy(false);
    }
  };

  return (
    <>
      <fieldset className="page-picker">
        <legend>{t(TEXTS[platform].choose)}</legend>
        {pages.map((page) => (
          <label key={page.id} className="check">
            <input
              type="checkbox"
              checked={selected.has(page.id)}
              onChange={() => toggle(page.id)}
            />
            {page.name}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button
          className="button primary"
          disabled={busy || selected.size === 0}
          onClick={() => void save()}
        >
          {t(platform === 'facebook' ? 'facebook.addPages' : 'instagram.addAccounts', {
            count: selected.size,
          })}
        </button>
      </div>
    </>
  );
}

/** Explains a result that did not lead to a list of pages. */
function Outcome({
  platform,
  result,
}: {
  platform: Platform;
  result: Result;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const settingsLink =
    platform === 'threads' ? (
      <Link to="/settings/threads">{t('threads.openSettings')}</Link>
    ) : (
      <Link to="/settings/facebook">{t('facebook.openSettings')}</Link>
    );
  switch (result.status) {
    case 'not_configured':
      return (
        <p role="alert">
          {!('missing' in result)
            ? t('threads.missing')
            : result.missing.length > 1
              ? t('facebook.missingBoth')
              : result.missing[0] === 'appId'
                ? t('facebook.missingAppId')
                : t('facebook.missingAppSecret')}{' '}
          {settingsLink}
        </p>
      );
    case 'config_error':
      return (
        <p role="alert">
          {t('facebook.configError')}. {settingsLink}
        </p>
      );
    case 'cancelled':
      return (
        <p role="alert">{t(platform === 'threads' ? 'threads.cancelled' : 'facebook.cancelled')}</p>
      );
    case 'state_mismatch':
      return <p role="alert">{t('facebook.stateMismatch')}</p>;
    case 'no_pages':
      return (
        <div role="alert">
          <strong>{t(TEXTS[platform].none)}</strong>
          <p>{t(TEXTS[platform].noneHint)}</p>
        </div>
      );
    case 'failed':
      return <p role="alert">{result.message}</p>;
    case 'page_not_found':
      return <p role="alert">{t('facebook.pageNotFound')}</p>;
    case 'other_account':
      return <p role="alert">{t('threads.otherAccount')}</p>;
    case 'reconnected':
    case 'connected':
    case 'pages':
      return null;
  }
}

interface ConnectDialogProps {
  platform: Platform;
  /** If set, the dialog renews the login of this account instead of adding accounts. */
  account?: AccountRow;
  onClose: () => void;
}

/** Connects accounts that post through an official API. */
export function ConnectDialog({
  platform,
  account,
  onClose,
}: ConnectDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = (differentAccount: boolean): Promise<Result> => {
    const accountId = account?.id ?? null;
    if (platform === 'threads') return call('threads:connect', { accountId, differentAccount });
    return accountId === null
      ? call('facebook:connect', { differentAccount, platform })
      : call('facebook:reconnect', { accountId, differentAccount });
  };
  const connect = async (differentAccount: boolean): Promise<void> => {
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const next = await start(differentAccount);
      if (next.status === 'reconnected' || next.status === 'connected') return onClose();
      setResult(next);
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };

  const missingScopes = result && 'missingScopes' in result ? result.missingScopes : [];

  return (
    <Dialog
      title={
        account ? t('facebook.reconnectTitle', { name: account.name }) : t(TEXTS[platform].title)
      }
      onClose={onClose}
    >
      {missingScopes.length > 0 && (
        <p className="warning-text">
          {t('facebook.missingScopes', { scopes: missingScopes.join(', ') })}
        </p>
      )}
      {result?.status === 'pages' ? (
        <PagePicker platform={platform} pages={result.pages} onSaved={onClose} onCancel={onClose} />
      ) : (
        <>
          <p>
            {busy
              ? t(platform === 'threads' ? 'threads.waiting' : 'facebook.waiting')
              : account
                ? t('connect.reconnectIntro')
                : t(TEXTS[platform].intro)}
          </p>
          {result && <Outcome platform={platform} result={result} />}
          {error && <p role="alert">{error}</p>}
          <div className="dialog-actions">
            <button className="button" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button className="button" disabled={busy} onClick={() => void connect(true)}>
              {t(platform === 'threads' ? 'threads.different' : 'facebook.different')}
            </button>
            <button className="button primary" disabled={busy} onClick={() => void connect(false)}>
              {t(TEXTS[platform].button)}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
