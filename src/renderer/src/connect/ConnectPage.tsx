import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { claudeCodeCommand, desktopConfig, type McpInfo } from '../../../shared/mcp/types';
import { useLiveData } from '../useLiveData';
import { useSetting } from '../useSetting';

const EXAMPLES = ['trends', 'series', 'plan', 'all'] as const;

function CopyButton({ text, label }: { text: string; label: string }): React.JSX.Element {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      className="button"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      {t(copied ? 'mcp.copied' : 'mcp.copy')}
    </button>
  );
}

function Status({ info }: { info: McpInfo }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  if (info.error) return <p role="alert">{t('mcp.error', { error: info.error })}</p>;
  if (!info.enabled) return <p className="muted">{t('mcp.off')}</p>;
  return (
    <p className="muted">
      {info.lastCall
        ? t('mcp.lastCall', {
            tool: info.lastCall.tool,
            time: new Date(info.lastCall.at).toLocaleTimeString(i18n.language),
          })
        : t('mcp.noCall')}
    </p>
  );
}

/** How to use the app from Claude and other AI apps. */
export function ConnectPage(): React.JSX.Element {
  const { t } = useTranslation();
  const info = useLiveData('mcp:get', 'mcp:changed');
  const [enabled, setEnabled] = useSetting('mcp.enabled', false);
  const [canSchedule, setCanSchedule] = useSetting('mcp.canSchedule', true);
  const [client, setClient] = useState<'desktop' | 'code'>('desktop');
  if (!info) return <h1>{t('mcp.title')}</h1>;
  const setup = client === 'desktop' ? desktopConfig(info) : claudeCodeCommand(info);

  return (
    <div className="connect">
      <h1>{t('mcp.title')}</h1>
      <p>{t('mcp.intro')}</p>

      <section>
        <h2>{t('mcp.stepOn')}</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => {
              setEnabled(event.target.checked);
              void window.api.settings.set('mcp.enabled', event.target.checked);
            }}
          />
          {t('mcp.enable')}
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={canSchedule}
            onChange={(event) => {
              setCanSchedule(event.target.checked);
              void window.api.settings.set('mcp.canSchedule', event.target.checked);
            }}
          />
          {t('mcp.allowSchedule')}
        </label>
        <p className="muted">{t('mcp.scheduleHint')}</p>
        <Status info={info} />
      </section>

      <section>
        <h2>{t('mcp.stepClient')}</h2>
        <div className="segmented" role="radiogroup" aria-label={t('mcp.stepClient')}>
          {(['desktop', 'code'] as const).map((value) => (
            <label key={value}>
              <input
                type="radio"
                name="client"
                checked={client === value}
                onChange={() => setClient(value)}
              />
              {t(`mcp.${value}.name`)}
            </label>
          ))}
        </div>
        <ol>
          {(['one', 'two', 'three'] as const).map((step) => (
            <li key={step}>{t(`mcp.${client}.${step}`)}</li>
          ))}
        </ol>
        <div className="connect-code">
          <pre>{setup}</pre>
          <CopyButton text={setup} label={t('mcp.copySetup')} />
        </div>
      </section>

      <section>
        <h2>{t('mcp.stepAsk')}</h2>
        <p className="muted">{t('mcp.askHint')}</p>
        <ul className="connect-examples">
          {EXAMPLES.map((name) => {
            const title = t(`mcp.examples.${name}.title`);
            const text = t(`mcp.examples.${name}.text`);
            return (
              <li key={name}>
                <div>
                  <strong>{title}</strong>
                  <p>{text}</p>
                </div>
                <CopyButton text={text} label={t('mcp.copyExample', { title })} />
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <h2>{t('mcp.goodToKnow')}</h2>
        <ul>
          {(['open', 'data', 'samples', 'visible', 'manual'] as const).map((name) => (
            <li key={name}>{t(`mcp.notes.${name}`)}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
