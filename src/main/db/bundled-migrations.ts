/// <reference types="vite/types/importMeta.d.ts" />
import { migrationFromFile, type Migration } from './migrate';

// Bundled into the main JS, so no .sql file is read from disk at runtime.
const files = import.meta.glob<string>('./migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const bundledMigrations: Migration[] = Object.entries(files).map(([path, sql]) =>
  migrationFromFile(path.slice(path.lastIndexOf('/') + 1), sql),
);
