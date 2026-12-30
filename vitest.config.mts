import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    // Encryption and large files are slow on a busy computer.
    testTimeout: 30_000,
  },
});
