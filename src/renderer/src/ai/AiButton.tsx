import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AiKind } from '../../../shared/ai/types';
import { useProviders } from './useProviders';

/** Button that needs a provider; without one, it says where to set one up. */
export function AiButton({
  kind,
  disabled = false,
  onClick,
  children,
}: {
  kind: AiKind;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const providers = useProviders(kind);
  return (
    <>
      <button
        type="button"
        className="button"
        disabled={disabled || !providers?.length}
        onClick={onClick}
      >
        {children}
      </button>
      {providers?.length === 0 && <Link to="/settings/ai">{t(`ai.setUp.${kind}`)}</Link>}
    </>
  );
}
