import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AccountRow } from '../../../shared/accounts/types';
import { cleanAddress } from '../../../shared/browser/bookmarks';
import { LAYOUTS, type BrowserInfo } from '../../../shared/browser/tabs';
import { AccountsTabs } from '../accounts/AccountsTabs';
import { Avatar } from '../accounts/Avatar';
import { AssistedBanner } from '../assisted/AssistedBanner';
import { useAccounts } from '../accounts/useAccounts';
import { call, errorText } from '../ipc';
import { useLiveData } from '../useLiveData';
import { BookmarkBar } from './BookmarkBar';
import { FetchOptions } from './FetchOptions';
import { FetchPanel } from './FetchPanel';
import { PostsPanel } from './PostsPanel';
import { ScanPanel } from './ScanPanel';

type Panel = 'posts' | 'scan' | 'fetch' | 'options' | 'none';

function TabStrip({
  info,
  accounts,
}: {
  info: BrowserInfo;
  accounts: AccountRow[];
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="browser-tabs">
      {info.tabs.map(({ accountId }) => {
        const account = accounts.find((item) => item.id === accountId);
        if (!account) return null;
        return (
          <div
            key={accountId}
            className="browser-tab"
            data-active={accountId === info.active || undefined}
            data-visible={info.panes.includes(accountId) || undefined}
          >
            <button
              aria-pressed={accountId === info.active}
              onClick={() => void call('browser:activate', { id: accountId })}
            >
              <Avatar account={account} />
              <span>{account.name}</span>
            </button>
            <button
              aria-label={t('browser.close', { name: account.name })}
              onClick={() => void call('browser:close', { id: accountId })}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Toolbar({
  info,
  panel,
  onShow,
}: {
  info: BrowserInfo;
  panel: Panel;
  onShow: (panel: Panel) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const tab = info.tabs.find(({ accountId }) => accountId === info.active);
  if (!tab) return null;
  const id = tab.accountId;

  const navigate = async (address: string): Promise<void> => {
    try {
      await call('browser:navigate', { id, address });
      setError(null);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <>
      <div className="browser-toolbar">
        <button
          className="button"
          aria-label={t('browser.back')}
          disabled={!tab.canGoBack}
          onClick={() => void call('browser:run', { id, action: 'back' })}
        >
          ←
        </button>
        <button
          className="button"
          aria-label={t('browser.forward')}
          disabled={!tab.canGoForward}
          onClick={() => void call('browser:run', { id, action: 'forward' })}
        >
          →
        </button>
        <button
          className="button"
          aria-label={t('browser.reload')}
          onClick={() => void call('browser:run', { id, action: 'reload' })}
        >
          ↻
        </button>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void navigate(String(new FormData(event.currentTarget).get('address')));
          }}
        >
          {/* A new key shows the new address when the page changes. */}
          <input
            key={`${id} ${tab.url}`}
            name="address"
            aria-label={t('browser.address')}
            defaultValue={tab.url}
            spellCheck={false}
          />
        </form>
        {(['posts', 'scan'] as const).map((name) => (
          <button
            key={name}
            className="button"
            aria-pressed={panel === name}
            onClick={() => onShow(panel === name ? 'none' : name)}
          >
            {t(`browser.${name}.show`)}
          </button>
        ))}
        <div className="segmented" role="radiogroup" aria-label={t('browser.layout')}>
          {LAYOUTS.map((layout) => (
            <label key={layout}>
              <input
                type="radio"
                name="layout"
                checked={info.layout === layout}
                onChange={() => void call('browser:setLayout', { layout })}
              />
              {t('browser.panes', { count: layout })}
            </label>
          ))}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

/** Reserves the space where the main process draws the web pages. */
function Panes({
  info,
  accounts,
}: {
  info: BrowserInfo;
  accounts: AccountRow[];
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const { panes, layout, active } = info;
  const key = panes.join(' ');

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    const report = (): void => {
      const bounds = [...container.querySelectorAll<HTMLElement>('[data-pane]')].map((pane) => {
        const { x, y, width, height } = pane.getBoundingClientRect();
        return { accountId: pane.dataset['pane'] ?? '', x, y, width, height };
      });
      void call('browser:setBounds', bounds);
    };
    // Also runs once at the start.
    const observer = new ResizeObserver(report);
    observer.observe(container);
    return () => observer.disconnect();
  }, [key, layout]);

  // The pages lie above the app's own page, so hide them when it changes.
  useEffect(() => () => void call('browser:setBounds', []), []);

  return (
    <div
      ref={ref}
      className="browser-panes"
      style={{ gridTemplateColumns: `repeat(${String(layout)}, minmax(0, 1fr))` }}
    >
      {panes.map((id) => (
        <section key={id} className="browser-pane" data-active={id === active || undefined}>
          {layout > 1 && <header>{accounts.find((account) => account.id === id)?.name}</header>}
          <div data-pane={id} />
        </section>
      ))}
    </div>
  );
}

export function BrowserPage(): React.JSX.Element {
  const { t } = useTranslation();
  const info = useLiveData('browser:get', 'browser:changed');
  const accounts = useAccounts()?.accounts;
  const flows = useLiveData('assisted:list', 'assisted:changed');
  const bookmarks = useLiveData('bookmarks:list', 'browser:changed');
  const scan = useLiveData('collect:get', 'collect:changed');
  const [chosen, setPanel] = useState<Panel | null>(null);
  const fetch = useLiveData('collect:getFetch', 'collect:changed');
  // What is going on is shown until the user chooses something else.
  const panel = chosen ?? (fetch ? 'fetch' : scan ? 'scan' : 'none');
  const [asksRisk, setAsksRisk] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const isFetching = fetch !== null && fetch.status !== 'done';

  const startFetch = async (): Promise<void> => {
    setAsksRisk(false);
    setFetchError(null);
    try {
      await call('collect:fetch');
    } catch (err) {
      setFetchError(errorText(t, err));
    }
  };
  const onFetch = async (): Promise<void> => {
    setPanel('fetch');
    if (isFetching) return;
    if (await window.api.settings.get('collect.riskAccepted')) await startFetch();
    else setAsksRisk(true);
  };
  const active = info?.tabs.find(({ accountId }) => accountId === info.active);

  return (
    <div className="browser">
      <div className="browser-head">
        <AccountsTabs />
        <button className="button primary" onClick={() => void onFetch()}>
          {t(isFetching ? 'browser.fetch.showProgress' : 'browser.fetch.start')}
        </button>
        <button
          className="button"
          aria-pressed={panel === 'options'}
          disabled={isFetching}
          onClick={() => setPanel(panel === 'options' ? 'none' : 'options')}
        >
          {t('browser.fetch.options.show')}
        </button>
      </div>
      {info && accounts && info.tabs.length > 0 && (
        <>
          <TabStrip info={info} accounts={accounts} />
          <Toolbar info={info} panel={panel} onShow={setPanel} />
          {active && bookmarks && (
            <BookmarkBar key={active.accountId} tab={active} bookmarks={bookmarks} />
          )}
          {info.tabs
            .filter((tab) => tab.proxyProblem && info.panes.includes(tab.accountId))
            .map(({ accountId }) => (
              <p key={accountId} role="alert">
                {accounts.find(({ id }) => id === accountId)?.name}: {t('network.test.auth')}.{' '}
                <Link to={`/accounts?network=${accountId}`}>{t('network.open')}</Link>
              </p>
            ))}
          {flows
            ?.filter(({ accountId }) => info.panes.includes(accountId))
            .map((flow) => (
              <AssistedBanner
                key={flow.accountId}
                flow={flow}
                accountName={accounts.find(({ id }) => id === flow.accountId)?.name ?? ''}
              />
            ))}
        </>
      )}
      {info && accounts && (
        <div className="browser-main">
          {info.tabs.length > 0 ? (
            <Panes info={info} accounts={accounts} />
          ) : (
            <div className="empty">
              <h2>{t('browser.emptyTitle')}</h2>
              <p className="muted">{t('browser.emptyText')}</p>
            </div>
          )}
          {panel === 'fetch' && (
            <FetchPanel
              fetch={fetch}
              accounts={accounts}
              error={fetchError}
              asksRisk={asksRisk}
              onAccept={() => {
                void window.api.settings.set('collect.riskAccepted', true);
                void startFetch();
              }}
              onClose={() => {
                setAsksRisk(false);
                setFetchError(null);
                setPanel('none');
              }}
            />
          )}
          {panel === 'options' && bookmarks && (
            <FetchOptions
              accounts={accounts}
              bookmarks={bookmarks}
              onClose={() => setPanel('none')}
            />
          )}
          {active && panel === 'scan' && (
            <ScanPanel
              tab={active}
              accounts={accounts}
              scan={scan}
              onClose={() => setPanel('none')}
            />
          )}
          {active && panel === 'posts' && (
            <PostsPanel
              // Another page starts a new list.
              key={`${active.accountId} ${cleanAddress(active.url)}`}
              accountId={active.accountId}
              onClose={() => setPanel('none')}
            />
          )}
        </div>
      )}
    </div>
  );
}
