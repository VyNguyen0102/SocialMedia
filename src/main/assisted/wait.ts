import { findScript, type Page } from './page';
import type { Candidate } from './selectors';

export interface WaitOptions {
  timeoutMs: number;
  /** Throws if the flow has to stop. */
  check: () => void;
}

const STEP_MS = 100;

/** Asks until the answer is true; false when the time is up. */
export async function waitUntil(
  ask: () => Promise<boolean>,
  { timeoutMs, check }: WaitOptions,
): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    check();
    // Fails while the page is loading; then it is asked again.
    if (await ask().catch(() => false)) return true;
    if (Date.now() >= end) return false;
    await new Promise((done) => setTimeout(done, STEP_MS));
  }
}

export function waitForElements(
  page: Page,
  candidates: Candidate[],
  options: WaitOptions,
  count = 1,
): Promise<boolean> {
  return waitUntil(
    async () => Number(await page.evaluate(`${findScript(candidates)}.length`)) >= count,
    options,
  );
}
