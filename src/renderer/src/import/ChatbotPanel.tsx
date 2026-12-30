import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildChatbotPrompt,
  chatbotProblems,
  type ChatbotInput,
} from '../../../shared/import/chatbot';
import { SEPARATOR } from '../../../shared/import/columns';
import { toLocalInput } from '../../../shared/scheduler/slots';
import type { UiLanguage } from '../../../shared/settings/schema';
import { useAccounts } from '../accounts/useAccounts';

/** Builds a prompt the user can paste into any chatbot. */
export function ChatbotPanel(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const language: UiLanguage = i18n.language === 'vi' ? 'vi' : 'en';
  const data = useAccounts();
  const [input, setInput] = useState<ChatbotInput>({
    ...{ topic: '', count: '10', accounts: [], postLanguage: language },
    ...{ startDate: '', endDate: '' },
  });
  const [copied, setCopied] = useState(false);
  const change = (values: Partial<ChatbotInput>): void => {
    setInput({ ...input, ...values });
    setCopied(false);
  };
  const problems = chatbotProblems(input, toLocalInput(new Date()).slice(0, 10));
  const choices = [
    ...(data?.accounts ?? []).map(({ name }) => name),
    ...(data?.tags ?? []).map(({ name }) => `#${name}`),
  ];

  return (
    <details className="panel">
      <summary>{t('import.chatbot.title')}</summary>
      <p className="muted">{t('import.chatbot.hint')}</p>
      <label className="field">
        <span>{t('import.chatbot.topic')}</span>
        <input value={input.topic} onChange={(event) => change({ topic: event.target.value })} />
      </label>
      <label className="field">
        <span>{t('import.chatbot.count')}</span>
        <input
          inputMode="numeric"
          value={input.count}
          onChange={(event) => change({ count: event.target.value })}
        />
      </label>
      {choices.length > 0 && (
        <div className="field" role="group" aria-label={t('nav.accounts')}>
          <span className="field-label">{t('nav.accounts')}</span>
          <div className="page-picker">
            {choices.map((name, index) => {
              const unusable = name.includes(SEPARATOR);
              return (
                <label key={index} className="check">
                  <input
                    type="checkbox"
                    disabled={unusable}
                    checked={input.accounts.includes(name)}
                    onChange={(event) =>
                      change({
                        accounts: event.target.checked
                          ? [...input.accounts, name]
                          : input.accounts.filter((other) => other !== name),
                      })
                    }
                  />
                  {name}
                  {unusable && <span className="muted">{t('import.chatbot.separator')}</span>}
                </label>
              );
            })}
          </div>
        </div>
      )}
      <label className="field">
        <span>{t('import.chatbot.language')}</span>
        <select
          value={input.postLanguage}
          onChange={(event) => change({ postLanguage: event.target.value as UiLanguage })}
        >
          <option value="en">{t('import.chatbot.english')}</option>
          <option value="vi">{t('import.chatbot.vietnamese')}</option>
        </select>
      </label>
      <div className="field actions">
        <label>
          {t('import.chatbot.start')}{' '}
          <input
            type="date"
            value={input.startDate}
            onChange={(event) => change({ startDate: event.target.value })}
          />
        </label>
        <label>
          {t('import.chatbot.end')}{' '}
          <input
            type="date"
            value={input.endDate}
            onChange={(event) => change({ endDate: event.target.value })}
          />
        </label>
      </div>
      {problems.map((problem) => (
        <p key={problem} role="alert">
          {t(`import.chatbot.problem.${problem}`)}
        </p>
      ))}
      <div className="actions">
        <button
          className="button"
          disabled={problems.length > 0}
          onClick={() =>
            void navigator.clipboard
              .writeText(buildChatbotPrompt(input, language))
              .then(() => setCopied(true))
          }
        >
          {t('import.chatbot.copy')}
        </button>
        {copied && <span role="status">{t('import.chatbot.copied')}</span>}
      </div>
    </details>
  );
}
