import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    ssr: 'scripts/collect-probe.ts',
    outDir: 'test-results/probe',
    target: 'node22',
    rollupOptions: {
      external: ['electron'],
      output: { entryFileNames: 'collect-probe.mjs', format: 'es' },
    },
  },
});
