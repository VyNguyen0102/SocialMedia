import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { makeVideo } from '../unit/helpers/video';
import { startFakeAi } from './helpers/fake-ai';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { seedAccounts } from './helpers/seed';

let userData: string;
let app: ElectronApplication;
let ai: Awaited<ReturnType<typeof startFakeAi>>;

test.beforeEach(async () => {
  userData = createTempUserData();
  seedAccounts(userData, [{ name: 'Shop A' }, { name: 'Shop B' }]);
  ai = await startFakeAi(readFileSync(makeVideo(join(userData, 'made.mp4'))));
});

test.afterEach(async () => {
  await app.close();
  ai.stop();
  removeTempUserData(userData);
});

async function open(): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], {
    ...{ SMM_TEST_NO_AUTO_CHECK: '1', SMM_JOBS_TICK_MS: '300' },
  });
  return app.firstWindow();
}

async function addProvider(
  page: Page,
  kind: string,
  type: string,
  values: { model: string; path?: string },
): Promise<void> {
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'AI', exact: true }).click();
  const region = page.getByRole('region', { name: kind });
  await region.getByRole('button', { name: 'Add provider' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type').selectOption({ label: type });
  await dialog.getByLabel('Name').fill(`My ${kind}`);
  await dialog.getByLabel('Base URL').fill(`${ai.base}${values.path ?? ''}`);
  await dialog.getByLabel('Model').fill(values.model);
  await dialog.getByLabel('API key').fill('test-key-7890');
  if (kind === 'Text') {
    await dialog.getByRole('button', { name: 'Test connection' }).click();
    await expect(dialog.getByRole('status')).toContainText('m1');
  }
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(region).toContainText('****7890');
}

test('SOC-16, 17, 18: writes posts and a text for each account', async () => {
  const page = await open();
  await page.getByRole('link', { name: 'Posts' }).click();
  await expect(page.getByRole('button', { name: 'Generate with AI' })).toBeDisabled();
  await page.getByRole('link', { name: 'Set up an LLM provider' }).click();
  await addProvider(page, 'Text', 'OpenAI', { model: 'm1', path: '/v1' });
  await takeScreenshot(page, 'SOC-16-providers');

  ai.state.text = () => 'Sorry, I cannot';
  await page.getByRole('link', { name: 'Posts' }).click();
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Topic').fill('Iced coffee');
  await dialog.getByLabel('Number of posts').fill('2');
  await dialog.getByRole('checkbox', { name: 'Shop A' }).check();
  await dialog.getByRole('checkbox', { name: 'Shop B' }).check();
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('No drafts were created');
  await expect(dialog.getByLabel("Provider's answer")).toHaveValue('Sorry, I cannot');
  ai.state.text = () => '```json\n["First iced post", "Second iced post"]\n```';
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText('2 drafts created')).toBeVisible();

  ai.state.text = (prompt) => (prompt.includes('Shop B') ? 'Text for B' : 'Text for A');
  await page.getByRole('link', { name: /First iced post/ }).click();
  await page.getByRole('button', { name: 'Generate variations with AI' }).click();
  await page.getByRole('tab', { name: 'Shop B' }).click();
  await expect(page.getByLabel('Text', { exact: true })).toHaveValue('Text for B');
  await takeScreenshot(page, 'SOC-18-variations');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('link', { name: /First iced post/ }).click();
  await page.getByRole('tab', { name: 'Shop A' }).click();
  await expect(page.getByLabel('Text', { exact: true })).toHaveValue('Text for A');
});

