import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AccountRow } from '../../../shared/accounts/types';
import { cleanAddress } from '../../../shared/browser/bookmarks';
import type { BrowserTab } from '../../../shared/browser/tabs';
import {
  DEFAULT_PERCENT,
  isScannable,
  SCAN_MAX_LIMIT,
  scanUrl,
  type Scan,
  type ScanAction,
  type ScanOptions,
  type ScanResult,
} from '../../../shared/collect/scan';
import { call, errorText } from '../ipc';
import { useSetting } from '../useSetting';
import { RiskNotice } from './RiskNotice';

/** From this share of posts without likes and comments, the ranking is in doubt. */
const DOUBT = 0.3;

function Numbers({ rows }: { rows: [string, number][] }): React.JSX.Element {
  const { i18n } = useTranslation();
  return (
    <dl>
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: 'contents' }}>
          <dt>{label}</dt>
          <dd>{value.toLocaleString(i18n.language)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Count({ value, label }: { value: number; label: string }): React.JSX.Element {
  const { i18n } = useTranslation();
  return (
    <div>
      <p className="scan-count">{value.toLocaleString(i18n.language)}</p>
      <p className="muted">{label}</p>
    </div>
  );
}

function StartForm({
  reordersGroup,
  onStart,
}: {
  reordersGroup: boolean;
  onStart: (options: ScanOptions) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [limited, setLimited] = useState(false);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onStart({
          percent: Number(data.get('percent')),
          max: limited ? Number(data.get('max')) : null,
        });
      }}
    >
      <label className="field">
        <span>{t('browser.scan.percent')}</span>
        <input
          name="percent"
          type="number"
          required
          min={1}
          max={100}
          defaultValue={DEFAULT_PERCENT}
        />
        <small className="muted">{t('browser.scan.percentHint')}</small>
      </label>
      <fieldset className="field">
        <legend>{t('browser.scan.range')}</legend>
        {[false, true].map((value) => (
          <label key={String(value)} className="check">
            <input
              type="radio"
              name="range"
              checked={limited === value}
              onChange={() => setLimited(value)}
            />
            {t(value ? 'browser.scan.limited' : 'browser.scan.toEnd')}
          </label>
        ))}
        {limited && (
          <input
            name="max"
            type="number"
            aria-label={t('browser.scan.max')}
            required
            min={1}
            max={SCAN_MAX_LIMIT}
            defaultValue={500}
          />
        )}
      </fieldset>
      <button className="button primary">{t('browser.scan.start')}</button>
      <p className="muted">
        {reordersGroup && `${t('browser.scan.groupOrder')} `}
        {t('browser.scan.keepOpen')}
      </p>
    </form>
  );
}

function Result({ result }: { result: ScanResult }): React.JSX.Element {
  const { t } = useTranslation();
  const { read, chosen, added, updated, skipped, unsaved, withoutNumbers } = result;
  return (
    <>
      <Count value={added} label={t('browser.scan.added')} />
      <Numbers
        rows={[
          [t('browser.scan.readTotal'), read],
          [t('browser.scan.chosen'), chosen],
          [t('browser.scan.updated'), updated],
          [t('browser.scan.skipped'), skipped],
          [t('browser.scan.unsaved'), unsaved.length],
          [t('browser.scan.withoutNumbers'), withoutNumbers],
        ]}
      />
      {chosen === 0 ? (
        <p className="warning-text">{t('browser.scan.noneChosen')}</p>
      ) : (
        withoutNumbers > read * DOUBT && (
          <p className="warning-text">{t('browser.scan.manyWithout')}</p>
        )
      )}
      {unsaved.length > 0 && (
        <details>
          <summary>{t('browser.scan.unsavedTitle')}</summary>
          <ul>
            {unsaved.map(({ channel, text }) => (
              <li key={`${channel} ${text}`}>
                <strong>{channel || t('browser.posts.noName')}</strong>
                <p className="page-post-text">{text}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

const ACTIONS: Record<Scan['status'], Exclude<ScanAction, 'close'>[]> = {
  running: ['pause', 'stop'],
  paused: ['resume', 'stop'],
  stopped: ['save', 'resume', 'discard'],
  done: [],
};

/** Scans the open page, or shows the scan that is open, also one of another account. */
export function ScanPanel({
  tab,
  accounts,
  scan,
  onClose,
}: {
  tab: BrowserTab;
  accounts: AccountRow[];
  scan: Scan | null;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [accepted, setAccepted] = useSetting('collect.riskAccepted', false);
  /** Waits for the user to accept the risk. */
  const [asked, setAsked] = useState<ScanOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const attempt = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(false);
  };
  const start = (options: ScanOptions): Promise<void> =>
    attempt(() => call('collect:start', { accountId: tab.accountId, ...options }));
  const run = (action: ScanAction): Promise<void> => attempt(() => call('collect:run', { action }));

  const platform = accounts.find(({ id }) => id === tab.accountId)?.platform;
  const canScan =
    platform !== undefined && platform !== 'instagram' && isScannable(platform, tab.url);

  return (
    <aside className="scan-panel" aria-label={t('browser.scan.title')}>
      <header>
        <strong>{t(scan ? `browser.scan.${scan.status}` : 'browser.scan.title')}</strong>
        <button
          className="button"
          onClick={() => {
            if (scan?.status === 'done') void run('close');
            onClose();
          }}
        >
          {t('common.close')}
        </button>
      </header>
      {scan ? (
        <>
          <p>
            {scan.pageName}
            <br />
            <span className="muted">{accounts.find(({ id }) => id === scan.accountId)?.name}</span>
          </p>
          {scan.result ? (
            <>
              <Result result={scan.result} />
              <Link className="button primary" to="/posts/samples">
                {t('browser.scan.open')}
              </Link>
            </>
          ) : (
            <>
              <Count value={scan.read} label={t('browser.scan.read')} />
              {scan.status === 'running' && <progress />}
              {scan.waiting && <p className="warning-text">{t('browser.scan.waiting')}</p>}
              {scan.reason && (scan.status === 'paused' || scan.reason === 'interrupted') && (
                <p>{t(`browser.scan.reason.${scan.reason}`)}</p>
              )}
              {scan.status === 'stopped' && (
                <p className="muted">{t('browser.scan.stoppedHint')}</p>
              )}
              <Numbers
                rows={[
                  [
                    t(
                      scan.status === 'stopped'
                        ? 'browser.scan.saveCount'
                        : 'browser.scan.wouldSave',
                    ),
                    scan.wouldSave,
                  ],
                  [t('browser.scan.withoutNumbers'), scan.withoutNumbers],
                ]}
              />
              <div className="actions">
                {ACTIONS[scan.status].map((action) => (
                  <button
                    key={action}
                    className={action === 'save' ? 'button primary' : 'button'}
                    // Pausing and stopping also work while the page is being opened.
                    disabled={busy && action !== 'pause' && action !== 'stop'}
                    onClick={() => void run(action)}
                  >
                    {t(`browser.scan.${action}`)}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      ) : asked ? (
        <RiskNotice
          onAccept={() => {
            setAccepted(true);
            setAsked(null);
            void window.api.settings.set('collect.riskAccepted', true);
            void start(asked);
          }}
          onCancel={() => setAsked(null)}
        />
      ) : canScan ? (
        <StartForm
          reordersGroup={scanUrl(platform, tab.url) !== cleanAddress(tab.url)}
          onStart={(options) => (accepted ? void start(options) : setAsked(options))}
        />
      ) : (
        <p className="muted">{t('browser.scan.unsupported')}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </aside>
  );
}
