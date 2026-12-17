// Фейковий Google Sheets API у памʼяті: обмін подіями, захист аркушів, знімок «Задачі».
import { describe, expect, it } from 'vitest';
import { GoogleSheetsAdapter, SNAPSHOT_TITLE, parseSpreadsheetId, tabOf } from '../src/sync/sheets';
import { SyncError } from '../src/sync/adapter';
import { replay } from '../src/domain/reducer';
import { baseTeam, ev } from './helpers';
import type { AnyEvent } from '../src/domain/events';

const SHEET_ID = 'sheet_0123456789abcdefghij';
const OWNER = 'lead@example.com';

function fakeSheets() {
  const emails: Record<string, string> = {
    'tok-lead': OWNER,
    'tok-ann': 'ann@example.com',
    'tok-eve': 'eve@example.com',
  };
  const sheets: { sheetId: number; title: string; rows: unknown[][]; editors: string[] | null }[] = [
    { sheetId: 0, title: SNAPSHOT_TITLE, rows: [], editors: null },
  ];
  const calls: string[] = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const byRange = (range: string) => {
    const m = /^'((?:[^']|'')+)'!([A-Z]+)(\d+)?/.exec(range);
    if (!m) throw new Error(`bad range ${range}`);
    const sh = sheets.find((x) => x.title === m[1]!.replace(/''/g, "'"));
    return { sh, startRow: Number(m[3] ?? 1) };
  };

  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
    const me = emails[token];
    calls.push(`${method} ${decodeURIComponent(url.pathname)}`);
    if (!me) return json(401, { error: { message: 'invalid token' } });
    const path = decodeURIComponent(url.pathname.replace(`/v4/spreadsheets/${SHEET_ID}`, ''));
    const isOwner = me === OWNER;
    const canEdit = (sh: (typeof sheets)[number]) => isOwner || !sh.editors || sh.editors.includes(me);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

    if (path === '' && method === 'GET') {
      if (url.searchParams.get('fields') === 'properties.title')
        return json(200, { properties: { title: 'Team' } });
      return json(200, {
        sheets: sheets.map((s) => ({
          properties: { sheetId: s.sheetId, title: s.title },
          protectedRanges: s.editors
            ? [
                {
                  range: { sheetId: s.sheetId },
                  // Редакторів бачать лише ті, хто може редагувати
                  ...(canEdit(s) ? { editors: { users: [OWNER, ...s.editors] } } : {}),
                  requestingUserCanEdit: canEdit(s),
                },
              ]
            : undefined,
        })),
      });
    }
    if (path === ':batchUpdate') {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- фейковий API
      for (const r of body.requests as Record<string, any>[]) {
        if (r.addSheet) {
          const p = r.addSheet.properties;
          if (sheets.some((x) => x.title === p.title)) return json(400, { error: { message: 'exists' } });
          sheets.push({ sheetId: p.sheetId ?? sheets.length + 100, title: p.title, rows: [], editors: null });
        }
        if (r.addProtectedRange) {
          const pr = r.addProtectedRange.protectedRange;
          sheets.find((x) => x.sheetId === pr.range.sheetId)!.editors = pr.editors.users;
        }
      }
      return json(200, { replies: [] });
    }
    if (path === '/values:batchGet') {
      return json(200, {
        valueRanges: url.searchParams.getAll('ranges').map((r) => {
          const { sh, startRow } = byRange(r);
          const values = sh?.rows.slice(startRow - 1) ?? [];
          return values.length ? { range: r, values } : { range: r };
        }),
      });
    }
    const vm = /^\/values\/(.+?)(:append|:clear)?$/.exec(path);
    if (vm) {
      const { sh, startRow } = byRange(vm[1]!);
      if (!sh) return json(400, { error: { message: 'no sheet' } });
      if (!canEdit(sh)) return json(403, { error: { message: 'protected' } });
      const values = (body.values ?? []) as unknown[][];
      if (vm[2] === ':append') sh.rows.push(...values);
      else if (vm[2] === ':clear') sh.rows = [];
      else values.forEach((row, i) => (sh.rows[startRow - 1 + i] = row));
      return json(200, {});
    }
    return json(404, { error: { message: `unhandled ${method} ${path}` } });
  };
  return { fetchFn: fetchFn as typeof fetch, sheets, calls, emails };
}

