import type { AnyEvent, EventType, PayloadMap } from '../src/domain/events';

let seq = 0;
export const T0 = Date.UTC(2026, 0, 5, 9); // понеділок
export const DAY = 86_400_000;

export function ev<T extends EventType>(
  type: T,
  actor: string,
  entity: string,
  payload: PayloadMap[T],
  ts?: number,
): AnyEvent {
  seq++;
  const t = ts ?? T0 + seq * 1000;
  return { id: `E${String(seq).padStart(8, '0')}`, ts: t, actor, type, entity, payload, v: 1 } as AnyEvent;
}

/** Команда: lead "lead", members "ann", "bob", viewer "vic", проєкт "p1". */
export function baseTeam(ts = T0): AnyEvent[] {
  return [
    ev('team.create', 'lead', 'team1', { name: 'Team', leadName: 'Lead', color: '#6366f1' }, ts),
    ev(
      'team.member.add',
      'lead',
      'team1',
      { userId: 'ann', name: 'Ann', role: 'member', capacityHoursPerWeek: 40, color: '#0ea5e9' },
      ts + 1,
    ),
    ev(
      'team.member.add',
      'lead',
      'team1',
      { userId: 'bob', name: 'Bob', role: 'member', capacityHoursPerWeek: 20, color: '#10b981' },
      ts + 2,
    ),
    ev(
      'team.member.add',
      'lead',
      'team1',
      { userId: 'vic', name: 'Vic', role: 'viewer', capacityHoursPerWeek: 0, color: '#f59e0b' },
      ts + 3,
    ),
    ev('project.create', 'lead', 'p1', { name: 'Project', color: '#6366f1' }, ts + 4),
  ];
}

export function shuffle<T>(arr: T[], seed: number): T[] {
  const a = [...arr];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
