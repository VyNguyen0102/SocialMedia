import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, expect, it } from 'vitest';
import { createImageCropper } from '../../../src/main/media/crop';
import { createMediaService } from '../../../src/main/media/service';
import {
  centeredRegion,
  clampRegion,
  CROP_PRESETS,
  isUpscaled,
} from '../../../src/shared/media/crop';
import { prepare } from '../helpers/ai';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();
const root = mkdtempSync(join(tmpdir(), 'smm-crop-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const blank = (width: number, height: number, background: object = { r: 200, g: 30, b: 30 }) =>
  sharp({ create: { width, height, channels: 4, background: { alpha: 1, ...background } } });

function setup() {
  const folder = mkdtempSync(join(root, 'lib-'));
  const media = createMediaService({ ...prepare(openDb()), folder });
  const cropper = createImageCropper(media, folder);
  const add = async (data: Buffer) => {
    const result = await media.importData(data, 'photo', { source: 'upload' });
    if (result.status === 'rejected') throw new Error(result.reason);
    return result.item;
  };
  const crop = async (request: Parameters<typeof cropper.crop>[0]) => {
    const result = await cropper.crop(request);
    if (result.status === 'rejected') throw new Error(result.reason);
    const data = readFileSync(join(folder, result.item.filePath));
    return { ...result, meta: await sharp(data).metadata() };
  };
  return { media, cropper, add, crop };
}

it('TC-1, 6, 7: presets give exact sizes and new items', async () => {
  const { media, add, crop } = setup();
  const source = await add(await blank(3000, 2000).jpeg().toBuffer());
  const preset = CROP_PRESETS[1];
  if (!preset) throw new Error('No preset');
  const request = { id: source.id, presetId: preset.id, region: centeredRegion(source, preset) };
  const { item, meta, status } = await crop(request);
  expect(status).toBe('added');
  expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1080, 1350]);
  expect(item).toMatchObject({ source: 'edited', parentId: source.id, width: 1080, height: 1350 });
  expect(media.get(source.id)).toEqual(source);
  expect(await crop(request)).toMatchObject({ status: 'duplicate', item: { id: item.id } });
  await media.delete(source.id, false);
  expect(media.get(item.id).parentId).toBeNull();
});

it('TC-2, 3: free crops use the image as it is shown', async () => {
  const { add, crop } = setup();
  const plain = await add(await blank(1200, 800).png().toBuffer());
  const region = { x: 100.4, y: 50.6, width: 500.4, height: 299.6 };
  const free = await crop({ id: plain.id, presetId: null, region });
  expect([free.meta.width, free.meta.height, free.meta.format]).toEqual([500, 300, 'png']);

  const turned = await blank(400, 300).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const photo = await add(turned);
  expect([photo.width, photo.height]).toEqual([300, 400]);
  const top = { x: 0, y: 0, width: 300, height: 200 };
  const { meta } = await crop({ id: photo.id, presetId: null, region: top });
  expect([meta.width, meta.height, meta.orientation]).toEqual([300, 200, undefined]);
});

it('TC-4, 5: keeps the format and transparency; one frame of animations', async () => {
  const { cropper, add, crop } = setup();
  const region = { x: 0, y: 0, width: 5, height: 5 };
  const clear = { r: 0, g: 0, b: 0, alpha: 0.5 };
  const webp = await add(await blank(10, 10, clear).webp().toBuffer());
  expect((await crop({ id: webp.id, presetId: null, region })).meta).toMatchObject({
    ...{ format: 'webp', hasAlpha: true },
  });
  const frames = [
    await blank(10, 10).png().toBuffer(),
    await blank(10, 10, clear).png().toBuffer(),
  ];
  const gif = await add(
    await sharp(frames, { join: { animated: true } })
      .gif()
      .toBuffer(),
  );
  expect(await cropper.isAnimated(gif.id)).toBe(true);
  expect(await cropper.isAnimated(webp.id)).toBe(false);
  const { meta } = await crop({ id: gif.id, presetId: null, region });
  expect([meta.format, meta.pages ?? 1]).toEqual(['png', 1]);
});

it('TC-8: rejects regions outside the image', async () => {
  const { media, cropper, add } = setup();
  const { id } = await add(await blank(10, 10).png().toBuffer());
  for (const region of [
    { x: 0, y: 0, width: 0.4, height: 5 },
    { x: 20, y: 0, width: 5, height: 5 },
    { x: NaN, y: 0, width: 5, height: 5 },
  ]) {
    await expect(cropper.crop({ id, presetId: null, region })).rejects.toMatchObject({
      code: 'INVALID_CROP',
    });
  }
  expect(media.list()).toHaveLength(1);
});

it('TC-9: warns when the region is smaller than the preset', () => {
  const target = { width: 1080, height: 1080 };
  expect(isUpscaled({ width: 1079.6, height: 1080 }, target)).toBe(false);
  expect(isUpscaled({ width: 1079, height: 1080 }, target)).toBe(true);
  const image = { width: 100, height: 50 };
  expect(clampRegion({ x: -5, y: 10, width: 50, height: 100 }, image)).toEqual({
    ...{ x: 0, y: 10, width: 45, height: 40 },
  });
});