test('SOC-21, 22, 23: generates, picks and crops images', async () => {
  const page = await open();
  await addProvider(page, 'Images', 'OpenAI Images', { model: 'image-1' });
  await page.getByRole('link', { name: 'Posts' }).click();
  await page.getByRole('link', { name: 'New post' }).click();
  await page.getByLabel('Text', { exact: true }).fill('Iced latte promo');
  await page.getByRole('button', { name: 'Generate image' }).click();
  const dialog = page.getByRole('dialog');
  const prompt = dialog.getByLabel('Prompt');
  await expect(prompt).toHaveValue('Photo for a social post about: Iced latte promo. Style: ');
  await dialog.getByRole('textbox', { name: 'Style' }).fill('warm');
  await expect(prompt).toHaveValue(/Style: warm$/);
  await prompt.fill('My own prompt');
  await dialog.getByLabel('Count').selectOption('4');

  ai.state.failImages = true;
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Prompt refused');
  ai.state.failImages = false;
  await dialog.getByRole('button', { name: /Generate|Regenerate/ }).click();
  await expect(dialog.getByRole('button', { name: /^Image \d/ })).toHaveCount(4);
  await dialog.getByRole('button', { name: 'Image 2' }).click();
  await dialog.getByRole('button', { name: 'Image 3' }).click();
  await takeScreenshot(page, 'SOC-22-generated');
  await dialog.getByRole('button', { name: 'Attach selected' }).click();
  const attached = page.locator('.post-media li');
  await expect(attached).toHaveCount(2);

  await attached.first().getByRole('button', { name: /^Crop/ }).click();
  await dialog.getByLabel('Size').selectOption({ label: 'Facebook · portrait (1080×1350)' });
  await expect(dialog.getByTestId('crop-size')).toHaveText('819×1024');
  await expect(dialog.getByText('Image will be upscaled')).toBeVisible();
  // The library's style sheet has to be loaded, or the box is not placed over the image.
  const box = await dialog.locator('.ReactCrop__crop-selection').boundingBox();
  expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(0.8, 1);
  await takeScreenshot(page, 'SOC-23-crop');
  await dialog.getByRole('button', { name: 'Save as new image' }).click();
  await expect(dialog).toBeHidden();
  await expect(attached).toHaveCount(2);
  await page.getByRole('button', { name: 'Save draft' }).click();

  await page.getByRole('link', { name: 'Media' }).click();
  const cards = page.locator('.media-grid li');
  await expect(cards).toHaveCount(3);
  await cards.filter({ hasText: '1080×1350' }).click();
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details).toContainText('Edited');
  await details.getByRole('button', { name: 'Crop' }).click();
  await dialog.getByLabel('Size').selectOption('free');
  await expect(dialog.getByTestId('crop-size')).toHaveText('1080×1350');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('SOC-25, 26: makes a video in the background and adds it to the post', async () => {
  const page = await open();
  await addProvider(page, 'Video', 'Replicate', { model: 'owner/video' });
  await page.getByRole('link', { name: 'Posts' }).click();
  await page.getByRole('link', { name: 'New post' }).click();
  await expect(page.getByRole('button', { name: 'Generate video' })).toBeDisabled();
  await page.getByLabel('Text', { exact: true }).fill('Iced latte promo');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('link', { name: /Iced latte promo/ }).click();
  await page.getByRole('button', { name: 'Generate video' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Prompt')).toHaveValue(/Iced latte promo/);
  await dialog.getByLabel('Duration').selectOption({ label: '5 seconds' });
  await takeScreenshot(page, 'SOC-26-dialog');
  await dialog.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('The video is being made')).toBeVisible();
  await page.getByLabel('Text', { exact: true }).fill('Changed meanwhile');

  // The editor stays open: the finished video appears in it.
  ai.state.prediction = { status: 'succeeded', output: `${ai.base}/result.mp4` };
  await expect(page.locator('.post-media li')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByLabel('Text', { exact: true })).toHaveValue('Changed meanwhile');
  const sent = ai.requests.find(({ path }) => path.endsWith('/owner/video/predictions'));
  expect(sent?.body).toMatchObject({ input: { aspect_ratio: '16:9', duration: 5 } });

  ai.state.prediction = { status: 'processing', logs: '40%' };
  await page.getByRole('link', { name: 'Media' }).click();
  await page.getByRole('button', { name: 'Generate video' }).click();
  await dialog.getByLabel('Prompt').fill('Second video');
  await dialog.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('link', { name: /Video jobs/ }).click();
  const second = page.getByRole('listitem').filter({ hasText: 'Second video' });
  await expect(second).toContainText('40%');
  await expect(page.getByLabel('1 active job')).toBeVisible();
  await takeScreenshot(page, 'SOC-26-jobs');
  await second.getByRole('button', { name: 'Cancel' }).click();
  await expect(second).toContainText('Canceled');
  await expect
    .poll(() => ai.requests.some(({ path }) => path === '/v1/predictions/p1/cancel'))
    .toBe(true);
});
