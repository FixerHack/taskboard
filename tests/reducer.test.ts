import { describe, expect, it } from 'vitest';
import { replay } from '../src/domain/reducer';
import { validateEvent } from '../src/domain/validate';
import { invert } from '../src/domain/undo';
import { applyEvent } from '../src/domain/reducer';
import { baseTeam, ev, shuffle, DAY, T0 } from './helpers';
import type { AnyEvent } from '../src/domain/events';

function task(id: string, actor = 'lead', extra: Record<string, unknown> = {}, ts?: number): AnyEvent {
  return ev(
    'task.create',
    actor,
    id,
    { projectId: 'p1', title: `Task ${id}`, status: 'todo', order: 'V', ...extra },
    ts,
  );
}

describe('replay', () => {
  it('builds team, members and tasks', () => {
    const s = replay([
      ...baseTeam(),
      task('t1', 'lead', { assigneeId: 'ann', estimate: { unit: 'h', value: 5 } }),
    ]);
    expect(s.team?.leadId).toBe('lead');
    expect(Object.keys(s.team!.members)).toEqual(['lead', 'ann', 'bob', 'vic']);
    expect(s.tasks.t1?.assigneeId).toBe('ann');
    expect(s.notifications.ann?.[0]?.kind).toBe('assigned');
    expect(s.rejected).toEqual([]);
  });

  it('is deterministic regardless of arrival order', () => {
    const events = [
      ...baseTeam(),
      task('t1'),
      task('t2'),
      ev('task.assign', 'lead', 't1', { assigneeId: 'ann' }),
      ev('task.move', 'ann', 't1', { status: 'in_progress', order: 'V' }),
      ev('task.assign', 'lead', 't2', { assigneeId: 'bob' }),
      ev('task.comment', 'bob', 't2', { commentId: 'c1', text: 'hi @ann' }),
      ev('task.move', 'bob', 't2', { status: 'done', order: 'W' }),
      ev('task.update', 'lead', 't1', { priority: 0, dueAt: T0 + DAY }),
    ];
    const ref = JSON.stringify(replay(events));
    for (let seed = 1; seed < 20; seed++) {
      expect(JSON.stringify(replay(shuffle(events, seed)))).toBe(ref);
    }
  });

  it('rejects assign from non-lead', () => {
    const s = replay([...baseTeam(), task('t1'), ev('task.assign', 'ann', 't1', { assigneeId: 'bob' })]);
    expect(s.tasks.t1?.assigneeId).toBeNull();
    expect(s.rejected).toHaveLength(1);
    expect(s.rejected[0]?.reason).toBe('lead only');
  });

  it('allows self-assign only when enabled and task free', () => {
    const base = [...baseTeam(), task('t1'), task('t2', 'lead', { assigneeId: 'bob' })];
    let s = replay([...base, ev('task.assign', 'ann', 't1', { assigneeId: 'ann' })]);
    expect(s.tasks.t1?.assigneeId).toBeNull();
    s = replay([
      ...base,
      ev('team.update', 'lead', 'team1', { settings: { allowSelfAssign: true } }),
      ev('task.assign', 'ann', 't1', { assigneeId: 'ann' }),
      ev('task.assign', 'ann', 't2', { assigneeId: 'ann' }),
    ]);
    expect(s.tasks.t1?.assigneeId).toBe('ann');
    expect(s.tasks.t2?.assigneeId).toBe('bob');
  });

  it('member tasks become proposed and need approval', () => {
    const s = replay([...baseTeam(), task('t1', 'ann', { assigneeId: 'ann' })]);
    expect(s.tasks.t1?.status).toBe('proposed');
    expect(s.tasks.t1?.assigneeId).toBeNull();
    expect(s.notifications.lead?.[0]?.kind).toBe('proposed');
    const s2 = replay([
      ...baseTeam(),
      task('t1', 'ann'),
      ev('task.approve', 'ann', 't1', { status: 'todo' }),
    ]);
    expect(s2.tasks.t1?.status).toBe('proposed');
    const s3 = replay([
      ...baseTeam(),
      task('t1', 'ann'),
      ev('task.approve', 'lead', 't1', { status: 'todo' }),
    ]);
    expect(s3.tasks.t1?.status).toBe('todo');
  });

  it('member cannot bypass proposals when workflow has no proposed status', () => {
    const base = replay(baseTeam());
    const workflow = base.team!.settings.workflow.filter((w) => w.category !== 'proposed');
    const s = replay([
      ...baseTeam(),
      ev('team.update', 'lead', 'team1', { settings: { workflow } }),
      task('t1', 'ann', { status: 'done' }),
    ]);
    expect(s.tasks.t1).toBeUndefined();
    expect(s.rejected.at(-1)?.reason).toMatch(/proposed/);
  });

  it('lead cannot create a task assigned to a viewer', () => {
    const s = replay([...baseTeam(), task('t1', 'lead', { assigneeId: 'vic' })]);
    expect(s.tasks.t1?.assigneeId).toBeNull();
  });

  it('only assignee or lead moves, viewer cannot do anything', () => {
    const s = replay([
      ...baseTeam(),
      task('t1', 'lead', { assigneeId: 'ann' }),
      ev('task.move', 'bob', 't1', { status: 'done', order: 'V' }),
      ev('task.move', 'vic', 't1', { status: 'done', order: 'V' }),
      ev('task.comment', 'vic', 't1', { commentId: 'c', text: 'x' }),
    ]);
    expect(s.tasks.t1?.status).toBe('todo');
    expect(s.rejected.map((r) => r.reason)).toEqual([
      'only assignee or lead can move',
      'viewer is read-only',
      'viewer is read-only',
    ]);
  });

  it('member delete rejected, lead delete ok', () => {
    const s = replay([
      ...baseTeam(),
      task('t1'),
      ev('task.delete', 'ann', 't1', {}),
      ev('task.delete', 'lead', 't1', {}),
    ]);
    expect(s.tasks.t1?.deleted).toBe(true);
    expect(s.rejected).toHaveLength(1);
  });

  it('enforces workflow transitions for members', () => {
    const s = replay([
      ...baseTeam(),
      ev('team.update', 'lead', 'team1', { settings: { transitions: { todo: ['in_progress'] } } }),
      task('t1', 'lead', { assigneeId: 'ann' }),
      ev('task.move', 'ann', 't1', { status: 'done', order: 'V' }),
      ev('task.move', 'ann', 't1', { status: 'in_progress', order: 'V' }),
    ]);
    expect(s.tasks.t1?.status).toBe('in_progress');
    expect(s.rejected).toHaveLength(1);
  });

  it('blocked tasks cannot start until blocker done', () => {
    const s = replay([
      ...baseTeam(),
      task('a'),
      task('b', 'lead', { assigneeId: 'ann', blockedBy: ['a'] }),
      ev('task.move', 'ann', 'b', { status: 'in_progress', order: 'V' }),
      ev('task.move', 'lead', 'a', { status: 'done', order: 'V' }),
      ev('task.move', 'ann', 'b', { status: 'in_progress', order: 'V' }),
    ]);
    expect(s.rejected.map((r) => r.reason)).toEqual(['task is blocked']);
    expect(s.tasks.b?.status).toBe('in_progress');
  });

  it('tracks startedAt / doneAt', () => {
    const s = replay([
      ...baseTeam(),
      task('t1', 'lead', { assigneeId: 'ann' }, T0 + 100),
      ev('task.move', 'ann', 't1', { status: 'in_progress', order: 'V' }, T0 + DAY),
      ev('task.move', 'ann', 't1', { status: 'done', order: 'V' }, T0 + 3 * DAY),
    ]);
    expect(s.tasks.t1?.startedAt).toBe(T0 + DAY);
    expect(s.tasks.t1?.doneAt).toBe(T0 + 3 * DAY);
    const s2 = replay([
      ...baseTeam(),
      task('t1'),
      ev('task.move', 'lead', 't1', { status: 'done', order: 'V' }),
      ev('task.move', 'lead', 't1', { status: 'todo', order: 'V' }),
    ]);
    expect(s2.tasks.t1?.doneAt).toBeNull();
  });

  it('transfers lead', () => {
    const s = replay([
      ...baseTeam(),
      ev('team.transferLead', 'lead', 'team1', { userId: 'ann' }),
      task('t1', 'lead'),
    ]);
    expect(s.team?.leadId).toBe('ann');
    expect(s.team?.members.lead?.role).toBe('member');
    expect(s.tasks.t1?.status).toBe('proposed'); // колишній лід тепер Member
  });

  it('removing member unassigns their tasks', () => {
    const s = replay([
      ...baseTeam(),
      task('t1', 'lead', { assigneeId: 'bob' }),
      ev('team.member.remove', 'lead', 'team1', { userId: 'bob' }),
    ]);
    expect(s.tasks.t1?.assigneeId).toBeNull();
    expect(s.team?.members.bob?.active).toBe(false);
  });

  it('mentions produce notifications', () => {
    const s = replay([
      ...baseTeam(),
      task('t1', 'lead', { assigneeId: 'ann' }),
      ev('task.comment', 'ann', 't1', { commentId: 'c1', text: 'ping @bob' }),
    ]);
    expect(s.notifications.bob?.map((n) => n.kind)).toEqual(['mention']);
    expect(s.notifications.lead?.map((n) => n.kind)).toEqual(['comment']);
  });

  it('member can edit only description/labels of own task', () => {
    const s = replay([
      ...baseTeam(),
      task('t1', 'lead', { assigneeId: 'ann' }),
      ev('task.update', 'ann', 't1', { descriptionMd: 'notes' }),
      ev('task.update', 'ann', 't1', { priority: 0 }),
    ]);
    expect(s.tasks.t1?.descriptionMd).toBe('notes');
    expect(s.tasks.t1?.priority).toBe(2);
    expect(s.rejected[0]?.reason).toBe('member cannot change priority');
  });

  it('recurring task spawns next instance once', () => {
    const s = replay([
      ...baseTeam(),
      task('r', 'lead', { recurrence: { every: 'week', interval: 1 }, dueAt: T0 }),
      ev('task.move', 'lead', 'r', { status: 'done', order: 'V' }),
    ]);
    const spawned = Object.values(s.tasks).filter((t) => t.id.startsWith('r~'));
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.dueAt).toBe(T0 + 7 * DAY);
    expect(spawned[0]!.status).toBe('todo');
    expect(s.tasks.r?.recurrence).toBeNull();
  });

  it('sprint close carries over unfinished tasks', () => {
    const s = replay([
      ...baseTeam(),
      ev('sprint.create', 'lead', 's1', { projectId: 'p1', name: 'S1', startAt: T0, endAt: T0 + 14 * DAY }),
      ev('sprint.create', 'lead', 's2', {
        projectId: 'p1',
        name: 'S2',
        startAt: T0 + 14 * DAY,
        endAt: T0 + 28 * DAY,
      }),
      task('a', 'lead', { sprintId: 's1' }),
      task('b', 'lead', { sprintId: 's1' }),
      ev('sprint.start', 'lead', 's1', {}),
      ev('task.move', 'lead', 'a', { status: 'done', order: 'V' }),
      ev('sprint.close', 'lead', 's1', { carryOverTo: 's2' }),
    ]);
    expect(s.sprints.s1?.state).toBe('closed');
    expect(s.sprints.s1?.committed).toBe(2);
    expect(s.tasks.a?.sprintId).toBe('s1');
    expect(s.tasks.b?.sprintId).toBe('s2');
  });
});

