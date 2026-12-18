// Повна перевірка функцій по сторінках (локальний режим, без GitHub).
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ timeout: 120_000 });

/** Команда: Олег (Admin), Анна (учасник), одна дошка відділу, задача «Зробити лендинг». */
async function setup(page: Page) {
  promptAnswers.length = 0;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => void d.accept(d.type() === 'prompt' ? (promptAnswers.shift() ?? 'x') : undefined));
  await page.goto('./');
  await page.getByLabel('Назва команди').fill('Команда E2E');
  await page.getByLabel('Ваше імʼя').fill('Олег');
  await page.getByLabel('Ваш логін').fill('oleh');
  await page.getByRole('button', { name: 'Створити команду' }).click();
  await page.getByLabel('Імʼя', { exact: true }).fill('Анна');
  // Логін підказується з імені (транслітерація), як у першому кроці
  await expect(page.getByLabel('Логін', { exact: true })).toHaveAttribute('placeholder', 'anna');
  await page.getByLabel('Логін', { exact: true }).fill('anna');
  await page.getByRole('button', { name: 'Додати' }).click();
  await page.getByRole('button', { name: 'Далі' }).click();
  await page.getByLabel('Перша задача').fill('Зробити лендинг');
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.locator('.card', { hasText: 'Зробити лендинг' })).toBeVisible();
  return errors;
}

const promptAnswers: string[] = [];
const dialog = (page: Page) => page.getByRole('dialog');

async function newTask(page: Page, title: string, opts: { assignee?: string; due?: string } = {}) {
  await page.getByRole('button', { name: 'Нова задача' }).click();
  const d = dialog(page);
  await d.getByLabel('Назва').fill(title);
  if (opts.assignee) await d.getByLabel('Виконавець').selectOption({ label: opts.assignee });
  if (opts.due) await d.getByLabel('Дедлайн').fill(opts.due);
  await d.getByRole('button', { name: 'Створити' }).click();
  await expect(d).toBeHidden();
}

async function switchUser(page: Page, name: string) {
  await page.goto('./#/settings/profile');
  await page.locator('.panel').getByRole('button', { name }).click();
}

