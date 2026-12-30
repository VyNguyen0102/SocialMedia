import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { app, session, webContents } from 'electron';
import type { PartitionCleaner } from './deletion';

const PATTERN = /^persist:(acct-[0-9a-f-]{36})$/;

/** Checks the value first: the result is deleted recursively. */
function folderOf(partition: string): string {
  const name = PATTERN.exec(partition)?.[1];
  if (!name) throw new Error('not an account partition');
  return join(app.getPath('userData'), 'Partitions', name);
}

async function removeFolder(partition: string): Promise<void> {
  await rm(folderOf(partition), { recursive: true, force: true, maxRetries: 3 });
}

export const partitionCleaner: PartitionCleaner = {
  removeFolder,
  async clear(partition) {
    folderOf(partition);
    const target = session.fromPartition(partition);
    for (const contents of webContents.getAllWebContents()) {
      if (contents.session === target) contents.close();
    }
    await target.clearStorageData();
    await target.clearCache();
    await target.cookies.flushStore();
    await removeFolder(partition);
  },
};
