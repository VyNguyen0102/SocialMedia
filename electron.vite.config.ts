import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // The bridge is a program of its own, started by AI apps.
        input: { index: 'src/main/index.ts', 'mcp-bridge': 'src/main/mcp/bridge.ts' },
      },
    },
  },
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
