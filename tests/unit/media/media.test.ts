import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { detectImageFormat } from '../../../src/main/media/image-format';
import { serveMedia } from '../../../src/main/media/protocol';
import {
  createMediaService,
  type MediaServiceDeps,
  type MediaUsageProvider,
} from '../../../src/main/media/service';
import { editedName, generatedName, matchesMedia } from '../../../src/shared/media/names';
import { mediaUrl, thumbUrl, type ImportResult } from '../../../src/shared/media/types';
import { useTempDb } from '../helpers/temp-db';

const { openDb, tempPath } = useTempDb();

function setup(deps: Partial<MediaServiceDeps> = {}) {
  const dbPath = tempPath();
  const db = openDb(dbPath);
  migrate(db, bundledMigrations);
  const dir = dirname(dbPath);
  const folder = join(dir, 'media');
  const logError = vi.fn();
  const media = createMediaService({ getDb: () => db, folder, logError, ...deps });
  const save = (name: string, data: Buffer | string) => {
    const path = join(dir, name);
    writeFileSync(path, data);
    return path;
  };
  /** All files in the library, without folders. */
  const files = () =>
    existsSync(folder)
      ? readdirSync(folder, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => entry.name)
      : [];
  return { db, dir, folder, logError, media, save, files };
}

const image = (width: number, height: number, color = '#c33') =>
  sharp({ create: { width, height, channels: 3, background: color } });
const added = (result: ImportResult) => {
  if (result.status === 'rejected') throw new Error(result.reason);
  return result.item;
};

/** A valid JPEG padded with bytes after its end marker. */
async function paddedJpeg(size: number): Promise<Buffer> {
  const jpeg = await image(20, 20).jpeg().toBuffer();
  return Buffer.concat([jpeg, Buffer.alloc(size - jpeg.length)]);
}

