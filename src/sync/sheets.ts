// GoogleSheetsAdapter: журнал подій у Google Таблиці через Sheets API v4.
// Кожен учасник пише лише у свій аркуш «ev_<userId>» (захищений: редагувати може лише він
// і власник таблиці) — як файли в GitHub-режимі, конфліктів запису немає.
// Аркуш «Задачі» — зручний знімок для людей; застосунок його не читає.
import type { AnyEvent } from '../domain/events';
import { SyncError, type SyncBackend } from './adapter';

export interface SheetsConfig {
  spreadsheetId: string;
  clientId: string;
  /** Google-акаунт, яким увійшли. */
  email: string;
  /** Логін у команді; null — ще не обрано (щойно приєдналися). */
  userId: string | null;
  accessToken: string;
  expiresAt: number;
  apiBase?: string;
}

export interface SheetsMeta {
  /** назва аркуша → скільки рядків даних уже прочитано */
  rows: Record<string, number>;
}

export interface SheetTab {
  sheetId: number;
  title: string;
  owner: string | null;
  /** null — аркуша немає; 'me' — мій; 'other' — зайнятий іншим акаунтом */
  claim: 'me' | 'other' | 'free';
}

export const SNAPSHOT_TITLE = 'Задачі';
const TAB_RE = /^ev_([a-z0-9][a-z0-9._-]{0,63})$/;
const ID_RE = /^[A-Za-z0-9_-]{20,100}$/;
const HEADER = ['id', 'time', 'actor', 'type', 'event'];
const SNAPSHOT_EVERY = 60_000;

export const tabOf = (userId: string) => `ev_${userId}`;

/** ID таблиці з посилання https://docs.google.com/spreadsheets/d/<id>/… або сам ID. */
export function parseSpreadsheetId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  const id = m ? m[1]! : s;
  return ID_RE.test(id) ? id : null;
}

const q = (title: string) => `'${title.replace(/'/g, "''")}'`;

interface ProtectedRange {
  range?: { sheetId?: number; startRowIndex?: number; endRowIndex?: number };
  editors?: { users?: string[] };
  requestingUserCanEdit?: boolean;
  warningOnly?: boolean;
}

export class GoogleSheetsAdapter implements SyncBackend {
  readonly kind = 'sheets' as const;
  meta: SheetsMeta = { rows: {} };
  /** Знімок для аркуша «Задачі» (рядки), якщо застосунок його надає. */
  snapshot: (() => (string | number)[][]) | null = null;
  private lastSnapshot = 0;
  private ownTabReady = false;
  private api: string;

