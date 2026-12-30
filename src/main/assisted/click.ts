import { findScript, type Page } from './page';
import type { SelectorKey, Selectors } from './selectors';

/** The automation tried to click something that only the user may click. */
export class AssistedGuardError extends Error {}

const ALLOWED: readonly string[] = ['composerTrigger', 'photoVideoButton'] satisfies SelectorKey[];

/**
 * The only place that clicks on the website. The user publishes, never the app:
 * other keys are refused, and so is an element that is the Post button.
 */
export async function click(page: Page, selectors: Selectors, key: string): Promise<void> {
  if (!ALLOWED.includes(key)) throw new AssistedGuardError(`Not allowed to click ${key}`);
  const forbidden = selectors.postButton.map(({ css }) => css);
  const clicked = await page.evaluate(`((element, forbidden) => {
    if (!element) return 'missing';
    const isForbidden = (css) => {
      try {
        return Boolean(element.closest(css));
      } catch {
        return true;
      }
    };
    if (element.type === 'submit' || forbidden.some(isForbidden)) return 'forbidden';
    element.click();
    return 'clicked';
  })(${findScript(selectors[key as SelectorKey])}[0], ${JSON.stringify(forbidden)})`);
  if (clicked === 'forbidden') throw new AssistedGuardError(`${key} is the Post button`);
}