describe('import', () => {
  it('TC-1: copies the file, makes a thumbnail and reads the metadata', async () => {
    const t = setup();
    const data = await image(1600, 1200).png().toBuffer();
    const item = added(await t.media.importFile(t.save('beach.png', data)));
    const sha256 = createHash('sha256').update(data).digest('hex');
    expect(item).toMatchObject({
      ...{ filePath: `${sha256}.png`, sha256, originalName: 'beach.png', source: 'upload' },
      ...{ width: 1600, height: 1200, size: data.length, mime: 'image/png', kind: 'image' },
      ...{ duration: null, prompt: null, parentId: null },
    });
    expect(readFileSync(join(t.folder, item.filePath)).equals(data)).toBe(true);
    const thumb = await sharp(join(t.folder, 'thumbs', `${sha256}.webp`)).metadata();
    expect([thumb.format, thumb.width, thumb.height]).toEqual(['webp', 320, 240]);
    expect(t.files()).toHaveLength(2);
  });

  it('TC-2: the same bytes are stored once', async () => {
    const t = setup();
    const data = await image(10, 10).png().toBuffer();
    const first = added(await t.media.importFile(t.save('beach.png', data)));
    for (const name of ['beach.png', 'copy-of-beach.png']) {
      const again = await t.media.importFile(t.save(name, data));
      expect(again).toEqual({ name, status: 'duplicate', item: first });
    }
    expect(t.media.list()).toHaveLength(1);
    expect(t.files()).toHaveLength(2);
  });

  it('TC-3: rejects wrong files and leaves nothing behind', async () => {
    const t = setup();
    const jpeg = await image(300, 300).jpeg().toBuffer();
    const bmp = Buffer.concat([Buffer.from('BM'), Buffer.alloc(60)]);
    const limit = 30 * 1024 * 1024;
    for (const [name, data, reason] of [
      ['a.bmp', bmp, 'UNSUPPORTED_FORMAT'],
      ['b.jpg', await paddedJpeg(limit + 1), 'FILE_TOO_LARGE'],
      ['c.jpg', 'just some plain text', 'INVALID_IMAGE'],
      ['d.jpg', jpeg.subarray(0, jpeg.length / 2), 'INVALID_IMAGE'],
      ['e.png', '', 'INVALID_IMAGE'],
    ] as const) {
      const result = await t.media.importFile(t.save(name, Buffer.from(data)));
      expect(result).toEqual({ name, status: 'rejected', reason });
    }
    expect(await t.media.importFile(join(t.dir, 'missing.png'))).toMatchObject({
      reason: 'IMPORT_FAILED',
    });
    expect(t.media.list()).toEqual([]);
    expect(t.files()).toEqual([]);
    const largest = await t.media.importFile(t.save('max.jpg', await paddedJpeg(limit)));
    expect(largest.status).toBe('added');
  });

  it('TC-11: uses the EXIF orientation, never enlarges, and trusts the content', async () => {
    const t = setup();
    const photo = await image(4000, 3000).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const frames = await Promise.all(
      ['#c00', '#0c0', '#00c'].map((color) => image(300, 150, color).png().toBuffer()),
    );
    const gif = await sharp(frames, { join: { animated: true } })
      .gif()
      .toBuffer();
    for (const [name, data, extension, size, thumbSize] of [
      ['photo.png', photo, 'jpg', [3000, 4000], [240, 320]],
      ['small.png', await image(200, 100).png().toBuffer(), 'png', [200, 100], [200, 100]],
      ['anim.gif', gif, 'gif', [300, 150], [300, 150]],
    ] as const) {
      const item = added(await t.media.importFile(t.save(name, data)));
      expect(item.filePath).toBe(`${item.sha256}.${extension}`);
      expect([item.width, item.height], name).toEqual(size);
      const thumb = await sharp(join(t.folder, 'thumbs', `${item.sha256}.webp`)).metadata();
      expect([thumb.width, thumb.height], name).toEqual(thumbSize);
      expect(thumb.pages ?? 1).toBe(1);
    }
  });

  it('TC-14: cleans up after failures and handles equal imports at once', async () => {
    const data = await image(10, 10).png().toBuffer();
    const noThumb = setup({ createThumbnail: () => Promise.reject(new Error('no')) });
    expect((await noThumb.media.importFile(noThumb.save('a.png', data))).status).toBe('rejected');
    expect(noThumb.files()).toEqual([]);

    const t = setup();
    t.db.exec(`CREATE TRIGGER fail BEFORE INSERT ON media BEGIN SELECT RAISE(ABORT, 'no'); END`);
    const path = t.save('a.png', data);
    expect(await t.media.importFile(path)).toMatchObject({ reason: 'IMPORT_FAILED' });
    expect(t.files()).toEqual([]);
    t.db.exec('DROP TRIGGER fail');

    const both = await Promise.all([t.media.importFile(path), t.media.importFile(path)]);
    expect(both.map((result) => result.status)).toEqual(['added', 'duplicate']);
    expect(both.map((result) => added(result).id)).toEqual(Array(2).fill(t.media.list()[0]?.id));
    expect(t.files()).toHaveLength(2);
  });

  it('knows image formats by their first bytes', () => {
    const detect = (text: string) =>
      detectImageFormat(Buffer.from(text.padEnd(16, '\0'), 'latin1'));
    expect(detect('GIF89a')).toBe('gif');
    expect(detect('RIFF1234WEBP')).toBe('webp');
    expect(detect('RIFF1234WAVE')).toBeNull();
    expect(detect('II*')).toBe('other');
    expect(detect('\0\0\0\x18ftypheic')).toBe('other');
    expect(detect('BMW is a car company')).toBeNull();
  });
});