describe('rules', () => {
  it('apply deterministically without duplicates', () => {
    const events = [
      ...baseTeam(),
      ev('rule.upsert', 'lead', 'r1', {
        name: 'Done → unassign',
        enabled: true,
        trigger: { type: 'task.moved', toStatus: 'done' },
        conditions: [],
        actions: [
          { type: 'setAssignee', userId: null },
          { type: 'addLabel', label: 'shipped' },
          { type: 'notify', target: 'lead' },
        ],
      }),
      task('t1', 'lead', { assigneeId: 'ann' }),
      ev('task.move', 'ann', 't1', { status: 'done', order: 'V' }),
      ev('task.move', 'lead', 't1', { status: 'done', order: 'W' }), // перестановка — не тригер
    ];
    const s = replay(events);
    expect(s.tasks.t1?.assigneeId).toBeNull();
    expect(s.tasks.t1?.labels).toEqual(['shipped']);
    expect(s.notifications.lead?.filter((n) => n.kind === 'rule')).toHaveLength(1);
    expect(JSON.stringify(replay(shuffle(events, 7)))).toBe(JSON.stringify(s));
  });

  it('respects conditions', () => {
    const s = replay([
      ...baseTeam(),
      ev('rule.upsert', 'lead', 'r1', {
        name: 'P0 → bob',
        enabled: true,
        trigger: { type: 'task.created' },
        conditions: [{ field: 'priority', op: 'eq', value: 0 }],
        actions: [{ type: 'setAssignee', userId: 'bob' }],
      }),
      task('a', 'lead', { priority: 0 }),
      task('b', 'lead', { priority: 2 }),
    ]);
    expect(s.tasks.a?.assigneeId).toBe('bob');
    expect(s.tasks.b?.assigneeId).toBeNull();
  });
});