function isoDay(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('картка задачі: поля, Markdown, чекліст, коментарі, посилання, час, підзадачі, видалення', async ({
  page,
}) => {
  const errors = await setup(page);
  await page.locator('.card', { hasText: 'Зробити лендинг' }).click();
  const d = dialog(page);
  await expect(d).toBeVisible();

  // Назва й опис (Markdown через DOMPurify — без скриптів і форм)
  await d.getByLabel('Назва').fill('Лендинг v2');
  await d.getByLabel('Назва').blur();
  await d.locator('.task__section', { hasText: 'Опис' }).getByRole('button', { name: 'Редагувати' }).click();
  await d.getByLabel('Опис').fill('**жирний** <img src=x onerror="window.__xss=1"><form><input></form>');
  await d.getByRole('button', { name: 'Зберегти' }).click();
  await expect(d.locator('.markdown strong')).toHaveText('жирний');
  await expect(d.locator('.markdown form')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();

  // Пріоритет, дедлайн, мітки, оцінка, виконавець
  await d.getByLabel('Пріоритет').selectOption({ label: 'P0 — Критичний' });
  await d.getByLabel('Дедлайн').fill(isoDay(3));
  await d.getByLabel('Дедлайн').blur();
  await d.getByLabel('Мітки').fill('frontend, ux');
  await d.getByLabel('Мітки').press('Enter');
  await d.getByLabel('Оцінка').fill('5');
  await d.getByLabel('Оцінка').blur();
  await d.getByLabel('Виконавець').selectOption({ label: 'Анна' });

  // Чекліст
  await d.getByPlaceholder('Новий пункт').fill('Макет');
  await d.getByPlaceholder('Новий пункт').press('Enter');
  await d.getByRole('checkbox', { name: 'Макет' }).check();
  await expect(d.getByRole('checkbox', { name: 'Макет' })).toBeChecked();

  // Коментар зі згадкою
  await d.getByPlaceholder(/Коментар/).fill('Глянь, @anna');
  await d.getByRole('button', { name: 'Коментувати' }).click();
  await expect(d.locator('.comment', { hasText: 'Глянь' })).toBeVisible();

  // Посилання: javascript: відхиляється, https приймається
  await d.getByPlaceholder('https://…').fill('javascript:alert(1)');
  await d.getByPlaceholder('https://…').press('Enter');
  await expect(page.getByText('Посилання має починатися з http(s)://')).toBeVisible();
  await d.getByPlaceholder('https://…').fill('https://example.com');
  await d.getByPlaceholder('https://…').press('Enter');
  await expect(d.getByRole('link', { name: /example\.com/ })).toBeVisible();

  // Облік часу вручну
  await d.getByLabel('Додати хвилини вручну').fill('30');
  await d.getByRole('button', { name: 'Записати' }).click();
  await expect(d.getByText(/30\s*хв/).first()).toBeVisible();

  // Підзадача
  await d.getByPlaceholder('Нова підзадача').fill('Шапка');
  await d.getByPlaceholder('Нова підзадача').press('Enter');
  await expect(d.getByText('Шапка')).toBeVisible();

  // Історія змін є
  await expect(d.getByText('Історія змін')).toBeVisible();
  await page.keyboard.press('Escape');

  // Картка на дошці показує мітки, пріоритет і виконавця
  const card = page.locator('.card', { hasText: 'Лендинг v2' });
  await expect(card).toContainText('frontend');
  await expect(card.locator('.avatar')).toBeVisible();

  // Сповіщення для Анни: призначення і згадка
  await switchUser(page, 'Анна');
  await page.goto('./#/inbox');
  await expect(page.locator('.inbox__item', { hasText: 'призначив(ла) вам' })).toBeVisible();
  await expect(page.locator('.inbox__item', { hasText: 'згадав(ла) вас у' })).toBeVisible();
  await page.getByRole('button', { name: 'Позначити всі прочитаними' }).click();
  await expect(page.locator('.inbox__item.is-unread')).toHaveCount(0);

  // Видалення (Admin) і undo
  await switchUser(page, 'Олег');
  await page.goto('./#/all');
  await page.getByRole('link', { name: 'Лендинг v2' }).click();
  await dialog(page).locator('.modal__head').getByRole('button', { name: 'Видалити' }).click();
  await expect(page.getByRole('link', { name: 'Лендинг v2' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('link', { name: 'Лендинг v2' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('пропозиції: учасник пропонує, Lead схвалює; права Viewer', async ({ page }) => {
  const errors = await setup(page);
  await switchUser(page, 'Анна');
  await page.goto('./#/my');
  await page.getByRole('button', { name: 'Нова задача' }).click();
  await expect(dialog(page).getByText(/пропозиці/i)).toBeVisible();
  await dialog(page).getByLabel('Назва').fill('Ідея від Анни');
  await dialog(page)
    .getByRole('button', { name: /Запропонувати|Створити/ })
    .click();
  await expect(page.getByText('Ідея від Анни')).toBeVisible();

  await switchUser(page, 'Олег');
  await page.goto('./#/inbox');
  await expect(page.locator('.inbox__item', { hasText: 'запропонував(ла) задачу' })).toBeVisible();
  await page.goto('./#/distribute');
  await expect(page.getByText('Пропозиції від команди')).toBeVisible();
  await page.getByText('Ідея від Анни').click();
  await dialog(page)
    .getByRole('button', { name: /Схвалити/ })
    .first()
    .click();
  await expect(dialog(page).getByText(/чекає на схвалення/)).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Viewer: лише читання
  await page.goto('./#/settings/members');
  await page.getByLabel('Імʼя').last().fill('Віра');
  await page.getByLabel('Логін').last().fill('vira');
  await page.getByLabel('Роль').last().selectOption('viewer');
  await page.getByRole('button', { name: 'Додати учасника' }).click();
  await switchUser(page, 'Віра');
  await page.goto('./#/all');
  await expect(page.getByRole('button', { name: 'Нова задача' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('дошка: швидке додавання, WIP-ліміт, згортання колонки, клавіатура', async ({ page }) => {
  const errors = await setup(page);
  await page.goto('./#/settings/workflow');
  const wip = page.getByLabel('WIP').nth(3); // Proposed, Backlog, To Do, In Progress
  await wip.fill('1');
  await wip.blur();
  await page.getByRole('link', { name: 'Дошка', exact: true }).click();
  const col = page.getByRole('region', { name: 'In Progress' });
  await expect(col).toContainText('0/1');

  // Клавіша c відкриває нову задачу
  await page.locator('body').press('c');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');

  // Згорнути/розгорнути колонку
  await page.locator('.column__name').first().click();
  await expect(page.locator('.column--collapsed')).toHaveCount(1);
  await page.locator('.column__collapsed-btn').click();
  await expect(page.locator('.column--collapsed')).toHaveCount(0);

  // ? показує гарячі клавіші, ⌘K — палітра команд
  await page.locator('body').press('?');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Команда або пошук задачі…').fill('Календар');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/calendar/);
  expect(errors).toEqual([]);
});

test('список: пошук, фільтри, групування, масові дії, збережений фільтр', async ({ page }) => {
  const errors = await setup(page);
  await newTask(page, 'Задача Анни', { assignee: 'Анна', due: isoDay(-1) });
  await newTask(page, 'Ще одна');
  await page.goto('./#/all');
  await expect(page.getByText('3 задач')).toBeVisible();

  await page.getByLabel('Пошук задач').fill('Анни');
  await expect(page.getByText('1 задач')).toBeVisible();
  await page.getByLabel('Пошук задач').fill('');

  await page.getByLabel('Виконавець').first().selectOption({ label: 'Анна' });
  await expect(page.getByText('1 задач')).toBeVisible();
  promptAnswers.push('Анни');
  await page.getByRole('button', { name: 'Зберегти фільтр' }).click();
  await page.getByRole('button', { name: 'Скинути' }).click();
  await expect(page.getByText('3 задач')).toBeVisible();
  await page.getByLabel('Збережені').selectOption({ label: 'Анни' });
  await expect(page.getByText('1 задач')).toBeVisible();
  await page.getByRole('button', { name: 'Скинути' }).click();

  await page
    .getByLabel(/Термін|Дедлайн/)
    .first()
    .selectOption({ label: 'Прострочені' });
  await expect(page.getByText('1 задач')).toBeVisible();
  await page.getByRole('button', { name: 'Скинути' }).click();

  await page.getByLabel('Групувати:').selectOption({ index: 1 });
  await page.getByLabel('Вибрати все').check();
  await expect(page.getByText('Вибрано: 3')).toBeVisible();
  await page.getByLabel('Статус', { exact: true }).last().selectOption({ label: 'In Progress' });
  await expect(page.getByText(/Оновлено задач: 3/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('спринти, правила, календар, таймлайн, workload, розподіл', async ({ page }) => {
  const errors = await setup(page);
  await newTask(page, 'Термінова', { due: isoDay(1) });

  // Правило: перемістили в Done → мітка «готово»
  await page.goto('./#/rules');
  await page.getByRole('button', { name: 'Нове правило' }).click();
  await page.getByLabel('Назва правила').fill('Мітка готово');
  await page.getByLabel('коли').selectOption('task.moved');
  await page.getByLabel('Статус').selectOption({ label: 'Done' });
  await page.getByRole('button', { name: '+ Дія' }).click();
  await page.getByRole('combobox', { name: 'Дія' }).selectOption('addLabel');
  await page.getByLabel('Мітки').fill('дуже готово');
  await page.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByText('Мітка готово')).toBeVisible();
  // Ефект правила: переміщення в Done додає мітку
  await page.goto('./#/all');
  await page.getByRole('link', { name: 'Термінова' }).click();
  await dialog(page).getByLabel('Статус').selectOption({ label: 'Done' });
  await expect(dialog(page).getByLabel('Мітки')).toHaveValue(/дуже готово/);
  await page.keyboard.press('Escape');
  // Повернути в роботу для календаря/розподілу
  await page.getByRole('link', { name: 'Термінова' }).click();
  await dialog(page).getByLabel('Статус').selectOption({ label: 'To Do' });
  await page.keyboard.press('Escape');

  // Спринт: створити → почати → закрити
  await page.goto('./#/sprints');
  await page.getByLabel('Назва спринту').fill('Спринт 1');
  await page.getByLabel('Початок').fill(isoDay(0));
  await page.getByLabel('Кінець').fill(isoDay(14));
  await page.getByRole('button', { name: 'Створити спринт' }).click();
  await page.getByRole('button', { name: 'Почати спринт' }).click();
  await expect(page.getByText('активний')).toBeVisible();
  await page.getByRole('button', { name: 'Закрити спринт' }).click();
  await expect(page.getByText('закритий')).toBeVisible();

  // Календар: задача з дедлайном видно, перемикання місяців
  await page.goto('./#/calendar');
  await expect(page.getByText('Термінова')).toBeVisible();
  await page.getByRole('button', { name: 'Наступний місяць' }).click();
  await page.getByRole('button', { name: 'Сьогодні' }).click();
  await expect(page.getByText('Термінова')).toBeVisible();

  // Таймлайн
  await page.goto('./#/timeline');
  await expect(page.locator('svg').getByText('Термінова', { exact: true })).toBeVisible();

  // Workload і розподіл: перетягнути задачу на Анну
  await page.goto('./#/workload');
  await expect(page.getByText('Анна')).toBeVisible();
  await page.goto('./#/distribute');
  const task = page.locator('.minicard', { hasText: 'Термінова' });
  const anna = page.getByRole('region', { name: 'Анна' });
  const a = (await task.boundingBox())!;
  const b = (await anna.boundingBox())!;
  await page.mouse.move(a.x + 10, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(a.x + 30, a.y + 20, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + 60, { steps: 10 });
  await page.mouse.up();
  await expect(anna).toContainText('Термінова');
  expect(errors).toEqual([]);
});

test('налаштування: команда, workflow, проєкти, шаблони, учасники, мова, тема, дані', async ({ page }) => {
  const errors = await setup(page);

  // Команда
  await page.goto('./#/settings/team');
  await page.getByLabel('Назва команди').fill('Нова назва');
  await page.getByLabel('Назва команди').blur();
  await expect(page.locator('.sidebar__brand')).toContainText('Нова назва');

  // Workflow: додати статус і заборонити перехід
  await page.goto('./#/settings/workflow');
  promptAnswers.push('QA');
  await page.getByRole('button', { name: 'Додати статус' }).click();
  await expect
    .poll(() =>
      page
        .getByLabel('Назва', { exact: true })
        .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)),
    )
    .toContain('QA');
  const before = await page.locator('.matrix input:checked').count();
  await page.locator('.matrix input[type=checkbox]').first().uncheck();
  await expect(page.locator('.matrix input:checked')).toHaveCount(before - 1);

  // Проєкти
  await page.goto('./#/settings/projects');
  await page.getByPlaceholder('Назва проєкту').fill('Мобільний');
  await page.getByRole('button', { name: 'Новий проєкт' }).click();
  await expect(page.locator('.sidebar').getByText('Мобільний')).toBeVisible();
  await page.getByRole('button', { name: 'Архівувати' }).last().click();
  await expect(page.locator('.sidebar').getByText('Мобільний')).toHaveCount(0);

  // Шаблони
  await page.goto('./#/settings/templates');
  await page.getByRole('button', { name: 'Новий шаблон' }).click();
  await page.getByLabel('Назва шаблону').fill('Баг');
  await page.getByLabel(/Чекліст/).fill('Відтворити\nВиправити');
  await page.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByText('Баг')).toBeVisible();
  await page.getByRole('button', { name: 'Нова задача' }).click();
  await dialog(page).getByLabel('Шаблон').selectOption({ label: 'Баг' });
  await expect(dialog(page).getByText('Буде додано пунктів чекліста: 2')).toBeVisible();
  await page.keyboard.press('Escape');

  // Учасники: другий Lead і передача ролі
  await page.goto('./#/settings/members');
  await page.locator('tr', { hasText: '@anna' }).getByLabel('Роль').selectOption('lead');
  await expect(page.locator('tr', { hasText: '@anna' }).getByLabel('Роль')).toHaveValue('lead');
  // Підказка логіна з імені: зайнятий логін отримує суфікс
  const memberForm = page.locator('form', { has: page.getByRole('button', { name: 'Додати учасника' }) });
  await memberForm.getByLabel('Імʼя', { exact: true }).fill('Анна');
  await expect(memberForm.getByLabel('Логін', { exact: true })).toHaveAttribute('placeholder', 'anna-2');
  await memberForm.getByLabel('Імʼя', { exact: true }).fill('');

  // Профіль: ємність, мова, тема
  await page.goto('./#/settings/profile');
  await page.getByLabel('Ємність, год/тиж').fill('30');
  await page.getByLabel('Ємність, год/тиж').blur();
  await page.getByLabel('Мова').selectOption('en');
  await expect(page.getByRole('link', { name: 'My tasks' })).toBeVisible();
  await page.getByLabel('Language').selectOption('uk');
  await expect(page.getByRole('link', { name: 'Мої задачі' })).toBeVisible();
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.getByRole('button', { name: 'Світла / темна тема' }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(theme);

  // Дані: експорт JSON/CSV, журнал аудиту
  await page.goto('./#/settings/data');
  await expect(page.getByText(/Подій у журналі/)).toBeVisible();
  const [json] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Експорт журналу (JSON)' }).click(),
  ]);
  expect(json.suggestedFilename()).toMatch(/\.json$/);
  const [csv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Експорт задач у CSV' }).click(),
  ]);
  expect(csv.suggestedFilename()).toMatch(/\.csv$/);

  // Імпорт: той самий файл зливається без дублікатів
  const path = await json.path();
  await page.getByLabel('Імпорт JSON').setInputFiles(path!);
  await expect(page.getByText(/Імпортовано подій/)).toBeVisible();

  // Інструкція: тімліду — його сторінка; сторінки відкриваються, скриншоти завантажуються
  const guide = page.locator('.sidebar').getByRole('link', { name: 'Інструкція' });
  await expect(guide).toHaveAttribute('href', /guide\/lead\.html$/);
  for (const name of ['lead', 'worker']) {
    const g = await page.context().newPage();
    await g.goto(`./guide/${name}.html`);
    await expect(g.getByRole('heading', { level: 1 })).toBeVisible();
    const broken = await g.evaluate(async () => {
      const imgs = [...document.images];
      await Promise.all(
        imgs.map((i) => {
          i.loading = 'eager';
          return i.decode().catch(() => undefined);
        }),
      );
      return imgs.filter((i) => !i.naturalWidth).map((i) => i.src);
    });
    expect(broken).toEqual([]);
    await g.close();
  }

  // Синхронізація: за замовчуванням логін і пароль; вкладки Google Таблиці (перевірки без мережі) і GitHub
  await page.goto('./#/settings/sync');
  await expect(page.getByRole('tab', { name: 'Логін і пароль' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Google Таблиці' }).click();
  await expect(page.getByRole('button', { name: 'Створити таблицю для команди' })).toBeVisible();
  await page.getByLabel('Посилання на наявну таблицю').fill('https://example.com/not-a-sheet');
  // На живому сайті Client ID вбудовано — блок згорнутий
  const clientId = page.getByLabel('Google OAuth Client ID');
  if (!(await clientId.isVisible()))
    await page.getByText('Налаштування Google (один раз для команди)').click();
  await clientId.fill('123-abc.apps.googleusercontent.com');
  await page.getByRole('button', { name: 'Підключити' }).click();
  await expect(page.getByRole('alert')).toHaveText('Вставте посилання на Google Таблицю');
  await expect(page.getByText(/\/taskboard\/oauth\.html/)).toBeVisible();
  await page.getByRole('tab', { name: 'GitHub' }).click();
  await expect(page.getByText('Репозиторій даних')).toBeVisible();
  expect(errors).toEqual([]);
});

test('аналітика: командна й особиста, експорт, історичний перегляд', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Відкрити демо-дані' }).click();
  await expect(page.getByText(/пораховано у Worker/)).toBeVisible();
  const charts = await page.locator('.chart').count();
  expect(charts).toBeGreaterThan(5);
  // Підказка графіка біля курсора, а не в кутку
  const svg = page.locator('.chart svg').first();
  const box = (await svg.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const tip = page.locator('.chart-tip, .tooltip').first();
  if (await tip.count()) {
    const t = (await tip.boundingBox())!;
    expect(t.x).toBeGreaterThan(box.x + 20);
  }
  await page.goto('./#/analytics/me');
  await expect(page.getByText('Закрито цього тижня')).toBeVisible();
  // Список у великому проєкті прокручується до кінця (віртуалізація)
  await page.goto('./#/all');
  const tall = await page.evaluate(
    () =>
      (document.querySelector('div[style*="position: relative"]') as HTMLElement | null)?.offsetHeight ?? 0,
  );
  expect(tall).toBeGreaterThan(2000);
});

test('мобільний: меню-шухляда і компактна шапка', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const errors = await setup(page);
  const avatar = (await page.locator('.header__me .avatar').boundingBox())!;
  expect(Math.round(avatar.width)).toBe(Math.round(avatar.height));
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('link', { name: 'Календар' }).click();
  await expect(page).toHaveURL(/#\/calendar/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
  expect(errors).toEqual([]);
});

test('один відділ: без проєктів в інтерфейсі; люди з кириличними іменами без логіна', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.getByLabel('Назва команди').fill('Відділ');
  await page.getByLabel('Ваше імʼя').fill('Ярослав');
  await page.getByRole('button', { name: 'Створити команду' }).click();
  // Три людини поспіль без логіна — кожна має отримати власний логін
  for (const name of ['Петро', 'Іван', 'Петро']) {
    await page.getByLabel('Імʼя', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Додати' }).click();
  }
  await expect(page.getByText('@petro', { exact: true })).toBeVisible();
  await expect(page.getByText('@ivan', { exact: true })).toBeVisible();
  await expect(page.getByText('@petro-2', { exact: true })).toBeVisible();
  // Явно вказаний зайнятий логін — помилка, форма не очищається
  await page.getByLabel('Імʼя', { exact: true }).fill('Ще Петро');
  await page.getByLabel('Логін', { exact: true }).fill('petro');
  await page.getByRole('button', { name: 'Додати' }).click();
  await expect(page.getByText('Логін @petro уже зайнятий')).toBeVisible();
  await expect(page.getByLabel('Імʼя', { exact: true })).toHaveValue('Ще Петро');
  await page.getByRole('button', { name: 'Далі' }).click();

  // Крок 3 питає лише першу задачу
  await expect(page.getByLabel('Назва проєкту')).toHaveCount(0);
  await page.getByLabel('Перша задача').fill('Звіт за місяць');
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.locator('.card', { hasText: 'Звіт за місяць' })).toBeVisible();

  // Меню: «Дошка» замість розділу «Проєкти»; вибору проєкту немає
  await expect(page.locator('.sidebar').getByRole('link', { name: 'Дошка', exact: true })).toBeVisible();
  await expect(page.locator('.sidebar').getByText('Проєкти')).toHaveCount(0);
  await page.getByRole('button', { name: 'Нова задача' }).click();
  await expect(dialog(page).getByText('Проєкт', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  for (const path of ['#/distribute', '#/timeline', '#/sprints', '#/analytics']) {
    await page.goto('./' + path);
    await expect(page.getByRole('combobox', { name: 'Проєкт' })).toHaveCount(0);
  }
  // Стрілки списків не налазять на текст: є місце праворуч
  await page.locator('select').first().waitFor();
  const pad = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.querySelector('select')!).paddingRight),
  );
  expect(pad).toBeGreaterThanOrEqual(24);
  expect(errors).toEqual([]);
});

test('виконавець «Всім»: окрема задача кожному, у новій задачі й у картці', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: 'Нова задача' }).click();
  await dialog(page).getByLabel('Назва').fill('Заповнити звіт');
  await dialog(page).getByLabel('Виконавець').selectOption({ label: 'Всім (кожному окрема задача)' });
  await dialog(page).getByRole('button', { name: 'Створити' }).click();
  await expect(page.getByText('Створено задач: 2 — по одній кожному')).toBeVisible();
  await expect(page.locator('.card', { hasText: 'Заповнити звіт' })).toHaveCount(2);

  // Наявна задача → «Всім»: копія іншим учасникам, одна дія для ⌘Z
  await page.locator('.card', { hasText: 'Зробити лендинг' }).click();
  await dialog(page).getByLabel('Виконавець').selectOption({ label: 'Всім (кожному окрема задача)' });
  await expect(page.locator('.card', { hasText: 'Зробити лендинг' })).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.card', { hasText: 'Зробити лендинг' })).toHaveCount(1);
});

test('список задач на телефоні: назва й статус в одному рядку', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await setup(page);
  await page.goto('./#/all');
  const row = page.locator('.table__body .tr:not(.tr--group)').first();
  const title = row.locator('.td--title');
  await expect(title).toContainText('Зробити лендинг');
  const cells = await row.evaluate((r) =>
    [...r.children]
      .filter((c) => getComputedStyle(c).display !== 'none')
      .map((c) => ({
        cls: c.className,
        w: c.getBoundingClientRect().width,
        top: c.getBoundingClientRect().top,
      })),
  );
  // Усі видимі клітинки в одному рядку, а назва — найширша
  expect(new Set(cells.map((c) => Math.round(c.top))).size).toBe(1);
  const widest = cells.reduce((a, b) => (b.w > a.w ? b : a));
  expect(widest.cls).toContain('td--title');
  expect(errors).toEqual([]);
});
