import { useTranslation } from 'react-i18next';

/** Stands in for sections that later tasks build. */
export function PlaceholderPage({ section }: { section: 'calendar' }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <>
      <h1>{t(`nav.${section}`)}</h1>
      <p className="muted">{t(`placeholder.${section}`)}</p>
    </>
  );
}
