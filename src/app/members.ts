// Додавання учасника: однакова логіка для онбордингу й налаштувань.
import { slugify } from './format';
import type { AppStore as Store } from './store';
import { t } from '../i18n';
import { MEMBER_COLORS } from '../domain/defaults';
import type { Role, State } from '../domain/types';

/** Вільний логін на основі імені: petro, petro-2, petro-3… */
export function freeUserId(state: State, base: string): string {
  const members = state.team?.members ?? {};
  const root = slugify(base).slice(0, 36);
  if (!members[root]?.active) return root;
  for (let i = 2; ; i++) {
    const id = `${root}-${i}`;
    if (!members[id]?.active) return id;
  }
}

/**
 * Додає учасника й повертає його логін (або null). Явно вказаний логін, що вже зайнятий, — помилка (повертає false і показує тост),
 * а логін, згенерований з імені, отримує числовий суфікс.
 */
export function addMember(store: Store, input: { name: string; login: string; role: Role }): string | null {
  const data = store.state.data;
  const team = data.team;
  const name = input.name.trim();
  if (!team || !name) return null;
  const login = input.login.trim();
  let userId: string;
  if (login) {
    userId = slugify(login);
    if (team.members[userId]?.active) {
      store.toast(t('member.loginTaken', { login: userId }), 'error');
      return null;
    }
  } else {
    userId = freeUserId(data, name);
  }
  const applied = store.dispatch({
    type: 'team.member.add',
    entity: team.id,
    payload: {
      userId,
      name,
      role: input.role,
      capacityHoursPerWeek: 0, // людина вкаже сама в профілі, якщо захоче
      color: MEMBER_COLORS[Object.keys(team.members).length % MEMBER_COLORS.length]!,
    },
  });
  return applied.length > 0 ? userId : null;
}
