import { expect, test } from '@playwright/test';

// Ручна перевірка продуктивності: PERF_FILE=<експорт на 5000 задач> npm run e2e -- perf
const file = process.env.PERF_FILE;
test.skip(!file, 'PERF_FILE not set');

test('5000 задач: імпорт, дошка, список, перетягування', async ({ page }) => {
  test.setTimeout(120_000);
  page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()));
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto('./');
  let t = Date.now();
  await page.locator('input[type=file]').setInputFiles(file!);
  await page.getByRole('button', { name: /@lead/ }).click({ timeout: 60_000 });
  await expect(page.locator('.sidebar')).toBeVisible();
  console.log('import+replay ms', Date.now() - t);

  await expect(page.getByText(/Імпортовано подій/)).toBeVisible({ timeout: 60_000 });
  console.log('persisted ms', Date.now() - t);
  await page.reload();
  t = Date.now();
  await expect(page.locator('.sidebar')).toBeVisible();
  console.log('cold start ms', Date.now() - t);

  await page.goto('./#/p/web/board');
  t = Date.now();
  await expect(page.locator('.card').first()).toBeVisible();
  console.log('board render ms', Date.now() - t, 'cards', await page.locator('.card').count());

  const card = page.locator('.column').nth(1).locator('.card').first();
  const target = page.locator('.column').nth(2).locator('.column__body');
  const a = (await card.boundingBox())!;
  const b = (await target.boundingBox())!;
  await page.mouse.move(a.x + 20, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 20);
  t = Date.now();
  await page.mouse.move(b.x + 50, b.y + 20, { steps: 20 });
  console.log('20 drag moves ms', Date.now() - t);
  t = Date.now();
  await page.mouse.up();
  await page.waitForTimeout(0);
  console.log('drop ms', Date.now() - t);

  await page.goto('./#/p/web/board');
  t = Date.now();
  await page.getByRole('tab', { name: 'Список' }).click();
  await expect(page.locator('.tr').nth(3)).toBeVisible();
  console.log('list render ms', Date.now() - t);
  t = Date.now();
  await page.locator('.vlist').evaluate((el) => (el.scrollTop = 50_000));
  await page.waitForTimeout(50);
  console.log('list scroll ms', Date.now() - t);

  await page.goto('./#/analytics');
  t = Date.now();
  await expect(page.getByText(/пораховано у Worker/)).toBeVisible({ timeout: 30_000 });
  console.log('analytics ms', Date.now() - t, await page.getByText(/пораховано у Worker/).textContent());
});
