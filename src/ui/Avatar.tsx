import { initials } from '../app/format';
import type { Member } from '../domain/types';

export function Avatar({
  member,
  size = 22,
  userId,
}: {
  member: Member | undefined;
  size?: number;
  userId?: string | null;
}) {
  if (!member) {
    return (
      <span
        class="avatar avatar--empty"
        style={{ width: `${size}px`, height: `${size}px` }}
        title={userId ?? ''}
        aria-label={userId ?? ''}
      >
        {userId ? userId[0]!.toUpperCase() : '?'}
      </span>
    );
  }
  return (
    <span
      class="avatar"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        background: member.color,
        fontSize: `${Math.round(size * 0.42)}px`,
      }}
      title={member.name}
      aria-label={member.name}
    >
      {initials(member.name)}
    </span>
  );
}
