# Архітектура

TaskBoard — статичний local-first застосунок. Сервера немає: уся логіка в браузері, джерело правди — **журнал подій** (append-only), стан — результат детермінованого replay.

```
UI (Preact)  ──dispatch(draft)──▶  AppStore  ──applyEvent──▶  State (у пам'яті)
     ▲                               │  │
     └──── useApp(selector) ◀────────┘  ├─▶ localStorage WAL ─▶ IndexedDB (events, outbox, kv/snapshot)
                                        └─▶ SyncManager ─▶ SyncAdapter (GitHub / Local)
Analytics: allEvents ─▶ Web Worker (buildReport) ─▶ графіки
```

## Шари

| Каталог          | Відповідальність                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/domain/`    | Чисте ядро без DOM: типи, події, `validate`, `permissions`, `reducer`/`replay`, правила, undo, ULID, fractional index, демо-генератор        |
| `src/storage/`   | IndexedDB (`idb`): журнал, outbox для синхронізації, kv (знімок, токен, `me`)                                                                |
| `src/app/`       | Стор, роутер (hash), селектори, форматування, дії-чернетки, тема, оболонка `App.tsx`                                                         |
| `src/ui/`        | Базові компоненти: Modal, Markdown (lazy marked + DOMPurify), VirtualList, CommandPalette, Toast                                             |
| `src/features/*` | Екрани: дошка, список, картка, My tasks, Розподіл, Inbox, календар, workload, спринти, правила, таймлайн, аналітика, налаштування, онбординг |
| `src/analytics/` | Чисті функції метрик + `buildReport`, клієнт Worker з кешем за ревізією журналу                                                              |
| `src/charts/`    | SVG-графіки з легендою, тултіпами, таблицею-альтернативою, PNG-експортом                                                                     |
| `src/sync/`      | Адаптери синхронізації та менеджер (debounce, polling, backoff, офлайн-черга)                                                                |
| `src/i18n/`      | Словники `uk`/`en`, `t(key, params)`                                                                                                         |

## Подія

```ts
{ id: ULID, ts: number, actor: userId, type: 'task.move' | ..., entity: string, payload: {...}, v: 1 }
```

- Порядок replay — за `(ts, id)` (`eventKey`), тому однаковий набір подій дає однаковий стан незалежно від порядку надходження.
- Кожна подія проходить `validateEvent` (схема, розміри, URL лише http/https) і `authorize` (роль, власник, переходи workflow, блокери). Відхилені — у `state.rejected`.
- Undo/redo: для кожної застосованої події обчислюється інверсна чернетка (`invert`) — undo = нова подія, журнал лишається append-only.

## Стан і рендер

- Reducer мутує колекції на місці, але копіює сутність при зміні (copy-on-write) — `TaskCard` з `shouldComponentUpdate` перерендерюється лише при зміні своєї задачі.
- `useApp(selector, eq)` підписує компонент на зріз стану; мемо-селектори кешуються за ідентичністю об'єкта `State`.
- Incremental apply для нових подій; повний replay — лише коли прийшли події «з минулого».
- Знімок кожні 300 подій; при старті — знімок + хвіст.

## Продуктивність

- Основний чанк ≈ 57 KB gzip (бюджет 80 KB, `size-limit`). Аналітика, налаштування, календар, правила, спринти, таймлайн, workload, marked, DOMPurify — окремі lazy-чанки.
- Replay 10 000 подій ≈ 45 мс (`npm run bench`, межа 300 мс).
- Дошка — прогресивний рендер колонок; список — віртуалізація.
- Аналітика — у Web Worker, з кешем за `(revision, params)`.

## Безпека

- CSP у `index.html`: лише `self` + `api.github.com` + аватари GitHub.
- Жодного `innerHTML` (заборонено ESLint-правилом); Markdown → DOMPurify → `DocumentFragment`.
- CSV-експорт екранує формули (`=`, `+`, `-`, `@`).
- Імпорт ≤ 50 MB, кожна подія ≤ 64 KB і валідується.
- Токен — лише в IndexedDB цього браузера; кнопка «Відключити й стерти токен».

## Тести

- `tests/*.test.ts` (Vitest): fractional index, reducer/права/правила/undo/валідація, сховище, GitHub-синхронізація проти фейкового API, метрики аналітики, повнота i18n.
- `e2e/smoke.spec.ts` (Playwright, production-збірка з base `/taskboard/`): онбординг → задача → збереження після reload → drag&drop → undo; демо → аналітика й усі маршрути; PWA офлайн.
- `e2e/perf.spec.ts` — ручний замір на великому наборі (`PERF_FILE=<експорт JSON> npm run e2e -- perf`). На 5 000 задач / 23 тис. подій (headless Chromium, M-серія): холодний старт ≈ 250 мс, рендер дошки < 20 мс, крок перетягування ≈ 16 мс (60 fps), drop ≈ 20 мс, список ≈ 75 мс, аналітика у Worker ≈ 80 мс.
