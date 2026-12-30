import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { addTextProvider } from './helpers/ai-provider';
import { startFakeAi } from './helpers/fake-ai';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { insertAccounts, seedDatabase } from './helpers/seed';

let userData: string;
let app: ElectronApplication;

const SAMPLES = [
  [
    'sun',
    'Đừng mua kem chống nắng nếu chưa đọc bài này.',
    '{"hook_type":"contrarian_claim"}',
    'win',
  ],
  ['coffee', 'Quán cà phê nhỏ của mình tròn 1 tuổi.', '{}', null],
  ['shoes', 'Giày chạy bộ nào hợp với bạn?', '{}', null],
  ['tea', 'Trà sữa hôm nay có gì mới?', '{}', null],
  ['bad', 'Kem chống nắng nhà mình rẻ lắm.', '{}', 'lose'],
] as const;

async function start(withSamples: boolean): Promise<Page> {
  if (withSamples) {
    seedDatabase(userData, (db) => {
      for (const [id, text, labels, result] of SAMPLES) {
        db.prepare(
          `INSERT INTO samples (id, platform, text, text_hash, channel, link, note, created_at,
             updated_at, labels, skeleton, manual_result)
           VALUES (?, 'facebook', ?, ?, '', '', '', '', '', ?, ?, ?)`,
        ).run(id, text, id, labels, id === 'sun' ? '[Cảnh báo] + [Lý do]' : '', result);
      }
    });
  }
  app = await launchApp(userData, ['--use-mock-keychain'], { SMM_TEST_NO_AUTO_CHECK: '1' });
  return app.firstWindow();
}

const openMaker = async (page: Page) => {
  await page.getByRole('link', { name: 'Posts', exact: true }).first().click();
  await page.getByRole('link', { name: 'Write from samples' }).click();
};

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app.close();
  removeTempUserData(userData);
});

test('without AI: by hand and with another chatbot', async () => {
  const page = await start(true);
  await openMaker(page);
  await page.getByLabel('Name', { exact: true }).fill('Kem A');
  await page.getByLabel('Real strengths').fill('Kem chống nắng SPF 50');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page.getByLabel('Saved products')).toHaveValue(/.+/);

  const suggested = page.getByRole('list', { name: 'Suggested samples' });
  await page.getByLabel('Opening').selectOption('Goes against a belief');
  await expect(suggested.getByRole('listitem')).toHaveCount(3);
  await expect(suggested.getByRole('listitem').first()).toContainText('Đừng mua kem chống nắng');
  await expect(suggested.getByRole('listitem').first()).toContainText(
    'Goes against a belief · also about “kem chống”, “chống nắng” · winner · not used yet',
  );
  await expect(suggested).not.toContainText('rẻ lắm');
  // Only the first suggestion, and one the app did not suggest.
  await suggested.getByRole('checkbox').nth(2).uncheck();
  await suggested.getByRole('checkbox').nth(1).uncheck();
  await page.getByLabel('Find another sample').fill('re lam');
  await page.getByRole('list', { name: 'Found samples' }).getByRole('checkbox').click();
  await expect(suggested).toContainText('Picked by you');

  await expect(page.getByRole('button', { name: 'Write with AI' })).toBeDisabled();
  await page.getByText('Use another chatbot').click();
  await page.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  const prompt = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(prompt).toContain('Kem chống nắng SPF 50');
  expect(prompt).toContain('<sample>\nKem chống nắng nhà mình rẻ lắm.\n</sample>');
  expect(prompt).not.toContain('cà phê');
  await page.getByLabel('Answer of the chatbot').fill('No.');
  await page.getByRole('button', { name: 'Add the versions' }).click();
  await expect(page.getByRole('alert')).toContainText('There are no posts');
  await page.getByLabel('Version 1', { exact: true }).fill('Tự viết');
  await page
    .getByLabel('Answer of the chatbot')
    .fill('Đây:\n```json\n[{"text": "Từ chatbot\nDòng 2"}, {"text": "Bỏ bài này"}]\n```');
  await page.getByRole('button', { name: 'Add the versions' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('Version 2', { exact: true })).toHaveValue('Từ chatbot\nDòng 2');
  await page.getByRole('button', { name: 'Remove Version 3' }).click();

  // The checks follow the text, and never stop the user from saving.
  const checks = page.getByRole('group', { name: 'Check of Version 1' });
  await expect(checks).toContainText('The automatic check found nothing');
  await checks.getByText('Check it yourself').click();
  await expect(checks.getByRole('checkbox')).toHaveCount(4);
  await page
    .getByLabel('Version 1', { exact: true })
    .fill('Siêu phẩm! Đừng mua kem chống nắng nếu chưa đọc bài này. 98% khách khen.');
  await expect(checks).toContainText('Same words as a sample: “Đừng mua kem chống nắng');
  await expect(checks).toContainText('Numbers that are not in the product facts: 98');
  await expect(checks).toContainText('Worn-out words: “siêu phẩm”');
  await page.getByRole('button', { name: 'Worn-out words' }).click();
  await page.getByLabel('One word or phrase per line').fill('khách khen\n\nKhách khen');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(checks).toContainText('Worn-out words: “khách khen”');
  await takeScreenshot(page, 'maker-checks');
  await page.getByLabel('Version 1', { exact: true }).fill('Tự viết');
  await expect(checks).toContainText('The automatic check found nothing');
  await page.evaluate('document.querySelector("main").scrollTo(0, 0)');
  await takeScreenshot(page, 'maker-top');
  await page.getByRole('button', { name: 'Save 2 drafts' }).scrollIntoViewIfNeeded();
  await takeScreenshot(page, 'maker-write');
  await page.getByRole('button', { name: 'Save 2 drafts' }).click();
  await expect(page.locator('.post')).toHaveCount(2);
  await expect(page.locator('.post').filter({ hasText: 'Tự viết' })).toContainText('Draft');

  await page.getByRole('link', { name: 'Samples', exact: true }).click();
  const sun = page.locator('.sample').filter({ hasText: 'Đừng mua' });
  await expect(sun).toContainText('Used for 2 posts');
  await sun.getByRole('link', { name: 'Write from it' }).click();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(1);
  // The product is still there.
  await page.getByLabel('Saved products').selectOption('Kem A');
  await expect(page.getByLabel('Real strengths')).toHaveValue('Kem chống nắng SPF 50');
});

