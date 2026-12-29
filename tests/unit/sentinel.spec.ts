// Collection sentinel: Vitest must only collect tests/unit/**/*.test.ts.
// If this file is ever collected, the runner config is wrong and the run fails.
import { test } from 'vitest';

test('sentinel', () => {
  throw new Error('sentinel must not be collected');
});
