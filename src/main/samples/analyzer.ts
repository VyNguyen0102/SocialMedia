import { parseAnalysis, type AnalyzeResult, type LabelName } from '../../shared/samples/analysis';
import { buildAnalysisPrompt } from '../../shared/samples/analysis-prompt';
import { SAMPLE_PLATFORMS, type SamplePlatform } from '../../shared/samples/types';
import type { UiLanguage } from '../../shared/settings/schema';
import { TEXT_MAX } from '../../shared/platforms/limits';
import { countCharacters } from '../../shared/posts/rules';
import { askForJson, type Generate } from '../ai/ask';
import { CodedError } from '../ipc/result';

export interface SampleAnalyzer {
  /** Asks the default text provider. Saves nothing. */
  analyze(post: { text: string; platform: SamplePlatform }): Promise<AnalyzeResult>;
}

export function createSampleAnalyzer({
  generate,
  getLanguage,
  describe,
}: {
  generate: Generate;
  getLanguage: () => UiLanguage;
  describe: (name: LabelName, value: string | null) => string;
}): SampleAnalyzer {
  return {
    async analyze({ text, platform }) {
      if (
        text.trim() === '' ||
        countCharacters(text) > TEXT_MAX.facebook ||
        !SAMPLE_PLATFORMS.includes(platform)
      ) {
        throw new CodedError('INVALID_SAMPLE', 'Nothing to analyze');
      }
      const prompt = buildAnalysisPrompt({ text, platform }, getLanguage(), describe);
      const result = await askForJson(generate, prompt, 'object', (answer) =>
        parseAnalysis(answer, text),
      );
      return result.ok ? { ok: true, ...result.value } : result;
    },
  };
}
