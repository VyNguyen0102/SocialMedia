import type { AiTestResult } from '../../shared/ai/types';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { PostWriter } from './post-writer';
import type { AiProviderConfig, AiRegistry } from './registry';

export function createAiHandlers(
  registry: AiRegistry,
  test: (config: AiProviderConfig) => Promise<AiTestResult>,
  writer: PostWriter,
  onChanged: () => void,
  onPostsChanged: () => void,
): IpcHandlers {
  const change = <T>(run: () => T) =>
    toIpcResult(() => {
      const value = run();
      onChanged();
      return value;
    });
  return {
    'ai:list': (_event, { kind }) => toIpcResult(() => registry.list(kind)),
    'ai:save': (_event, input) => change(() => registry.save(input)),
    'ai:delete': (_event, { id }) => change(() => registry.delete(id)),
    'ai:setDefault': (_event, { id }) => change(() => registry.setDefault(id)),
    'ai:writePosts': (_event, input) =>
      toIpcResultAsync(async () => {
        const result = await writer.writePosts(input);
        if (result.ok) onPostsChanged();
        return result;
      }),
    'ai:writeVariation': (_event, { text, accountId }) =>
      toIpcResultAsync(() => writer.writeVariation(text, accountId)),
    'ai:test': (_event, input) => toIpcResultAsync(() => test(registry.toConfig(input))),
  };
}