describe('delete', () => {
  async function withItem(usage: ReturnType<MediaUsageProvider['getUsage']>) {
    const t = setup();
    const data = await image(10, 10).png().toBuffer();
    const item = added(await t.media.importFile(t.save('a.png', data)));
    const release = vi.fn(() => expect(t.db.inTransaction).toBe(true));
    t.media.setUsageProvider({ getUsage: () => usage, release });
    return { ...t, item, release };
  }

  it('TC-4: unfinished posts block it', async () => {
    const usages = [{ postTitle: 'Sale', accountName: 'Shop', status: 'scheduled' }];
    const t = await withItem({ blocking: usages, drafts: [] });
    expect(await t.media.delete(t.item.id, true)).toEqual({ status: 'blocked', usages });
    expect(t.release).not.toHaveBeenCalled();
    expect(t.media.list()).toHaveLength(1);
    expect(t.files()).toHaveLength(2);
  });

  it('TC-7: drafts need a confirmation', async () => {
    const t = await withItem({ blocking: [], drafts: ['One', 'Two'] });
    const asked = await t.media.delete(t.item.id, false);
    expect(asked).toEqual({ status: 'needs_confirm', drafts: ['One', 'Two'], samples: [] });
    expect(t.files()).toHaveLength(2);
    expect(await t.media.delete(t.item.id, true)).toEqual({ status: 'deleted' });
    expect(t.release.mock.calls).toEqual([[t.item]]);
    expect(t.files()).toEqual([]);
    expect(t.media.list()).toEqual([]);
  });

  it('TC-9: an edited copy stays without its parent', async () => {
    const t = setup();
    const parent = added(
      await t.media.importFile(t.save('a.png', await image(10, 10).png().toBuffer())),
    );
    const child = added(
      await t.media.importData(await image(5, 5).png().toBuffer(), 'a (Square).png', {
        source: 'edited',
        parentId: parent.id,
      }),
    );
    expect(child).toMatchObject({ parentId: parent.id, source: 'edited' });
    await t.media.delete(parent.id, false);
    expect(t.media.list()).toEqual([{ ...child, parentId: null }]);
    expect(t.files()).toHaveLength(2);
  });
});

describe('names', () => {
  const find = (names: string[], query: string) =>
    names.filter((originalName) =>
      matchesMedia(
        { originalName, kind: 'image', source: 'upload' },
        { query, kind: 'all', source: 'all' },
      ),
    );

  it('TC-10: search ignores accents and case, but not spaces', () => {
    const names = ['Cà Phê.jpg', 'Café.jpg', 'Đà Lạt.png', 'tea.png'];
    expect(find(names, 'ca phe')).toEqual(['Cà Phê.jpg']);
    expect(find(names, 'CA PHÊ')).toEqual(['Cà Phê.jpg']);
    expect(find(names, 'cafe')).toEqual(['Café.jpg']);
    expect(find(names, 'da lat')).toEqual(['Đà Lạt.png']);
    expect(find(names, '%')).toEqual([]);
  });

  it('TC-5: kind, source and text are combined', () => {
    const item = { originalName: 'Cát.png', kind: 'image', source: 'generated' } as const;
    expect(matchesMedia(item, { query: 'cat', kind: 'all', source: 'generated' })).toBe(true);
    expect(matchesMedia(item, { query: 'cat', kind: 'all', source: 'upload' })).toBe(false);
    expect(matchesMedia(item, { query: 'cat', kind: 'video', source: 'all' })).toBe(false);
  });

  it('TC-16: names of generated and edited files', () => {
    expect(generatedName('A cat on a sofa, warm light', 'png')).toBe(
      'a-cat-on-a-sofa-warm-light.png',
    );
    expect(generatedName('!!!', 'png')).toBe('image.png');
    expect(editedName('beach.jpg', 'Instagram 4:5', 'jpg')).toBe('beach (Instagram 4:5).jpg');
  });
});

it('TC-15: media:// serves only files of the library', async () => {
  const t = setup();
  const data = await image(10, 10).png().toBuffer();
  const item = added(await t.media.importFile(t.save('a.png', data)));
  const file = await serveMedia(t.folder, mediaUrl(item));
  expect([file.status, file.headers.get('Content-Type')]).toEqual([200, 'image/png']);
  expect(Buffer.from(await file.arrayBuffer()).equals(data)).toBe(true);
  expect((await serveMedia(t.folder, thumbUrl(item.sha256))).status).toBe(200);

  const other = 'a'.repeat(64);
  expect((await serveMedia(t.folder, `media://thumb/${other}`)).status).toBe(404);
  mkdirSync(join(t.folder, 'thumbs'), { recursive: true });
  symlinkSync(join(t.dir, 'app.db'), join(t.folder, `${other}.png`));
  for (const url of [
    'media://file/../app.db',
    'media://file/%2e%2e%2fapp.db',
    'media://file//etc/passwd',
    `media://file/${other}.png`,
    `media://thumb/${item.sha256}.png`,
  ]) {
    const response = await serveMedia(t.folder, url);
    expect([response.status, await response.text()], url).toEqual([403, '']);
  }
});
