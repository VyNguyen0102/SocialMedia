import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { addTextProvider } from './helpers/ai-provider';
import { startFakeAi } from './helpers/fake-ai';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

let userData: string;
let app: ElectronApplication;

test.beforeEach(async () => {
  userData = createTempUserData();
  app = await launchApp(userData, ['--use-mock-keychain'], { SMM_TEST_NO_AUTO_CHECK: '1' });
});

test.afterEach(async () => {
  await app.close();
  removeTempUserData(userData);
});

const TEXT = 'Do you still wash your face wrong?\nI did it for 3 years.';
const answer = (change: object = {}) =>
  JSON.stringify({
    ...{ funnel_stage: 'TOFU', hook_type: 'open_question', content_pillar: 'educational' },
    ...{ quotes: { funnel_stage: 'I did it for 3 years' }, skeleton: '[Question] + [Story]' },
    ...change,
  });

async function openSamples(): Promise<Page> {
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Posts', exact: true }).first().click();
  await page.getByRole('link', { name: 'Samples', exact: true }).click();
  return page;
}

async function add(page: Page, text: string): Promise<void> {
  await page.getByRole('link', { name: 'Add sample' }).click();
  await page.getByLabel('Text of the post').fill(text);
}

const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click();
const row = (page: Page, text: string) => page.locator('.sample').filter({ hasText: text });

test('without AI: by hand, and with the answer of another chatbot', async () => {
  const page = await openSamples();
  await add(page, 'By hand');
  await expect(page.getByRole('button', { name: 'Analyze with AI' })).toBeDisabled();
  await page.getByLabel('Opening').selectOption('Sharp opinion');
  await page.getByLabel('Start from a basic outline').selectOption({ index: 1 });
  await expect(page.getByLabel('Outline', { exact: true })).toHaveValue(/^\[Name the problem\]/);
  await page.getByLabel('Outline', { exact: true }).fill('[My own]');
  await expect(page.getByLabel('Start from a basic outline')).toHaveCount(0);
  await page.getByLabel("Reader's stage").first().selectOption('Considering');
  const quote = page.getByLabel("Reader's stage: Words of the post that show this");
  await quote.fill('not in it');
  await save(page);
  await expect(page.getByRole('alert')).toContainText('is not in the post');
  await quote.fill('hand');
  await save(page);
  await expect(row(page, 'By hand')).toContainText('Sharp opinion');
  await expect(row(page, 'By hand')).toContainText('Considering');

  await add(page, TEXT);
  await page.getByText('Use another chatbot').click();
  await page.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  const prompt = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(prompt).toContain(`<post>\n${TEXT}\n</post>`);
  const pasted = page.getByLabel('Answer of the chatbot');
  await pasted.fill('Sorry, no.');
  await page.getByRole('button', { name: 'Fill in from the answer' }).click();
  await expect(page.getByRole('alert')).toContainText('There is no analysis');
  await pasted.fill(answer({ hook_type: 'super_hook', quotes: { funnel_stage: 'Buy it today' } }));
  await page.getByRole('button', { name: 'Fill in from the answer' }).click();
  await expect(page.getByRole('alert')).toContainText('"super_hook" is not in the list');
  await expect(page.getByRole('alert')).toContainText('"Buy it today" is not in the post');
  await expect(page.getByLabel("Reader's stage")).toHaveValue('');
  await page.getByRole('group', { name: 'Analysis' }).scrollIntoViewIfNeeded();
  await takeScreenshot(page, 'samples-analysis');
  await pasted.fill(`Here you are:\n\`\`\`json\n${answer()}\n\`\`\``);
  await page.getByRole('button', { name: 'Fill in from the answer' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('Outline', { exact: true })).toHaveValue('[Question] + [Story]');
  await save(page);

  await expect(page.locator('.sample')).toHaveCount(2);
  await page.getByLabel('Kind of post').selectOption('Asks the reader');
  await expect(page.locator('.sample')).toHaveCount(1);
  await expect(row(page, 'wash your face')).toContainText('Teaches something');
  await row(page, 'wash your face').locator('.post-link').click();
  await expect(page.getByLabel("Reader's stage: Words of the post")).toHaveValue(
    'I did it for 3 years',
  );
});

test('with AI: one post, then all others, and never again on its own', async () => {
  const ai = await startFakeAi();
  try {
    const page = await openSamples();
    await addTextProvider(page, `${ai.base}/v1`);
    await openSamples();
    ai.state.text = (prompt) => {
      // The second try only has the correction.
      if (!prompt.includes('<post>') || prompt.includes('Unreadable')) return 'Hmm';
      return answer(prompt.includes('3 years') ? {} : { quotes: {} });
    };
    await add(page, TEXT);
    await page.getByRole('button', { name: 'Analyze with AI' }).click();
    await expect(page.getByText('Filled in. Check it')).toBeVisible();
    await expect(page.getByLabel('Opening')).toHaveValue('open_question');
    await save(page);
    await expect(row(page, 'wash your face')).toContainText('Asks the reader');
    expect(ai.requests).toHaveLength(1);

    for (const text of ['Second post', 'Unreadable post']) {
      await add(page, text);
      await save(page);
      await expect(row(page, text)).toBeVisible();
    }
    await page.getByRole('button', { name: 'Analyze 2 posts' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Start' }).click();
    await expect(dialog.getByRole('status')).toContainText('1 post analyzed.');
    await expect(dialog.getByRole('status')).toContainText('1 of them');
    await expect(dialog.getByRole('status')).toContainText('1 post could not be analyzed');
    await takeScreenshot(page, 'samples-analyze-many');
    await dialog.getByRole('button', { name: 'Close' }).click();
    // One each, and a second try for the unreadable answer.
    expect(ai.requests).toHaveLength(4);
    await expect(row(page, 'Second post')).toContainText('Teaches something');
    await takeScreenshot(page, 'samples-analyzed');

    // The analysis is saved: opening and saving the post asks nothing.
    await row(page, 'wash your face').locator('.post-link').click();
    await expect(page.getByLabel('Outline', { exact: true })).toHaveValue('[Question] + [Story]');
    await save(page);
    await page.getByLabel('Kind of post').selectOption('Not analyzed yet');
    await expect(page.locator('.sample')).toHaveCount(1);
    expect(ai.requests).toHaveLength(4);

    ai.stop();
    await page.getByRole('button', { name: 'Analyze 1 post' }).click();
    await dialog.getByRole('button', { name: 'Start' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Stopped because of an error');
  } finally {
    ai.stop();
  }
});
