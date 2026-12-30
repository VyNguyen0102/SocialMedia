import { useTranslation } from 'react-i18next';
import type { ImportRejection } from '../../../shared/import/types';

const ERRORS_SHOWN = 100;

/** Why a file or an answer cannot be read at all. */
export function RejectionText({ rejection }: { rejection: ImportRejection }): React.JSX.Element {
  const { t } = useTranslation();
  if (rejection.code !== 'badColumns') {
    return <p role="alert">{t(`import.rejected.${rejection.code}`)}</p>;
  }
  const { missing, unknown } = rejection;
  return (
    <div role="alert">
      {missing.length > 0 && <p>{t('import.rejected.missing', { columns: missing.join(', ') })}</p>}
      {unknown.length > 0 && <p>{t('import.rejected.unknown', { columns: unknown.join(', ') })}</p>}
    </div>
  );
}

export function RowErrors({
  errors,
}: {
  errors: { row: number; column: string; text: string }[];
}): React.JSX.Element | null {
  const { t } = useTranslation();
  if (errors.length === 0) return null;
  return (
    <>
      <table className="status-table">
        <thead>
          <tr>
            <th>{t('import.row')}</th>
            <th>{t('import.column')}</th>
            <th>{t('import.problem')}</th>
          </tr>
        </thead>
        <tbody>
          {errors.slice(0, ERRORS_SHOWN).map(({ row, column, text }, index) => (
            <tr key={index}>
              <td>{row}</td>
              <td>{column}</td>
              <td>{text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {errors.length > ERRORS_SHOWN && (
        <p className="muted">{t('import.more', { count: errors.length - ERRORS_SHOWN })}</p>
      )}
    </>
  );
}
