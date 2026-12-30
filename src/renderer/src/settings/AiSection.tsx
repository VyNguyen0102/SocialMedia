import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { aiType } from '../../../shared/ai/providers';
import { AI_KINDS, type AiKind, type AiProvider } from '../../../shared/ai/types';
import { useProviders } from '../ai/useProviders';
import { Dialog } from '../components/Dialog';
import { call, errorText } from '../ipc';
import { ProviderDialog } from './ProviderDialog';

function ProviderList({ kind }: { kind: AiKind }): React.JSX.Element {
  const { t } = useTranslation();
  const providers = useProviders(kind) ?? [];
  const [editing, setEditing] = useState<AiProvider | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AiProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = (action: Promise<unknown>): void => {
    setError(null);
    action.catch((err: unknown) => setError(errorText(t, err)));
  };

  return (
    <section className="providers" aria-label={t(`settings.ai.kind.${kind}`)}>
      <header className="page-header">
        <h2>{t(`settings.ai.kind.${kind}`)}</h2>
        <button className="button" onClick={() => setEditing('new')}>
          {t('settings.ai.add')}
        </button>
      </header>
      {kind === 'video' && <p className="muted">{t('settings.ai.videoHint')}</p>}
      {providers.length === 0 && <p className="muted">{t('settings.ai.none')}</p>}
      <ul className="account-list">
        {providers.map((provider) => (
          <li key={provider.id} className="account">
            <span className="account-main">
              <span className="account-name">{provider.name}</span>
              <span className="muted">
                {[aiType(kind, provider.type)?.label, provider.model, provider.maskedKey]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            {provider.isDefault ? (
              <span className="badge" data-status="ok">
                {t('settings.ai.default')}
              </span>
            ) : (
              <button
                className="link"
                onClick={() => run(call('ai:setDefault', { id: provider.id }))}
              >
                {t('settings.ai.setDefault')}
              </button>
            )}
            <button className="button" onClick={() => setEditing(provider)}>
              {t('settings.ai.edit')}
            </button>
            <button className="button" onClick={() => setDeleting(provider)}>
              {t('common.delete')}
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
      {editing && (
        <ProviderDialog
          kind={kind}
          provider={editing === 'new' ? null : editing}
          others={providers.filter((other) => other !== editing)}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <Dialog title={t('common.delete')} onClose={() => setDeleting(null)}>
          <p>{t('settings.ai.deleteText', { name: deleting.name })}</p>
          <div className="dialog-actions">
            <button className="button" onClick={() => setDeleting(null)}>
              {t('common.cancel')}
            </button>
            <button
              className="button danger"
              onClick={() => {
                run(call('ai:delete', { id: deleting.id }));
                setDeleting(null);
              }}
            >
              {t('common.delete')}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

export function AiSection(): React.JSX.Element {
  return (
    <>
      {AI_KINDS.map((kind) => (
        <ProviderList key={kind} kind={kind} />
      ))}
    </>
  );
}
