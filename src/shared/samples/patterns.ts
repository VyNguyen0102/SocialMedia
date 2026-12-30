import { MAIN_LABELS } from './analysis';
import type { Rating } from './result';
import type { Sample } from './types';

export type MainLabels = Partial<Record<(typeof MAIN_LABELS)[number], string>>;

export interface Pattern {
  labels: MainLabels;
  wins: number;
  /** Posts with these labels and a result. */
  count: number;
}

export const PATTERN_MIN_POSTS = 3;
const PATTERNS_MAX = 10;

/** Pulls small groups to the middle, so 3 of 3 does not beat 19 of 20. */
const score = ({ wins, count }: Pattern): number => (wins + 1) / (count + 2);

/** Main labels, alone and together, by how often their posts win. */
export function winningPatterns(
  samples: Sample[],
  ratings: ReadonlyMap<string, Rating>,
): { patterns: Pattern[]; total: { wins: number; count: number } } {
  const groups = new Map<string, Pattern>();
  const total = { wins: 0, count: 0 };
  for (const { id, analysis } of samples) {
    const result = ratings.get(id)?.result ?? null;
    const known = MAIN_LABELS.filter((name) => analysis.labels[name] !== undefined);
    if (result === null || known.length === 0) continue;
    const win = result === 'win' ? 1 : 0;
    total.wins += win;
    total.count += 1;
    // Every choice of the known labels, except for none.
    for (let choice = 1; choice < 2 ** known.length; choice++) {
      const labels = Object.fromEntries(
        known
          .filter((_, index) => (choice >> index) % 2 === 1)
          .map((name) => [name, analysis.labels[name]]),
      ) as MainLabels;
      const key = JSON.stringify(labels);
      const group = groups.get(key) ?? { labels, wins: 0, count: 0 };
      groups.set(key, { labels, wins: group.wins + win, count: group.count + 1 });
    }
  }
  const patterns = [...groups.values()]
    .filter(({ wins, count }) => wins > 0 && count >= PATTERN_MIN_POSTS)
    .sort((a, b) => score(b) - score(a) || b.count - a.count)
    .slice(0, PATTERNS_MAX);
  return { patterns, total };
}
