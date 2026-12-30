import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PLATFORM_NAMES } from '../../../shared/accounts/types';
import { parsePosts } from '../../../shared/ai/posts';
import { DEFAULT_CLICHES } from '../../../shared/maker/check';
import { NO_FACTS, type ProductInput } from '../../../shared/maker/product';
import { suggestSamples, type Wish } from '../../../shared/maker/rank';
import {
  buildWritePrompt,
  canWrite,
  WRITE_LIMITS,
  type MakerDraft,
  type WriteInput,
} from '../../../shared/maker/write';
import { countText, TEXT_MAX } from '../../../shared/platforms/limits';
import { BASIC_SKELETONS, LABELS, MAIN_LABELS } from '../../../shared/samples/analysis';
import { labelText } from '../../../shared/samples/label-text';
import { DEFAULT_RESULT_RULES, rateSamples } from '../../../shared/samples/result';
import { localDay } from '../../../shared/samples/rules';
import { SAMPLE_PLATFORMS, type SamplePlatform } from '../../../shared/samples/types';
import { AiButton } from '../ai/AiButton';
import { failureText } from '../ai/text';
import { call, errorText } from '../ipc';
import { useLiveData } from '../useLiveData';
import { useSetting } from '../useSetting';
import { ClichesDialog } from './ClichesDialog';
import { DraftChecks } from './DraftChecks';
import { ProductFields } from './ProductFields';
import { SamplePicker } from './SamplePicker';

interface Draft extends Omit<MakerDraft, 'sampleIds'> {
  key: number;
  /** Null: written by hand, from the samples that are picked when it is saved. */
  sampleIds: string[] | null;
}

let nextKey = 0;
const blank = (): Draft => ({ key: nextKey++, text: '', byAi: false, sampleIds: null });

