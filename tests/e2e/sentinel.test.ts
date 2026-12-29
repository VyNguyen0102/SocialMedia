// Collection sentinel: Playwright must only collect tests/e2e/**/*.spec.ts.
// If this file is ever collected, the runner config is wrong and the run fails.
import { test } from '@playwright/test';

test('sentinel', () => {
  throw new Error('sentinel must not be collected');
});
