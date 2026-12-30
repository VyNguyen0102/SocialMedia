import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CLICHE_LIMITS, DEFAULT_CLICHES, isClicheList } from '../../../shared/maker/check';
import { distinct } from '../../../shared/samples/rules';
import { Dialog } from '../components/Dialog';
import { errorText } from '../ipc';

export function ClichesDialog({
  words,
  onSaved,
  onClose,
}: {
  words: string[];
  onSaved: (words: string[]) => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [text, setText] = useState(words.join('\n'));
  const [error, setError] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    const next = distinct(text.split('\n').map((word) => word.trim()));
    if (!isClicheList(next)) return setError(t('maker.cliches.invalid', CLICHE_LIMITS));
    try {
      await window.api.settings.set('maker.cliches', next);
      onSaved(next);
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <Dialog title={t('maker.cliches.title')} onClose={onClose}>
      <div className="field">
        <label htmlFor="cliches">{t('maker.cliches.hint')}</label>
        <textarea
          id="cliches"
          rows={12}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button" onClick={() => setText(DEFAULT_CLICHES.join('\n'))}>
          {t('samples.rules.reset')}
        </button>
        <button className="button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button className="button primary" onClick={() => void save()}>
          {t('common.save')}
        </button>
      </div>
    </Dialog>
  );
}