/** Writes new posts from real ones: by hand, with the user's provider or with any chatbot. */
export function MakerPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const samples = useLiveData('samples:list', 'samples:changed');
  const [rules] = useSetting('samples.resultRules', DEFAULT_RESULT_RULES);
  const [cliches, setCliches] = useSetting('maker.cliches', DEFAULT_CLICHES);
  const [editingCliches, setEditingCliches] = useState(false);
  const [product, setProduct] = useState<ProductInput>({ id: null, ...NO_FACTS });
  const [brief, setBrief] = useState('');
  const [platform, setPlatform] = useState<SamplePlatform>('facebook');
  const [labels, setLabels] = useState<Wish['labels']>(() =>
    // A pattern of the library may have been chosen.
    Object.fromEntries(
      MAIN_LABELS.flatMap((name) => {
        const value = LABELS[name].find((known) => known === params.get(name));
        return value === undefined ? [] : [[name, value]];
      }),
    ),
  );
  // Null: the suggestions.
  const [pickedIds, setPickedIds] = useState<string[] | null>(() => {
    const id = params.get('sample');
    return id === null ? null : [id];
  });
  const [basic, setBasic] = useState('');
  const [count, setCount] = useState(3);
  const [drafts, setDrafts] = useState<Draft[]>(() => [blank()]);
  const [answer, setAnswer] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<'writing' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ratings = useMemo(() => rateSamples(samples ?? [], rules), [samples, rules]);
  const suggestions = useMemo(() => {
    const { name, highlights, audience, problem } = product;
    const text = [name, highlights, audience, problem, brief].join('\n');
    return suggestSamples(samples ?? [], ratings, { platform, text, labels }, localDay(new Date()));
  }, [samples, ratings, product, brief, platform, labels]);
  if (!samples) return <h1>{t('maker.title')}</h1>;

  const picked =
    pickedIds === null
      ? suggestions.map(({ sample }) => sample)
      : pickedIds.flatMap((id) => samples.find((sample) => sample.id === id) ?? []);
  const ids = picked.map(({ id }) => id);
  const outlines = BASIC_SKELETONS.map((name) => ({ name, text: t(`samples.skeletons.${name}`) }));
  const outline = outlines.find(({ name }) => name === basic)?.text ?? '';
  const input: WriteInput = {
    ...{ product, brief, platform, count, outline },
    samples: picked.map(({ text, analysis }) => ({ text, skeleton: analysis.skeleton })),
  };
  const ready = canWrite(input);
  const written = drafts.filter(({ text }) => text.trim() !== '');

  const addTexts = (texts: string[], sampleIds: string[]): void =>
    setDrafts((old) => [
      ...old.filter(({ text }) => text.trim() !== ''),
      ...texts.map((text) => ({ key: nextKey++, text, byAi: true, sampleIds })),
    ]);
  const change = (key: number, text: string): void =>
    setDrafts((old) => old.map((draft) => (draft.key === key ? { ...draft, text } : draft)));
  const write = async (): Promise<void> => {
    setError(null);
    setBusy('writing');
    try {
      const result = await call('maker:write', input);
      if (result.ok) addTexts(result.texts, ids);
      else setError(failureText(t, result));
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(null);
  };
  const copy = async (): Promise<void> => {
    const language = i18n.language === 'vi' ? 'vi' : 'en';
    try {
      await navigator.clipboard.writeText(buildWritePrompt(input, language));
      setCopied(true);
    } catch (err) {
      setError(errorText(t, err));
    }
  };
  const read = (): void => {
    const posts = parsePosts(answer, WRITE_LIMITS.versions);
    if (posts.length === 0) return setError(t('maker.chatbot.unreadable'));
    setError(null);
    addTexts(
      posts.map(({ text }) => text),
      ids,
    );
    setAnswer('');
  };
  const save = async (): Promise<void> => {
    setError(null);
    setBusy('saving');
    try {
      const saved = await call(
        'maker:saveDrafts',
        written.map(({ text, byAi, sampleIds }) => ({ text, byAi, sampleIds: sampleIds ?? ids })),
      );
      return void navigate(saved.length === 1 ? `/posts/${saved[0] ?? ''}` : '/posts');
    } catch (err) {
      setError(errorText(t, err));
    }
    setBusy(null);
  };

  return (
    <div className="maker">
      <Link to="/posts">{t('maker.back')}</Link>
      <h1>{t('maker.title')}</h1>
      <p className="muted">{t('maker.hint')}</p>
      <ProductFields product={product} onChange={setProduct} />
      <section className="panel" aria-label={t('maker.samples.title')}>
        <h2>{t('maker.samples.title')}</h2>
        <div className="analysis-labels">
          <label className="field">
            <span>{t('samples.platform')}</span>
            <select
              value={platform}
              onChange={(event) => setPlatform(event.target.value as SamplePlatform)}
            >
              {SAMPLE_PLATFORMS.map((name) => (
                <option key={name} value={name}>
                  {PLATFORM_NAMES[name]}
                </option>
              ))}
            </select>
          </label>
          {MAIN_LABELS.map((name) => (
            <label key={name} className="field">
              <span>{labelText(t, name, null)}</span>
              <select
                value={labels[name] ?? ''}
                onChange={(event) =>
                  setLabels({ ...labels, [name]: event.target.value || undefined })
                }
              >
                <option value="">{t('maker.any')}</option>
                {LABELS[name].map((value) => (
                  <option key={value} value={value}>
                    {labelText(t, name, value)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <div className="field">
          <label htmlFor="maker-brief">{t('maker.brief')}</label>
          <textarea
            id="maker-brief"
            rows={2}
            maxLength={WRITE_LIMITS.brief}
            placeholder={t('maker.briefExample')}
            value={brief}
            onChange={(event) => setBrief(event.target.value)}
          />
        </div>
        <SamplePicker {...{ samples, suggestions, picked }} onPick={setPickedIds} />
        <label className="field maker-outline">
          <span>{t('maker.outline')}</span>
          <select value={basic} onChange={(event) => setBasic(event.target.value)}>
            <option value="">{t('maker.noOutline')}</option>
            {outlines.map(({ name }) => (
              <option key={name} value={name}>
                {labelText(t, 'narrative_framework', name)}
              </option>
            ))}
          </select>
        </label>
      </section>
      <section className="panel" aria-label={t('maker.write.title')}>
        <h2>{t('maker.write.title')}</h2>
        <p className="muted">{t('maker.write.hint')}</p>
        <div className="actions">
          <label>
            {t('maker.write.count')}{' '}
            <select value={count} onChange={(event) => setCount(Number(event.target.value))}>
              {Array.from({ length: WRITE_LIMITS.versions }, (_, index) => (
                <option key={index}>{index + 1}</option>
              ))}
            </select>
          </label>
          <AiButton kind="llm" disabled={!ready || busy !== null} onClick={() => void write()}>
            {t(busy === 'writing' ? 'maker.write.running' : 'maker.write.withAi')}
          </AiButton>
        </div>
        {!ready && <p className="muted">{t('maker.write.notReady')}</p>}
        <details className="panel">
          <summary>{t('samples.analysis.chatbot.title')}</summary>
          <p className="muted">{t('samples.analysis.chatbot.hint')}</p>
          <div className="actions">
            <button className="button" disabled={!ready} onClick={() => void copy()}>
              {t('samples.analysis.chatbot.copy')}
            </button>
            {copied && <span role="status">{t('samples.analysis.chatbot.copied')}</span>}
          </div>
          <div className="field">
            <label htmlFor="maker-answer">{t('samples.analysis.chatbot.answer')}</label>
            <textarea
              id="maker-answer"
              rows={4}
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
            />
          </div>
          <button className="button" disabled={answer.trim() === ''} onClick={read}>
            {t('maker.chatbot.read')}
          </button>
        </details>
        {error && <p role="alert">{error}</p>}
        <div className="maker-columns">
          <div>
            {drafts.map(({ key, text, sampleIds }, index) => {
              const length = countText(platform, text);
              const title = t('maker.write.version', { number: index + 1 });
              return (
                <div key={key} className="field">
                  <label htmlFor={`maker-draft-${String(key)}`}>{title}</label>
                  <textarea
                    id={`maker-draft-${String(key)}`}
                    rows={10}
                    value={text}
                    onChange={(event) => change(key, event.target.value)}
                  />
                  <span className="actions">
                    <span className="counter" data-over={length > TEXT_MAX[platform] || undefined}>
                      {length.toLocaleString(i18n.language)} /{' '}
                      {TEXT_MAX[platform].toLocaleString(i18n.language)}
                    </span>
                    {drafts.length > 1 && (
                      <button
                        className="link"
                        aria-label={t('tags.remove', { name: title })}
                        onClick={() => setDrafts(drafts.filter((draft) => draft.key !== key))}
                      >
                        {t('maker.write.remove')}
                      </button>
                    )}
                  </span>
                  <DraftChecks
                    name={title}
                    {...{ text, platform, product, brief, cliches }}
                    samples={(sampleIds ?? ids).flatMap(
                      (id) => samples.find((sample) => sample.id === id)?.text ?? [],
                    )}
                  />
                </div>
              );
            })}
            <button className="button" onClick={() => setDrafts([...drafts, blank()])}>
              {t('maker.write.add')}
            </button>{' '}
            <button className="button" onClick={() => setEditingCliches(true)}>
              {t('maker.cliches.open')}
            </button>
          </div>
          <aside aria-label={t('maker.write.originals')}>
            <h3>{t('maker.write.originals')}</h3>
            {outline !== '' && <p className="maker-skeleton">{outline}</p>}
            {picked.map(({ id, text, analysis }) => (
              <article key={id}>
                {analysis.skeleton !== '' && <p className="maker-skeleton">{analysis.skeleton}</p>}
                <p className="maker-original">{text}</p>
              </article>
            ))}
            {picked.length === 0 && outline === '' && (
              <p className="muted">{t('maker.write.noOriginals')}</p>
            )}
          </aside>
        </div>
      </section>
      <button
        className="button primary"
        disabled={written.length === 0 || busy !== null}
        onClick={() => void save()}
      >
        {t('maker.save', { count: Math.max(written.length, 1) })}
      </button>
      {editingCliches && (
        <ClichesDialog
          words={cliches}
          onSaved={(words) => {
            setCliches(words);
            setEditingCliches(false);
          }}
          onClose={() => setEditingCliches(false)}
        />
      )}
    </div>
  );
}