const cfg = (token: string, userId: string | null) => ({
  spreadsheetId: SHEET_ID,
  clientId: '1-x.apps.googleusercontent.com',
  email: token === 'tok-lead' ? OWNER : `${token.slice(4)}@example.com`,
  userId,
  accessToken: token,
  expiresAt: Date.now() + 3600_000,
  apiBase: 'https://sheets.test/v4/spreadsheets',
});

describe('GoogleSheetsAdapter', () => {
  it('two accounts exchange events through their own protected sheets', async () => {
    const g = fakeSheets();
    const lead = new GoogleSheetsAdapter(cfg('tok-lead', 'lead'), g.fetchFn);
    const ann = new GoogleSheetsAdapter(cfg('tok-ann', null), g.fetchFn);

    const leadEvents = [
      ...baseTeam(),
      ev('task.create', 'lead', 't1', {
        projectId: 'p1',
        title: 'Hi',
        status: 'todo',
        order: 'V',
        assigneeId: 'ann',
      }),
    ];
    await lead.push(leadEvents);
    const tab = g.sheets.find((s) => s.title === tabOf('lead'))!;
    expect(tab.editors).toEqual([OWNER]);
    expect(tab.rows).toHaveLength(leadEvents.length + 1); // + заголовок

    const got = (await ann.pull()) as AnyEvent[];
    expect(got.map((e) => e.id)).toEqual(leadEvents.map((e) => e.id));
    expect(await ann.pull()).toEqual([]); // інкрементально: нових рядків немає

    // Ann обирає себе: «lead» зайнятий, «ann» вільний
    const tabs = await ann.tabs();
    expect(tabs.find((x) => x.owner === 'lead')?.claim).toBe('other');
    await expect(ann.claim('lead')).rejects.toThrow('login-taken');
    await ann.claim('ann');
    ann.cfg.userId = 'ann';
    const move = ev('task.move', 'ann', 't1', { status: 'in_progress', order: 'V' });
    await ann.push([move]);
    expect(((await lead.pull()) as AnyEvent[]).map((e) => e.id)).toContain(move.id);

    const s1 = replay([...got, move]);
    const s2 = replay([...leadEvents, move]);
    expect(JSON.stringify(s1)).toBe(JSON.stringify(s2));
    expect(s2.tasks.t1?.status).toBe('in_progress');
  });

  it('cannot write into someone else’s sheet and ignores forged actors', async () => {
    const g = fakeSheets();
    const ann = new GoogleSheetsAdapter(cfg('tok-ann', 'ann'), g.fetchFn);
    await ann.push([ev('task.comment', 'ann', 't1', { commentId: 'c1', text: 'hi' })]);
    // Eve намагається писати в аркуш Ann — Google відхиляє (захищений діапазон)
    const eve = new GoogleSheetsAdapter(cfg('tok-eve', 'ann'), g.fetchFn);
    await expect(eve.push([ev('task.comment', 'ann', 't1', { commentId: 'c2', text: 'x' })])).rejects.toThrow(
      'login-taken',
    );
    // Подія від імені lead в аркуші ann (напр. відредагована вручну) — відкидається
    const forged = ev('team.member.update', 'lead', 'team1', { userId: 'ann', role: 'admin' });
    g.sheets.find((s) => s.title === 'ev_ann')!.rows.push(['x', '', 'lead', '', JSON.stringify(forged)]);
    g.sheets.find((s) => s.title === 'ev_ann')!.rows.push(['y', '', 'ann', '', '{broken']);
    const lead = new GoogleSheetsAdapter(cfg('tok-lead', 'lead'), g.fetchFn);
    const got = (await lead.pull()) as AnyEvent[];
    expect(got.map((e) => e.actor)).toEqual(['ann']);
  });

  it('pushes only own events and writes the readable Tasks sheet', async () => {
    const g = fakeSheets();
    const lead = new GoogleSheetsAdapter(cfg('tok-lead', 'lead'), g.fetchFn);
    lead.snapshot = () => [
      ['ID', 'Назва'],
      ['t1', '=HACK()'],
    ];
    await lead.push([...baseTeam(), ev('task.comment', 'ann', 't1', { commentId: 'c', text: 'з іншого' })]);
    expect(g.sheets.find((s) => s.title === 'ev_ann')).toBeUndefined();
    const snap = g.sheets.find((s) => s.title === SNAPSHOT_TITLE)!;
    expect(snap.rows).toEqual([
      ['ID', 'Назва'],
      ['t1', '=HACK()'],
    ]);
    // Значення пишуться як RAW — формули не виконуються
    expect(g.calls.some((c) => c.startsWith(`PUT`) && c.includes(SNAPSHOT_TITLE))).toBe(true);
  });

  it('an expired sign-in asks for a new one without calling Google', async () => {
    const g = fakeSheets();
    const a = new GoogleSheetsAdapter({ ...cfg('tok-lead', 'lead'), expiresAt: Date.now() - 1 }, g.fetchFn);
    const err = await a.pull().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncError);
    expect((err as SyncError).needsAuth).toBe(true);
    expect(g.calls).toHaveLength(0);
    const bad = new GoogleSheetsAdapter(cfg('tok-unknown', 'x'), g.fetchFn);
    expect(((await bad.pull().catch((e: unknown) => e)) as SyncError).needsAuth).toBe(true);
  });

  it('parses spreadsheet links', () => {
    expect(parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=0`)).toBe(
      SHEET_ID,
    );
    expect(parseSpreadsheetId(SHEET_ID)).toBe(SHEET_ID);
    expect(parseSpreadsheetId('https://example.com/x')).toBeNull();
  });
});

describe('SyncManager with Google Sheets', () => {
  it('admin connects, a member joins, picks themself, and an expired sign-in pauses sync', async () => {
    const { AppStore } = await import('../src/app/store');
    const { Storage } = await import('../src/storage/db');
    const { SyncManager } = await import('../src/sync/manager');
    const g = fakeSheets();

    const db1 = await Storage.open('s1-' + Math.random());
    const store1 = new AppStore(db1);
    await store1.init();
    await store1.receive(baseTeam(), true);
    await store1.setMe('lead');
    const m1 = new SyncManager(store1, db1, g.fetchFn);
    await m1.connectSheets(cfg('tok-lead', 'lead'));
    await m1.syncNow();
    m1.stop();
    expect(g.sheets.find((s) => s.title === 'ev_lead')!.rows.length).toBe(baseTeam().length + 1);
    expect(await db1.outboxSize()).toBe(0);

    const db2 = await Storage.open('s2-' + Math.random());
    const store2 = new AppStore(db2);
    await store2.init();
    const m2 = new SyncManager(store2, db2, g.fetchFn);
    await m2.connectSheets(cfg('tok-ann', null));
    m2.stop();
    expect(store2.state.data.team?.members.ann).toBeTruthy();
    expect(store2.state.me).toBeNull();
    const tabs = await m2.sheetTabs();
    expect(tabs.find((x) => x.owner === 'lead')?.claim).toBe('other');
    await m2.claimSheets('ann');
    m2.stop();
    expect(store2.state.me).toBe('ann');
    expect(g.sheets.find((s) => s.title === 'ev_ann')?.editors).toEqual(['ann@example.com']);

    (m2.adapter as GoogleSheetsAdapter).cfg.expiresAt = 0;
    await m2.pullNow();
    expect(store2.state.sync.status).toBe('auth');
    // Після відновлення з IndexedDB налаштування й логін ті самі
    const m3 = new SyncManager(store2, db2, g.fetchFn);
    await m3.load();
    m3.stop();
    expect(m3.config?.kind).toBe('sheets');
  });
});
