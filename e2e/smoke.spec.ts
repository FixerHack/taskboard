import { expect, test } from '@playwright/test';

test('онбординг → задача на дошці → зберігається після перезавантаження', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Назва команди').fill('Команда E2E');
  await page.getByLabel('Ваше імʼя').fill('Олег');
  await page.getByLabel('Ваш логін').fill('oleh');
  await page.getByRole('button', { name: 'Створити команду' }).click();

  await page.getByLabel('Імʼя', { exact: true }).fill('Анна');
  await page.getByLabel('Логін', { exact: true }).fill('anna');
  await page.getByRole('button', { name: 'Додати' }).click();
  await expect(page.getByText('Анна')).toBeVisible();
  await page.getByRole('button', { name: 'Далі' }).click();

  await page.getByLabel('Назва проєкту').fill('Сайт');
  await page.getByLabel('Перша задача').fill('Зробити лендинг');
  await page.getByRole('button', { name: 'Готово' }).click();

  await expect(page.locator('.card', { hasText: 'Зробити лендинг' })).toBeVisible();

  // Швидке додавання в колонку
  await page.locator('.column__add').first().click();
  await page.getByPlaceholder('Назва задачі, Enter — зберегти').fill('Друга задача');
  await page.keyboard.press('Enter');
  await expect(page.locator('.card', { hasText: 'Друга задача' })).toBeVisible();

  await page.reload();
  await expect(page.locator('.card', { hasText: 'Друга задача' })).toBeVisible();

  // Відкрити картку й призначити
  await page.locator('.card', { hasText: 'Друга задача' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByLabel('Виконавець').selectOption({ label: 'Анна' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  // Drag & drop: To Do → In Progress (pointer events)
  const card = page.locator('.card', { hasText: 'Зробити лендинг' });
  const target = page.getByRole('region', { name: 'In Progress' }).locator('.column__body');
  const from = (await card.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 10 });
  await page.mouse.up();
  await expect(
    page.getByRole('region', { name: 'In Progress' }).locator('.card', { hasText: 'Зробити лендинг' }),
  ).toBeVisible();

  // Undo повертає назад
  await page.keyboard.press('ControlOrMeta+z');
  await expect(
    page.getByRole('region', { name: 'To Do' }).locator('.card', { hasText: 'Зробити лендинг' }),
  ).toBeVisible();
});

test('демо-дані → аналітика рахується у Worker', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Відкрити демо-дані' }).click();
  await expect(page).toHaveURL(/#\/analytics/);
  await expect(page.getByText(/пораховано у Worker/)).toBeVisible();
  await expect(page.locator('.chart')).not.toHaveCount(0);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const path of [
    '#/my',
    '#/all',
    '#/calendar',
    '#/distribute',
    '#/workload',
    '#/sprints',
    '#/rules',
    '#/timeline',
    '#/inbox',
    '#/settings/workflow',
    '#/analytics/me',
  ]) {
    await page.goto('./' + path);
    await expect(page.locator('.content')).not.toContainText('Сторінку не знайдено');
  }
  expect(errors).toEqual([]);
});

test('PWA: після першого візиту працює офлайн', async ({ page, context }) => {
  await page.goto('./');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('TaskBoard').first()).toBeVisible();
  await context.setOffline(false);
});
