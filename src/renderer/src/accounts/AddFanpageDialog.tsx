import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AccountRow } from '../../../shared/accounts/types';
import type { ConnectResult, FacebookPage, ReconnectResult } from '../../../shared/facebook/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';

function PagePicker({
  pages,
  onSaved,
  onCancel,
}: {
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
        <legend>{t('facebook.choosePages')}</legend>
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
          {t('facebook.addPages', { count: selected.size })}
        </button>
      </div>
    </>
  );
}

/** Explains a result that did not lead to a list of pages. */
function Outcome({
  result,
}: {
  result: ConnectResult | ReconnectResult;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const settingsLink = <Link to="/settings/facebook">{t('facebook.openSettings')}</Link>;
  switch (result.status) {
    case 'not_configured':
      return (
        <p role="alert">
          {result.missing.length > 1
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
      return <p role="alert">{t('facebook.cancelled')}</p>;
    case 'state_mismatch':
      return <p role="alert">{t('facebook.stateMismatch')}</p>;
    case 'no_pages':
      return (
        <div role="alert">
          <strong>{t('facebook.noPages')}</strong>
          <p>{t('facebook.noPagesHint')}</p>
        </div>
      );
    case 'failed':
      return <p role="alert">{result.message}</p>;
    case 'page_not_found':
      return <p role="alert">{t('facebook.pageNotFound')}</p>;
    case 'reconnected':
    case 'pages':
      return null;
  }
}

interface AddFanpageDialogProps {
  /** If set, the dialog renews the login of this page instead of adding pages. */
  account?: AccountRow;
  onClose: () => void;
}

export function AddFanpageDialog({ account, onClose }: AddFanpageDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ConnectResult | ReconnectResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const connect = async (differentAccount: boolean): Promise<void> => {
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const next = account
        ? await call('facebook:reconnect', { accountId: account.id, differentAccount })
        : await call('facebook:connect', { differentAccount });
      if (next.status === 'reconnected') return onClose();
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
        account ? t('facebook.reconnectTitle', { name: account.name }) : t('accounts.addFanpage')
      }
      onClose={onClose}
    >
      {missingScopes.length > 0 && (
        <p className="warning-text">
          {t('facebook.missingScopes', { scopes: missingScopes.join(', ') })}
        </p>
      )}
      {result?.status === 'pages' ? (
        <PagePicker pages={result.pages} onSaved={onClose} onCancel={onClose} />
      ) : (
        <>
          <p>
            {busy
              ? t('facebook.waiting')
              : account
                ? t('facebook.reconnectIntro')
                : t('facebook.intro')}
          </p>
          {result && <Outcome result={result} />}
          {error && <p role="alert">{error}</p>}
          <div className="dialog-actions">
            <button className="button" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button className="button" disabled={busy} onClick={() => void connect(true)}>
              {t('facebook.different')}
            </button>
            <button className="button primary" disabled={busy} onClick={() => void connect(false)}>
              {t('facebook.connect')}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
