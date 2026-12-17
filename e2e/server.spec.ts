// Вхід за логіном і паролем через сервер TaskBoard (Worker + D1).
// Запускається, лише коли вказано PW_SYNC_URL (локальний `wrangler dev` або тестовий сервер),
// і збірка сайту зроблена з тим самим VITE_SYNC_URL.
import { expect, test, type Page } from '@playwright/test';

const SYNC_URL = process.env.PW_SYNC_URL;
test.skip(!SYNC_URL, 'PW_SYNC_URL not set');
test.describe.configure({ timeout: 120_000 });

const uniq = Date.now().toString(36);

function guard(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => void d.accept());
  return errors;
}

test('Admin створює сервер, видає доступ; учасниця входить логіном і паролем і бачить зміни', async ({
  browser,
}) => {
  // Сценарій першого запуску потребує порожнього сервера (свіжа локальна база wrangler dev)
  const health = (await (await fetch(`${SYNC_URL}/health`)).json()) as { ready: boolean };
  test.skip(health.ready, 'server already has accounts — restart wrangler dev with a fresh --persist-to');
  const admin = await browser.newPage();
  const errA = guard(admin);
  await admin.goto('./');
  await admin.getByLabel('Назва команди').fill('Відділ');
  await admin.getByLabel('Ваше імʼя').fill('Олег');
  await admin.getByLabel('Ваш логін').fill(`oleh${uniq}`);
  await admin.getByRole('button', { name: 'Створити команду' }).click();
  await admin.getByLabel('Імʼя', { exact: true }).fill('Анна');
  await admin.getByLabel('Логін', { exact: true }).fill(`anna${uniq}`);
  await admin.getByRole('button', { name: 'Додати' }).click();
  await admin.getByRole('button', { name: 'Далі' }).click();
  await admin.getByLabel('Перша задача').fill('Звіт за місяць');
  await admin.getByRole('button', { name: 'Готово' }).click();

  // Перший запуск сервера: акаунт Admin із власним паролем
  await admin.goto('./#/settings/sync');
  await expect(admin.getByRole('button', { name: 'Створити акаунт Admin' })).toBeVisible();
  await admin.getByLabel('Новий пароль (щонайменше 8 символів)').fill('admin-password-1');
  await admin.getByRole('button', { name: 'Створити акаунт Admin' }).click();
  await expect(admin.getByText('Підключено до сервера')).toBeVisible();
  await expect(admin.getByText('Синхронізовано')).toBeVisible();

  // Паролі видно Admin у колонці «Пароль»: свій (заданий при створенні) і створений для Анни
  await admin.goto('./#/settings/members');
  await expect(admin.locator('tr', { hasText: `@oleh${uniq}` }).locator('code.pw')).toHaveText(
    'admin-password-1',
  );
  const row = admin.locator('tr', { hasText: `@anna${uniq}` }).last();
  await row.getByRole('button', { name: 'Створити пароль' }).click();
  await expect(row.locator('code.pw')).toHaveText(/^[a-z0-9]{5}-[a-z0-9]{5}$/);
  const temp = (await row.locator('code.pw').textContent())!.trim();

  // Нова людина: лише імʼя — логін і пароль створюються самі й одразу видно в таблиці
  await admin.getByLabel('Імʼя', { exact: true }).fill('Петро');
  await admin.getByRole('button', { name: 'Додати учасника' }).click();
  await expect(admin.locator('tr', { hasText: '@petro' }).last().locator('code.pw')).toHaveText(
    /^[a-z0-9]{5}-[a-z0-9]{5}$/,
  );

  // Анна на іншому «пристрої»: лише логін і пароль
  const ctx = await browser.newContext();
  const anna = await ctx.newPage();
  const errB = guard(anna);
  await anna.goto('./');
  await anna.getByRole('tab', { name: 'Приєднатися' }).click();
  await anna.getByLabel('Логін').fill(`anna${uniq}`);
  await anna.getByLabel('Пароль').fill('wrong-password');
  await anna.getByRole('button', { name: 'Увійти' }).click();
  await expect(anna.getByRole('alert')).toContainText('Невірний логін або пароль');
  await anna.getByLabel('Пароль').fill(temp);
  await anna.getByRole('button', { name: 'Увійти' }).click();
  // Пароль постійний — одразу в застосунок, без примусової зміни
  await anna.locator('.sidebar').getByRole('link', { name: 'Дошка', exact: true }).click();
  await expect(anna.locator('.card', { hasText: 'Звіт за місяць' })).toBeVisible();

  // Зміна від Admin доходить до Анни за кілька секунд (опитування кожні 5 с)
  await admin.locator('.sidebar').getByRole('link', { name: 'Дошка', exact: true }).click();
  await admin.getByRole('button', { name: 'Нова задача' }).click();
  await admin.getByRole('dialog').getByLabel('Назва').fill('Нова від Олега');
  await admin.getByRole('dialog').getByRole('button', { name: 'Створити' }).click();
  const t0 = Date.now();
  await expect(anna.locator('.card', { hasText: 'Нова від Олега' })).toBeVisible({ timeout: 15_000 });
  console.log(`propagation: ${Date.now() - t0} ms`);

  expect(errA).toEqual([]);
  expect(errB).toEqual([]);
  await ctx.close();
});