describe('validation', () => {
  it('accepts good events and rejects malformed', () => {
    const good = task('t1');
    expect(validateEvent(good).ok).toBe(true);
    expect(validateEvent({ ...good, type: 'evil.hack' }).ok).toBe(false);
    expect(validateEvent({ ...good, actor: 'Bad Actor!' }).ok).toBe(false);
    expect(validateEvent({ ...good, payload: { ...good.payload, order: '' } }).ok).toBe(false);
    expect(validateEvent({ ...good, payload: { ...good.payload, title: 'x'.repeat(301) } }).ok).toBe(false);
    expect(
      validateEvent(ev('task.link.add', 'lead', 't1', { id: 'l', url: 'javascript:alert(1)', title: 'x' }))
        .ok,
    ).toBe(false);
    expect(validateEvent(null).ok).toBe(false);
  });
});

describe('undo', () => {
  it('inverts move/assign/update', () => {
    const s = replay([...baseTeam(), task('t1')]);
    const moves: AnyEvent[] = [
      ev('task.move', 'lead', 't1', { status: 'done', order: 'W' }),
      ev('task.assign', 'lead', 't1', { assigneeId: 'ann' }),
      ev('task.update', 'lead', 't1', { title: 'New', priority: 0 }),
    ];
    const before = JSON.stringify(s.tasks.t1);
    const inverses = moves.map((m) => {
      const inv = invert(s, m)!;
      applyEvent(s, m);
      return inv;
    });
    for (const inv of inverses.reverse()) {
      applyEvent(s, ev(inv.type, 'lead', inv.entity, inv.payload as never));
    }
    const t = s.tasks.t1!;
    const orig = JSON.parse(before);
    expect({
      status: t.status,
      assigneeId: t.assigneeId,
      title: t.title,
      priority: t.priority,
      order: t.order,
    }).toEqual({
      status: orig.status,
      assigneeId: orig.assigneeId,
      title: orig.title,
      priority: orig.priority,
      order: orig.order,
    });
  });
});
