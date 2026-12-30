import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImportResult } from '../../../shared/media/types';
import { call, errorText } from '../ipc';

export interface MediaUpload {
  /** Results of the last upload; null before the first one. */
  results: ImportResult[] | null;
  busy: boolean;
  error: string | null;
  upload: (files: Iterable<File>) => Promise<ImportResult[]>;
  clear: () => void;
}

export function useMediaUpload(): MediaUpload {
  const { t } = useTranslation();
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return {
    results,
    busy,
    error,
    clear: () => setResults(null),
    async upload(files) {
      const paths = [...files].map((file) => window.api.getPathForFile(file));
      if (paths.length === 0) return [];
      setBusy(true);
      setError(null);
      setResults(null);
      try {
        const next = await call('media:import', { paths });
        setResults(next);
        return next;
      } catch (err) {
        setError(errorText(t, err));
        return [];
      } finally {
        setBusy(false);
      }
    },
  };
}

export function UploadButton({
  busy,
  onFiles,
}: {
  busy: boolean;
  onFiles: (files: FileList) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
        data-testid="media-file-input"
        onChange={(event) => {
          if (event.target.files) onFiles(event.target.files);
          event.target.value = ''; // The same file can be chosen again.
        }}
      />
      <button className="button primary" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? t('media.uploading') : t('media.upload')}
      </button>
    </>
  );
}

/** Area that accepts files dragged from the desktop. */
export function DropArea({
  onFiles,
  children,
}: {
  onFiles: (files: FileList) => void;
  children: ReactNode;
}): React.JSX.Element {
  const [over, setOver] = useState(false);
  return (
    <div
      className="drop-area"
      data-over={over || undefined}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setOver(false);
        onFiles(event.dataTransfer.files);
      }}
    >
      {children}
    </div>
  );
}

export function UploadSummary({ upload }: { upload: MediaUpload }): React.JSX.Element | null {
  const { t } = useTranslation();
  const { results, error } = upload;
  if (error) return <p role="alert">{error}</p>;
  if (!results) return null;
  const count = (status: ImportResult['status']): number =>
    results.filter((result) => result.status === status).length;
  return (
    <div className="upload-summary" role="status">
      <div className="actions">
        <strong>
          {t('media.summary', {
            added: count('added'),
            duplicate: count('duplicate'),
            rejected: count('rejected'),
          })}
        </strong>
        <button className="link" onClick={upload.clear}>
          {t('common.close')}
        </button>
      </div>
      {count('rejected') > 0 && (
        <ul>
          {results.map(
            (result, index) =>
              result.status === 'rejected' && (
                <li key={index}>
                  {result.name}: {t(`media.reject.${result.reason}`)}
                </li>
              ),
          )}
        </ul>
      )}
    </div>
  );
}
