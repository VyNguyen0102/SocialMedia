import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {},
  preload: {
    build: {
      // Sandboxed preload: bundle everything except 'electron' itself.
      externalizeDeps: false,
      rollupOptions: {
        external: ['electron'],
        output: { format: 'cjs' },
      },
    },
  },
  renderer: {
    plugins: [react()],
  },
});