  constructor(
    readonly cfg: SheetsConfig,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {
    if (!ID_RE.test(cfg.spreadsheetId)) throw new Error('Invalid spreadsheet id');
    this.api = (cfg.apiBase ?? 'https://sheets.googleapis.com/v4/spreadsheets').replace(/\/$/, '');
  }

  private url(path: string, params: Record<string, string | string[]> = {}): string {
    const u = new URL(`${this.api}/${encodeURIComponent(this.cfg.spreadsheetId)}${path}`);
    for (const [k, v] of Object.entries(params))
      for (const x of Array.isArray(v) ? v : [v]) u.searchParams.append(k, x);
    return u.href;
  }

  private async req<T>(url: string, init: RequestInit = {}): Promise<T> {
    if (Date.now() > this.cfg.expiresAt - 30_000) throw new SyncError('google-auth', 401, null, true);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.cfg.accessToken}`);
    if (init.body) headers.set('Content-Type', 'application/json');
    const res = await this.fetchFn(url, { ...init, headers, cache: 'no-store' });
    if (res.ok) return (await res.json()) as T;
    let msg = `Google ${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) msg += `: ${body.error.message}`;
    } catch {
      /* без тіла */
    }
    if (res.status === 401) throw new SyncError(msg, 401, null, true);
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after') || 60);
      throw new SyncError(msg, 429, Date.now() + ra * 1000);
    }
    throw new SyncError(msg, res.status);
  }

  /** Аркуші журналу з інформацією, кому вони належать. */
  async tabs(): Promise<SheetTab[]> {
    const doc = await this.req<{
      sheets?: { properties: { sheetId: number; title: string }; protectedRanges?: ProtectedRange[] }[];
    }>(
      this.url('', {
        fields:
          'sheets(properties(sheetId,title),protectedRanges(range,editors,requestingUserCanEdit,warningOnly))',
      }),
    );
    const me = this.cfg.email.toLowerCase();
    return (doc.sheets ?? []).map((s) => {
      const owner = TAB_RE.exec(s.properties.title)?.[1] ?? null;
      const pr = (s.protectedRanges ?? []).find(
        (p) => !p.warningOnly && p.range?.startRowIndex === undefined && p.range?.endRowIndex === undefined,
      );
      let claim: SheetTab['claim'] = 'free';
      if (owner) {
        const users = pr?.editors?.users?.map((u) => u.toLowerCase());
        if (users) claim = users.includes(me) ? 'me' : 'other';
        // Редакторів не видно (не власник) — орієнтуємось на право редагування
        else claim = pr?.requestingUserCanEdit ? 'me' : 'other';
      }
      return { sheetId: s.properties.sheetId, title: s.properties.title, owner, claim };
    });
  }

  /** Перевірка доступу до таблиці. */
  async verify(): Promise<{ title: string }> {
    const doc = await this.req<{ properties: { title: string } }>(
      this.url('', { fields: 'properties.title' }),
    );
    return { title: doc.properties.title };
  }

  /** Створює новий аркуш журналу для userId (або перевіряє, що він уже мій). */
  async claim(userId: string): Promise<void> {
    const tabs = await this.tabs();
    const title = tabOf(userId);
    const existing = tabs.find((x) => x.title === title);
    if (existing) {
      if (existing.claim !== 'me') throw new SyncError('login-taken', 409);
      this.ownTabReady = true;
      return;
    }
    const used = new Set(tabs.map((x) => x.sheetId));
    let sheetId = 1 + Math.floor(Math.random() * 2_000_000_000);
    while (used.has(sheetId)) sheetId++;
    await this.req(this.url(':batchUpdate'), {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          { addSheet: { properties: { sheetId, title, gridProperties: { rowCount: 100, columnCount: 5 } } } },
          {
            addProtectedRange: {
              protectedRange: {
                range: { sheetId },
                description: `TaskBoard: журнал ${userId} — не редагуйте вручну`,
                warningOnly: false,
                editors: { users: [this.cfg.email] },
              },
            },
          },
        ],
      }),
    });
    await this.req(
      this.url(`/values/${encodeURIComponent(`${q(title)}!A1:E1`)}`, { valueInputOption: 'RAW' }),
      {
        method: 'PUT',
        body: JSON.stringify({ values: [HEADER] }),
      },
    );
    this.meta.rows[title] = 0;
    this.ownTabReady = true;
  }

  /** Читає нові рядки з усіх аркушів журналу. */
  async pull(): Promise<unknown[]> {
    const tabs = (await this.tabs()).filter((x) => x.owner);
    if (tabs.length === 0) return [];
    const ranges = tabs.map((x) => `${q(x.title)}!A${(this.meta.rows[x.title] ?? 0) + 2}:E`);
    const res = await this.req<{ valueRanges?: { values?: unknown[][] }[] }>(
      this.url('/values:batchGet', {
        ranges,
        majorDimension: 'ROWS',
        valueRenderOption: 'UNFORMATTED_VALUE',
      }),
    );
    const out: unknown[] = [];
    const seen: Record<string, number> = {};
    tabs.forEach((tab, i) => {
      const rows = res.valueRanges?.[i]?.values ?? [];
      for (const row of rows) {
        const cell = row[4];
        if (typeof cell !== 'string') continue;
        try {
          const ev = JSON.parse(cell) as { actor?: unknown };
          // Події в чужому аркуші ігноруємо: автор = власник аркуша
          if (ev?.actor === tab.owner) out.push(ev);
        } catch {
          /* пошкоджений рядок пропускаємо; валідація подій — у store.receive */
        }
      }
      seen[tab.title] = (this.meta.rows[tab.title] ?? 0) + rows.length;
    });
    Object.assign(this.meta.rows, seen);
    return out;
  }

  /** Дописує власні події в кінець свого аркуша. Повтор після збою дасть дублікати — їх відкидає replay за id. */
  async push(events: AnyEvent[]): Promise<void> {
    const me = this.cfg.userId;
    if (!me) throw new SyncError('no-login', 409);
    if (!this.ownTabReady) await this.claim(me);
    const own = events.filter((e) => e.actor === me);
    if (own.length) {
      const title = tabOf(me);
      await this.req(
        this.url(`/values/${encodeURIComponent(`${q(title)}!A:E`)}:append`, {
          valueInputOption: 'RAW',
          insertDataOption: 'INSERT_ROWS',
        }),
        {
          method: 'POST',
          body: JSON.stringify({
            values: own.map((e) => [e.id, new Date(e.ts).toISOString(), e.actor, e.type, JSON.stringify(e)]),
          }),
        },
      );
    }
    await this.writeSnapshot();
  }

  /** Оновлює аркуш «Задачі» не частіше раз на хвилину. Збій тут не зриває синхронізацію. */
  async writeSnapshot(force = false): Promise<void> {
    if (!this.snapshot || (!force && Date.now() - this.lastSnapshot < SNAPSHOT_EVERY)) return;
    this.lastSnapshot = Date.now();
    try {
      const tabs = await this.tabs();
      if (!tabs.some((x) => x.title === SNAPSHOT_TITLE)) {
        await this.req(this.url(':batchUpdate'), {
          method: 'POST',
          body: JSON.stringify({
            requests: [{ addSheet: { properties: { title: SNAPSHOT_TITLE, index: 0 } } }],
          }),
        });
      }
      const range = encodeURIComponent(`${q(SNAPSHOT_TITLE)}!A1:Z`);
      await this.req(this.url(`/values/${range}:clear`), { method: 'POST', body: '{}' });
      await this.req(
        this.url(`/values/${encodeURIComponent(`${q(SNAPSHOT_TITLE)}!A1`)}`, { valueInputOption: 'RAW' }),
        {
          method: 'PUT',
          body: JSON.stringify({ values: this.snapshot() }),
        },
      );
    } catch (err) {
      if (err instanceof SyncError && err.needsAuth) throw err;
      console.warn('[sync] snapshot failed', err);
    }
  }
}

/** Створює нову таблицю для команди. */
export async function createSpreadsheet(
  title: string,
  token: string,
  fetchFn: typeof fetch = (...a) => fetch(...a),
  apiBase = 'https://sheets.googleapis.com/v4/spreadsheets',
): Promise<string> {
  const res = await fetchFn(apiBase, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { title: `TaskBoard — ${title}`.slice(0, 100) },
      sheets: [{ properties: { title: SNAPSHOT_TITLE, sheetId: 0 } }],
    }),
  });
  if (!res.ok) throw new SyncError(`Google ${res.status}`, res.status, null, res.status === 401);
  return ((await res.json()) as { spreadsheetId: string }).spreadsheetId;
}

/** Email Google-акаунта, яким увійшли. */
export async function fetchGoogleEmail(
  token: string,
  fetchFn: typeof fetch = (...a) => fetch(...a),
): Promise<string> {
  const res = await fetchFn('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new SyncError(`Google ${res.status}`, res.status, null, res.status === 401);
  const info = (await res.json()) as { email?: string; email_verified?: boolean };
  if (!info.email) throw new SyncError('no-email', 403);
  return info.email.toLowerCase();
}
