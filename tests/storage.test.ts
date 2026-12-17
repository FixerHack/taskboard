import { describe, expect, it } from 'vitest';
import { Storage } from '../src/storage/db';
import { replay } from '../src/domain/reducer';
import { baseTeam, ev } from './helpers';

describe('storage', () => {
  it('stores events idempotently, tracks outbox and uses snapshot', async () => {
    const db = await Storage.open('t-' + Math.random());
    const events = baseTeam();
    expect(await db.addEvents(events, true)).toHaveLength(events.length);
    expect(await db.addEvents(events, true)).toHaveLength(0);
    expect(await db.outboxSize()).toBe(events.length);
    await db.clearOutbox(events.slice(0, 2).map((e) => e.id));
    expect(await db.outboxSize()).toBe(events.length - 2);

    const state = replay(events);
    await db.saveSnapshot(state);
    const extra = ev('task.create', 'lead', 't1', {
      projectId: 'p1',
      title: 'X',
      status: 'todo',
      order: 'V',
    });
    await db.addEvents([extra], false);
    const loaded = await db.loadState();
    expect(loaded.fromSnapshot).toBe(true);
    expect(loaded.state.tasks.t1?.title).toBe('X');

    // Пізня подія з минулого → snapshot неузгоджений → повний replay
    const late = {
      ...ev('project.create', 'lead', 'p0', { name: 'Old', color: '#000000' }),
      ts: events[0]!.ts,
    } as typeof extra;
    await db.addEvents([late], false);
    const loaded2 = await db.loadState();
    expect(loaded2.fromSnapshot).toBe(false);
    expect(loaded2.state.projects.p0?.name).toBe('Old');
  });
});
