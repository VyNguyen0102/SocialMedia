import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cleanNote } from './note';

const FORMATS = [
  ['bold', <b key="b">B</b>],
  ['italic', <i key="i">I</i>],
  ['underline', <u key="u">U</u>],
  ['strikeThrough', <s key="s">S</s>],
  ['insertUnorderedList', '•—'],
  ['insertOrderedList', '1.'],
] as const satisfies readonly (readonly [string, ReactNode])[];
type Format = (typeof FORMATS)[number][0];

/** Text field with basic formatting. It reads the note once, when it opens. */
export function NoteEditor({
  note,
  label,
  onChange,
}: {
  note: string;
  label: string;
  /** Gets the clean note after each change by the user. */
  onChange: (note: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const editor = useRef<HTMLDivElement>(null);
  const [initialNote] = useState(note);
  const [empty, setEmpty] = useState(initialNote === '');
  const [active, setActive] = useState<Format[]>([]);

  // React does not manage the text, so typing and undo work as in any text field.
  useEffect(() => {
    const element = editor.current;
    if (!element) return;
    element.innerHTML = cleanNote(initialNote);
    element.focus();
    getSelection()?.selectAllChildren(element);
    getSelection()?.collapseToEnd();
  }, [initialNote]);

  useEffect(() => {
    const update = (): void => {
      if (!editor.current?.contains(getSelection()?.anchorNode ?? null)) return;
      setActive(FORMATS.map(([format]) => format).filter((f) => document.queryCommandState(f)));
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);

  const onInput = (): void => {
    const element = editor.current;
    // An empty list item is visible, so the placeholder must not lie over it.
    if (element) {
      setEmpty(element.textContent === '' && !element.querySelector('li'));
      onChange(cleanNote(element.innerHTML));
    }
    setActive(FORMATS.map(([format]) => format).filter((f) => document.queryCommandState(f)));
  };

  const apply = (format: Format): void => {
    editor.current?.focus();
    document.execCommand(format);
    onInput();
  };

  return (
    <>
      <div className="note-toolbar" role="toolbar" aria-label={t('note.format')}>
        {FORMATS.map(([format, label]) => (
          <button
            key={format}
            type="button"
            className="button"
            aria-label={t(`note.${format}`)}
            title={t(`note.${format}`)}
            aria-pressed={active.includes(format)}
            // Keeps the selection in the editor.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => apply(format)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        ref={editor}
        className="note-editor note-text"
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-placeholder={t('note.placeholder')}
        data-placeholder={t('note.placeholder')}
        data-empty={empty || undefined}
        contentEditable
        suppressContentEditableWarning
        onInput={onInput}
        onPaste={(event) => {
          const html = event.clipboardData.getData('text/html');
          event.preventDefault();
          if (html) document.execCommand('insertHTML', false, cleanNote(html));
          else document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
        }}
        // Dropped content would skip the cleaning above.
        onDrop={(event) => event.preventDefault()}
      />
    </>
  );
}
