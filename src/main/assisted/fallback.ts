import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';

export interface FallbackFile {
  /** 01.jpg, 02.png: in the order of the post. */
  name: string;
  path: string;
}

export function orderedFiles(paths: string[]): FallbackFile[] {
  return paths.map((path, index) => ({
    name: `${String(index + 1).padStart(2, '0')}${extname(path)}`,
    path,
  }));
}

/** Folders with a post's files, from which the user attaches them by hand. */
export function createFallbackFolders(root: string) {
  const folderOf = (targetId: string): string => join(root, targetId);
  const remove = (targetId: string): Promise<void> =>
    rm(folderOf(targetId), { recursive: true, force: true });
  return {
    /** Returns the path of the folder. */
    async create(targetId: string, files: FallbackFile[]): Promise<string> {
      await remove(targetId);
      const folder = folderOf(targetId);
      await mkdir(folder, { recursive: true });
      for (const { name, path } of files) await copyFile(path, join(folder, name));
      return folder;
    },
    remove,
    /** Removes what an earlier run left behind, but only for known targets. */
    async cleanUp(isOurs: (targetId: string) => boolean): Promise<void> {
      const names = await readdir(root).catch(() => []);
      await Promise.all(names.filter(isOurs).map(remove));
    },
  };
}

export type FallbackFolders = ReturnType<typeof createFallbackFolders>;
