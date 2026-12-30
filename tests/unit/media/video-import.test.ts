import { mkdirSync, readdirSync, readFileSync, truncateSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { serveMedia } from '../../../src/main/media/protocol';
import { createMediaService } from '../../../src/main/media/service';
import { readProbe, unpackedPath, type ProbeOutput } from '../../../src/main/media/video';
import { mediaUrl, posterUrl } from '../../../src/shared/media/types';
import { useTempDb } from '../helpers/temp-db';
import { makeVideo } from '../helpers/video';

const { openDb, tempPath } = useTempDb();

function setup() {
  const dbPath = tempPath();
  const db = openDb(dbPath);
  migrate(db, bundledMigrations);
  const input = join(dirname(dbPath), 'input');
  mkdirSync(input);
  const folder = join(dirname(dbPath), 'media');
  const media = createMediaService({ getDb: () => db, folder });
  const files = () =>
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        join(entry.parentPath, entry.name)
          .slice(folder.length + 1)
          .replaceAll('\\', '/'),
      )
      .sort();
  return { media, folder, files, path: (name: string) => join(input, name) };
}

describe('importing videos', () => {
  it('TC-31: stores the file, a poster and its details once', async () => {
    const t = setup();
    const path = makeVideo(t.path('Clip.mp4'), { size: '90x160' });
    const result = await t.media.importFile(path);
    if (result.status !== 'added') throw new Error(JSON.stringify(result));
    const { item } = result;
    expect(item).toMatchObject({
      ...{ kind: 'video', mime: 'video/mp4', width: 90, height: 160, originalName: 'Clip.mp4' },
      ...{ videoCodec: 'h264', audioCodec: 'aac', fps: 10, rotation: 0, size: statSync(path).size },
      posterPath: `posters/${item.sha256}.jpg`,
    });
    expect(item.duration).toBeCloseTo(2, 1);
    const stored = [`${item.sha256}.mp4`, item.posterPath, `thumbs/${item.sha256}.webp`];
    expect(t.files()).toEqual([...stored].sort());
    const poster = await sharp(join(t.folder, item.posterPath ?? '')).metadata();
    expect(poster).toMatchObject({ width: 90, height: 160 });

    expect(await t.media.importFile(path)).toMatchObject({
      ...{ status: 'duplicate', item: { id: item.id } },
    });
    expect(t.files()).toHaveLength(3);
    expect(await t.media.delete(item.id, true)).toEqual({ status: 'deleted' });
    expect(t.files()).toEqual([]);
  });

  it('TC-3: refused files leave nothing behind', async () => {
    const t = setup();
    const avi = makeVideo(t.path('real.avi'));
    const renamed = makeVideo(t.path('renamed.mp4'), { args: ['-f', 'avi'] });
    const mkv = makeVideo(t.path('renamed.webm'), { args: ['-f', 'matroska'] });
    const cut = makeVideo(t.path('cut.mp4'));
    truncateSync(cut, Math.floor(statSync(cut).size / 2));
    const sound = makeVideo(t.path('sound.mp4'), { args: ['-vn'] });
    for (const [path, reason] of [
      ...[[avi, 'UNSUPPORTED_FORMAT'] as const, [renamed, 'UNSUPPORTED_FORMAT'] as const],
      ...[[mkv, 'UNSUPPORTED_FORMAT'] as const, [cut, 'INVALID_VIDEO'] as const],
      [sound, 'INVALID_VIDEO'] as const,
    ]) {
      expect(await t.media.importFile(path)).toMatchObject({ status: 'rejected', reason });
    }
    expect(t.media.list()).toEqual([]);
    expect(t.files()).toEqual([]);
  });

  it('reads mov and webm, whatever the name says', async () => {
    const t = setup();
    const mov = makeVideo(t.path('a.mp4'), { args: ['-f', 'mov'] });
    const webm = makeVideo(t.path('b.mov'), { seconds: 0.5, args: ['-f', 'webm'] });
    expect(await t.media.importFile(mov)).toMatchObject({ item: { mime: 'video/quicktime' } });
    expect(await t.media.importFile(webm)).toMatchObject({
      item: { mime: 'video/webm', videoCodec: 'vp9', audioCodec: 'opus' },
    });
  });

  it('TC-30: a turned phone clip is stored as it is shown', async () => {
    const t = setup();
    const flat = makeVideo(t.path('flat.mp4'), { size: '160x90' });
    const turned = t.path('turned.mp4');
    const { execFileSync } = await import('node:child_process');
    const { default: ffmpeg } = await import('ffmpeg-static');
    execFileSync(ffmpeg ?? '', [
      ...['-v', 'error', '-display_rotation', '90', '-i', flat, '-c', 'copy', turned],
    ]);
    const result = await t.media.importFile(turned);
    expect(result).toMatchObject({ item: { width: 90, height: 160 } });
    if (result.status !== 'added') throw new Error();
    const poster = await sharp(join(t.folder, result.item.posterPath ?? '')).metadata();
    expect(poster).toMatchObject({ width: 90, height: 160 });
  });
});

it('TC-30: rotation and pixel shape', () => {
  const size = (stream: object) => {
    const output: ProbeOutput = {
      format: { format_name: 'mov,mp4', duration: '3', tags: { major_brand: 'isom' } },
      streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, ...stream }],
    };
    const info = readProbe(output, Buffer.alloc(0));
    return info && info !== 'other' ? [info.width, info.height] : info;
  };
  expect(size({ tags: { rotate: '90' } })).toEqual([1080, 1920]);
  expect(size({ side_data_list: [{ rotation: -90 }] })).toEqual([1080, 1920]);
  expect(size({ width: 1440, sample_aspect_ratio: '4:3' })).toEqual([1920, 1080]);
  expect(size({ sample_aspect_ratio: '0:1' })).toEqual([1920, 1080]);
});

it('finds the programs outside the archive of the packaged app', () => {
  expect(unpackedPath('/A/app.asar/node_modules/f/ffmpeg')).toBe(
    '/A/app.asar.unpacked/node_modules/f/ffmpeg',
  );
});

it('serves parts of a video, so the player can jump', async () => {
  const t = setup();
  const result = await t.media.importFile(makeVideo(t.path('a.mp4')));
  if (result.status !== 'added') throw new Error();
  const { item } = result;
  const data = readFileSync(join(t.folder, item.filePath));
  const get = (range: string | null) => serveMedia(t.folder, mediaUrl(item), range);

  const whole = await get(null);
  expect([whole.status, whole.headers.get('Content-Type')]).toEqual([200, 'video/mp4']);
  expect(Buffer.from(await whole.arrayBuffer()).equals(data)).toBe(true);
  const part = await get('bytes=10-19');
  expect(part.status).toBe(206);
  expect(part.headers.get('Content-Range')).toBe(`bytes 10-19/${data.length}`);
  expect(Buffer.from(await part.arrayBuffer())).toEqual(data.subarray(10, 20));
  expect((await get(`bytes=${data.length}-`)).status).toBe(416);
  expect((await serveMedia(t.folder, posterUrl(item.sha256))).status).toBe(200);
});
