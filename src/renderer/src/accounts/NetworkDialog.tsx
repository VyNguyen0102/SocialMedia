import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  normalizeNetwork,
  PROXY_TYPES,
  validateNetwork,
  type NetworkErrors,
  type NetworkField,
  type NetworkInfo,
  type NetworkInput,
  type ProxyTestResult,
  type ProxyType,
} from '../../../shared/accounts/network';
import type { AccountRow } from '../../../shared/accounts/types';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';
import { useLiveData } from '../useLiveData';

const TYPE_NAMES = { http: 'HTTP', https: 'HTTPS', socks5: 'SOCKS5' };

interface Form extends Omit<NetworkInput, 'proxyPort'> {
  proxyPort: string;
}

function NetworkForm({
  account,
  saved,
  onClose,
}: {
  account: AccountRow;
  saved: NetworkInfo;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { hasPassword, ...settings } = saved;
  const [form, setForm] = useState<Form>({
    ...settings,
    proxyPort: String(saved.proxyPort ?? ''),
    password: null,
  });
  const [errors, setErrors] = useState<NetworkErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [result, setResult] = useState<ProxyTestResult | null>(null);
  const browser = useLiveData('browser:get', 'browser:changed');
  const hasTab = browser?.tabs.some(({ accountId }) => accountId === account.id) === true;
  const change = (values: Partial<Form>): void => {
    setForm({ ...form, ...values });
    setResult(null);
  };

  const run = async (action: 'test' | 'save'): Promise<void> => {
    const input = normalizeNetwork({
      ...form,
      proxyPort: form.proxyPort === '' ? null : Number(form.proxyPort),
    });
    const found = validateNetwork(input, hasPassword);
    setErrors(found);
    setError(null);
    setResult(null);
    if (Object.keys(found).length > 0) return;
    setBusy(action);
    try {
      const request = { id: account.id, settings: input };
      if (action === 'test') setResult(await call('accounts:testProxy', request));
      else {
        await call('accounts:setNetwork', request);
        onClose();
      }
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(null);
    }
  };

  const field = (
    name: NetworkField,
    label: string,
    input: React.InputHTMLAttributes<HTMLInputElement>,
  ): React.JSX.Element => (
    <label className="field">
      <span>{label}</span>
      <input spellCheck={false} aria-invalid={errors[name] !== undefined} {...input} />
      {errors[name] && <span role="alert">{t(`network.error.${errors[name]}`)}</span>}
    </label>
  );

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void run('save');
      }}
    >
      <label className="field">
        <span>{t('network.type')}</span>
        <select
          value={form.proxyType}
          onChange={(event) => change({ proxyType: event.target.value as ProxyType })}
        >
          {PROXY_TYPES.map((type) => (
            <option key={type} value={type}>
              {type === 'none' ? t('network.none') : TYPE_NAMES[type]}
            </option>
          ))}
        </select>
      </label>
      {form.proxyType !== 'none' && (
        <>
          {field('host', t('network.host'), {
            value: form.proxyHost,
            onChange: (event) => change({ proxyHost: event.target.value }),
          })}
          {field('port', t('network.port'), {
            inputMode: 'numeric',
            value: form.proxyPort,
            onChange: (event) => change({ proxyPort: event.target.value.trim() }),
          })}
          {field('username', t('network.username'), {
            autoComplete: 'off',
            value: form.proxyUsername,
            onChange: (event) =>
              change({
                proxyUsername: event.target.value,
                // Without a username the saved password has no use.
                ...(event.target.value === '' && { password: '' }),
              }),
          })}
          {field('password', t('network.password'), {
            type: 'password',
            autoComplete: 'off',
            value: form.password ?? '',
            placeholder: hasPassword && form.password === null ? t('network.saved') : '',
            onChange: (event) => change({ password: event.target.value }),
          })}
          <div className="actions">
            <button
              type="button"
              className="button"
              disabled={busy !== null}
              onClick={() => void run('test')}
            >
              {busy === 'test' ? t('network.testing') : t('network.test.button')}
            </button>
            {result && (
              <span role="status">
                {result.ok
                  ? t('network.test.ip', { ip: result.ip })
                  : t(`network.test.${result.error}`, { ...result })}
              </span>
            )}
          </div>
        </>
      )}
      {field('userAgent', t('network.userAgent'), {
        value: form.userAgent,
        placeholder: t('network.defaultAgent'),
        onChange: (event) => change({ userAgent: event.target.value }),
      })}
      {hasTab && <p className="muted">{t('network.willReload')}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="button primary" disabled={busy !== null}>
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}

export function NetworkDialog({
  account,
  onClose,
}: {
  account: AccountRow;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState<{ id: string; info: NetworkInfo } | null>(null);
  const [loadError, setLoadError] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    call('accounts:getNetwork', { id: account.id }).then(
      (info) => {
        if (active) {
          setLoaded({ id: account.id, info });
          setLoadError(null);
        }
      },
      (err: unknown) => {
        if (active) setLoadError({ id: account.id, text: errorText(t, err) });
      },
    );
    return () => {
      active = false;
    };
  }, [account.id, t]);

  const saved = loaded?.id === account.id ? loaded.info : null;
  const error = loadError?.id === account.id ? loadError.text : null;

  return (
    <Dialog title={t('network.title', { name: account.name })} onClose={onClose}>
      {error && <p role="alert">{error}</p>}
      {saved && <NetworkForm key={account.id} account={account} saved={saved} onClose={onClose} />}
    </Dialog>
  );
}
