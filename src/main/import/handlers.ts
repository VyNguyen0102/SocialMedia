import { writeFile } from 'node:fs/promises';
import type { ImportCheck } from '../../shared/import/types';
import type { UiLanguage } from '../../shared/settings/schema';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { ImportService } from './service';
import { createTemplate } from './workbook';

export interface ImportHandlerDeps {
  service: ImportService;
  /** Native dialogs; null if the user cancels. */
  chooseFile: () => Promise<string | null>;
  chooseTarget: (name: string) => Promise<string | null>;
  getLanguage: () => UiLanguage;
  onImported: () => void;
}

/** Asks where to save a file. Returns false if the user cancels. */
export async function saveAs(
  chooseTarget: ImportHandlerDeps['chooseTarget'],
  name: string,
  create: () => Promise<Buffer>,
): Promise<boolean> {
  const path = await chooseTarget(name);
  if (path === null) return false;
  await writeFile(path, await create());
  return true;
}

export function createImportHandlers(deps: ImportHandlerDeps): IpcHandlers {
  const { service, chooseFile, chooseTarget, getLanguage, onImported } = deps;
  return {
    'import:chooseFile': () =>
      toIpcResultAsync(async (): Promise<ImportCheck | null> => {
        const path = await chooseFile();
        return path === null ? null : service.checkFile(path);
      }),
    'import:checkAnswer': (_event, { answer }) => toIpcResult(() => service.checkAnswer(answer)),
    'import:run': (_event, { id }) =>
      toIpcResultAsync(async () => {
        const outcome = await service.run(id);
        onImported();
        return outcome;
      }),
    'import:saveTemplate': () =>
      toIpcResultAsync(() =>
        saveAs(chooseTarget, 'posts-template.xlsx', () => createTemplate(getLanguage())),
      ),
    'import:saveReport': (_event, { id }) =>
      toIpcResultAsync(() => saveAs(chooseTarget, 'import-errors.xlsx', () => service.report(id))),
  };
}
