import { describe, expect, it } from 'vitest';
import { slugify } from '../src/app/format';
import { freeUserId } from '../src/app/members';
import { replay } from '../src/domain/reducer';
import { baseTeam, ev } from './helpers';

describe('member logins', () => {
  it('transliterates Ukrainian names instead of falling back to "user"', () => {
    expect(slugify('Петро')).toBe('petro');
    expect(slugify('Іван Франко')).toBe('ivan-franko');
    expect(slugify('Юлія')).toBe('yuliia');
    expect(slugify('Ярослав Яковенко')).toBe('yaroslav-yakovenko');
    expect(slugify('Євгенія')).toBe('yevheniia');
    expect(slugify('Андрій Їжак')).toBe('andrii-yizhak');
    expect(slugify("Мар'яна")).toBe('mariana');
    expect(slugify('Олексій')).toBe('oleksii');
    expect(slugify('  John.Smith ')).toBe('john.smith');
    expect(slugify('🙂')).toBe('user');
  });

  it('picks a free login when the name-based one is taken', () => {
    const s = replay([
      ...baseTeam(),
      ev('team.member.add', 'lead', 'team1', {
        userId: 'petro',
        name: 'Петро',
        role: 'member',
        capacityHoursPerWeek: 0,
        color: '#000000',
      }),
    ]);
    expect(freeUserId(s, 'Петро')).toBe('petro-2');
    expect(freeUserId(s, 'Іван')).toBe('ivan');
    expect(freeUserId(s, 'Ann')).toBe('ann-2'); // ann уже є в baseTeam
  });
});
