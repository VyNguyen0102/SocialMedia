import { isWebLink } from '../../shared/posts/rules';
import type { SampleImportCheck } from '../../shared/samples/import';
import type { PublishedPost } from '../../shared/samples/types';
import { saveAs, type ImportHandlerDeps } from '../import/handlers';
import type { IpcHandlers } from '../ipc/register';
import { CodedError, toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { SampleAnalyzer } from './analyzer';
import { createSampleTemplate, type SampleImportService } from './import';
import type { SamplesService } from './service';

export interface SamplesHandlerDeps extends Pick<
  ImportHandlerDeps,
  'chooseFile' | 'chooseTarget' | 'getLanguage'
> {
  samples: SamplesService;
  /** The published post of a target. */
  readPost: (targetId: string) => PublishedPost;
  importer: SampleImportService;
  analyzer: SampleAnalyzer;
  openExternal: (url: string) => Promise<void>;
  onChanged: () => void;
}

export function createSamplesHandlers(deps: SamplesHandlerDeps): IpcHandlers {
  const {
    samples,
    readPost,
    importer,
    analyzer,
    openExternal,
    onChanged,
    chooseFile,
    chooseTarget,
    getLanguage,
  } = deps;
  const change = <T>(run: () => T) =>
    toIpcResult(() => {
      const value = run();
      onChanged();
      return value;
    });
  return {
    'samples:fromPost': (_event, { targetId }) => toIpcResult(() => readPost(targetId)),
    'samples:list': () => toIpcResult(() => samples.list()),
    'samples:save': (_event, { input, merge }) => change(() => samples.save(input, merge)),
    'samples:analyze': (_event, post) => toIpcResultAsync(() => analyzer.analyze(post)),
    'samples:saveAnalysis': (_event, { id, analysis }) =>
      change(() => samples.saveAnalysis(id, analysis)),
    'samples:setFavorite': (_event, { id, favorite }) =>
      change(() => samples.setFavorite(id, favorite)),
    'samples:delete': (_event, { id }) => change(() => samples.delete(id)),
    'samples:openLink': (_event, { id }) =>
      toIpcResultAsync(async () => {
        const link = samples.list().find((sample) => sample.id === id)?.link ?? '';
        if (!isWebLink(link)) throw new CodedError('NOT_FOUND', 'The sample has no link');
        await openExternal(link);
      }),
    'samples:chooseFile': () =>
      toIpcResultAsync(async (): Promise<SampleImportCheck | null> => {
        const path = await chooseFile();
        return path === null ? null : importer.checkFile(path);
      }),
    'samples:import': (_event, { id }) => change(() => importer.run(id)),
    'samples:saveTemplate': () =>
      toIpcResultAsync(() =>
        saveAs(chooseTarget, 'samples-template.xlsx', () => createSampleTemplate(getLanguage())),
      ),
    'samples:saveReport': (_event, { id }) =>
      toIpcResultAsync(() =>
        saveAs(chooseTarget, 'samples-errors.xlsx', () => importer.report(id)),
      ),
  };
}
