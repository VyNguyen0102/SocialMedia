import { resolve } from 'node:path';

const FLAG = '--user-data-dir=';

/** userData folder override for e2e tests, or undefined to keep the default. */
export function userDataOverride(
  argv: string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const path =
    argv.find((arg) => arg.startsWith(FLAG))?.slice(FLAG.length) || env['CTT_USER_DATA_DIR'];
  return path ? resolve(path) : undefined;
}