test('with an empty library: a basic outline and AI', async () => {
  const ai = await startFakeAi();
  try {
    ai.state.text = () => JSON.stringify([{ text: 'Bài AI 1' }, { text: 'Bài AI 2' }]);
    const page = await start(false);
    await addTextProvider(page, `${ai.base}/v1`);
    await openMaker(page);
    await expect(page.getByText('The library is empty')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill('Kem A');
    const write = page.getByRole('button', { name: 'Write with AI' });
    await expect(write).toBeDisabled();
    await page.getByLabel('Basic outline').selectOption({ index: 1 });
    await page.getByLabel('Versions').selectOption('2');
    await write.click();
    await expect(page.getByLabel('Version 2', { exact: true })).toHaveValue('Bài AI 2');
    expect(JSON.stringify(ai.requests[0]?.body)).toContain('[Name the problem]');
    const checks = page.getByRole('group', { name: 'Check of Version 1' });
    ai.state.text = () =>
      '{"problems": [{"kind": "invented", "quote": "Bài AI", "reason": "Not a fact."}]}';
    await checks.getByRole('button', { name: 'Check facts with AI' }).click();
    await expect(checks).toContainText('Not in the product facts: “Bài AI” Not a fact.');
    await page.getByLabel('Version 1', { exact: true }).fill('Bài AI 1, đã sửa');
    // That answer was about the old text.
    await expect(checks).not.toContainText('Not a fact.');
    await page.getByRole('button', { name: 'Remove Version 2' }).click();
    await page.getByRole('button', { name: 'Save draft' }).click();
    // A single draft opens right away.
    await expect(page.getByLabel('Text', { exact: true })).toHaveValue('Bài AI 1, đã sửa');

    ai.stop();
    await openMaker(page);
    await page.getByLabel('Name', { exact: true }).fill('Kem A');
    await page.getByLabel('Basic outline').selectOption({ index: 1 });
    await page.getByLabel('Version 1', { exact: true }).fill('Giữ lại');
    await write.click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByLabel('Version 1', { exact: true })).toHaveValue('Giữ lại');
  } finally {
    ai.stop();
  }
});

test('a published post becomes a sample, and the library shows what wins', async () => {
  seedDatabase(userData, (db) => {
    insertAccounts(db, [{ name: 'My shop' }]);
    db.exec(`INSERT INTO posts VALUES ('p', 'Bài đã đăng', '', 'manual', '', '');
      INSERT INTO post_targets (id, post_id, account_id, account_name, status, posted_at, permalink)
        SELECT 't', 'p', id, name, 'posted', '2026-03-05T05:00:00Z',
          'https://www.facebook.com/1/posts/2' FROM accounts;`);
    for (const [id, result] of Object.entries({ a: 'win', b: 'win', c: 'lose' })) {
      db.prepare(
        `INSERT INTO samples (id, platform, text, text_hash, channel, link, note, created_at,
           updated_at, labels, skeleton, manual_result)
         VALUES (?, 'facebook', ?, ?, '', '', '', '', '', '{"hook_type":"contrarian_claim"}', '', ?)`,
      ).run(id, `Mẫu ${id}`, id, result);
    }
  });
  const page = await start(false);
  await page.getByRole('link', { name: 'Posts', exact: true }).first().click();
  await page.getByRole('link', { name: 'Status', exact: true }).click();
  await page.getByRole('link', { name: 'Save as sample' }).click();
  await expect(page.getByLabel('Text of the post', { exact: true })).toHaveValue('Bài đã đăng');
  await expect(page.getByLabel('Page or person')).toHaveValue('My shop');
  await expect(page.getByLabel('Link to the original')).toHaveValue(
    'https://www.facebook.com/1/posts/2',
  );
  await page.getByLabel('Likes').fill('120');
  await takeScreenshot(page, 'sample-from-post');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const own = page.locator('.sample').filter({ hasText: 'Bài đã đăng' });
  await expect(own).toContainText('Likes: 120');

  await page.getByRole('button', { name: 'What wins' }).click();
  const row = page.getByRole('dialog').getByRole('row').nth(1);
  await expect(row).toContainText('67% (2 of 3 posts)');
  await takeScreenshot(page, 'patterns');
  await row.getByRole('link', { name: 'Write like this' }).click();
  await expect(page.getByLabel('Opening')).toHaveValue('contrarian_claim');

  // The own post works as a sample.
  await page.getByRole('link', { name: '← All posts' }).click();
  await page.getByRole('link', { name: 'Samples', exact: true }).click();
  await own.getByRole('link', { name: 'Write from it' }).click();
  await expect(page.getByRole('complementary', { name: 'Originals' })).toContainText('Bài đã đăng');
});
