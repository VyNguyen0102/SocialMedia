import { expect, type Page } from '@playwright/test';

/** Sets up a text provider in Settings without testing the connection. */
export async function addTextProvider(page: Page, url: string): Promise<void> {
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'AI', exact: true }).click();
  const region = page.getByRole('region', { name: 'Text' });
  await region.getByRole('button', { name: 'Add provider' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type').selectOption({ label: 'OpenAI' });
  await dialog.getByLabel('Name').fill('My AI');
  await dialog.getByLabel('Base URL').fill(url);
  await dialog.getByLabel('Model').fill('m1');
  await dialog.getByLabel('API key').fill('test-key-7890');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(region).toContainText('****7890');
}
