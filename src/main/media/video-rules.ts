import { readFileSync } from 'node:fs';
import { parseVideoRules, type VideoRule } from '../../shared/media/video-rules';
import bundled from './video-rules.json';

/** The rules of the platforms, or those of a test. */
export function loadVideoRules(testFile?: string): VideoRule[] {
  return parseVideoRules(testFile ? JSON.parse(readFileSync(testFile, 'utf8')) : bundled);
}
