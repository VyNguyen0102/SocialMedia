import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  builtInPromptId,
  promptProblem,
  PROMPT_VARIABLES,
  type PromptTemplate,
} from '../../../shared/ai/prompts';
import { promptName } from '../ai/promptName';
import { usePrompts } from '../ai/usePrompts';
import { call, errorText } from '../ipc';

const NEW: PromptTemplate = {
  ...{ id: '', kind: 'post', name: '', body: '', builtIn: false, edited: false },
};

function PromptForm({
  template,
  takenNames,
  onSaved,
  onDeleted,
}: {
  template: PromptTemplate;
  takenNames: string[];
  onSaved: (id: string) => void;
  onDeleted: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState(template.name);
  const [body, setBody] = useState(template.body);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  const run = async (action: () => Promise<void>): Promise<void> => {
    try {
      await action();
    } catch (err) {
      setMessage({ error: true, text: errorText(t, err) });
    }
  };
  const save = async (): Promise<void> => {
    const problem = promptProblem({ ...template, name, body }, takenNames);
    if (problem) {
      const values = { name: problem.code === 'unknownVariable' ? problem.name : '' };
      return setMessage({ error: true, text: t(`prompts.problem.${problem.code}`, values) });
    }
    await run(async () => {
      const id = await call('prompts:save', { id: template.id || null, name, body });
      setMessage({ error: false, text: t('settings.facebook.saved') });
      onSaved(id);
    });
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {!template.builtIn && (
        <label className="field">
          <span>{t('prompts.name')}</span>
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
      )}
      <div className="field">
        <label htmlFor="prompt-body">{t('prompts.body')}</label>
        <textarea
          id="prompt-body"
          rows={12}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <p className="muted">
          {t('prompts.variables', {
            list: PROMPT_VARIABLES[template.kind].map((item) => `{{${item}}}`).join(', '),
          })}
        </p>
      </div>
      {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      <div className="actions">
        <button className="button primary">{t('common.save')}</button>
        {template.edited && (
          <button
            type="button"
            className="button"
            onClick={() => void run(() => call('prompts:reset', { id: template.id }))}
          >
            {t('settings.facebook.reset')}
          </button>
        )}
        {!template.builtIn && template.id !== '' && (
          <button
            type="button"
            className="button danger"
            onClick={() =>
              void run(async () => {
                await call('prompts:delete', { id: template.id });
                onDeleted();
              })
            }
          >
            {t('common.delete')}
          </button>
        )}
      </div>
    </form>
  );
}

export function PromptsSection(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const templates = usePrompts();
  const first = builtInPromptId('post', i18n.language === 'vi' ? 'vi' : 'en');
  const [id, setId] = useState(first);
  const template = id === '' ? NEW : templates?.find((item) => item.id === id);

  return (
    <>
      <h2>{t('prompts.title')}</h2>
      <div className="actions field">
        <select
          aria-label={t('prompts.template')}
          value={id}
          onChange={(event) => setId(event.target.value)}
        >
          {id === '' && <option value="">{t('prompts.new')}</option>}
          {templates?.map((item) => (
            <option key={item.id} value={item.id}>
              {promptName(t, item)}
            </option>
          ))}
        </select>
        <button className="button" onClick={() => setId('')}>
          {t('prompts.new')}
        </button>
      </div>
      {template && (
        <PromptForm
          // A reset puts the built-in text back into the form.
          key={`${template.id} ${String(template.edited)}`}
          template={template}
          takenNames={(templates ?? [])
            .filter((item) => !item.builtIn && item.id !== template.id)
            .map((item) => item.name)}
          onSaved={setId}
          onDeleted={() => setId(first)}
        />
      )}
    </>
  );
}
