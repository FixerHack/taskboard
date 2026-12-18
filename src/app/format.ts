import { locale, t } from '../i18n';

const DAY = 86_400_000;

export function fmtDate(
  ts: number | null,
  opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' },
): string {
  if (ts === null) return '';
  return new Intl.DateTimeFormat(locale(), opts).format(ts);
}

export function fmtDateTime(ts: number): string {
  return new Intl.DateTimeFormat(locale(), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(ts);
}

export function fmtRelative(ts: number, now = Date.now()): string {
  const diff = ts - now;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (abs < 3600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < DAY) return rtf.format(Math.round(diff / 3600_000), 'hour');
  return rtf.format(Math.round(diff / DAY), 'day');
}

export function fmtHours(h: number): string {
  return `${Math.round(h * 10) / 10} ${t('unit.h')}`;
}

export function fmtDuration(ms: number): string {
  const m = Math.round(ms / 60_000);
  const h = Math.floor(m / 60);
  return h ? `${h}${t('unit.h')} ${m % 60}${t('unit.m')}` : `${m}${t('unit.m')}`;
}

export function fmtPct(x: number): string {
  return `${Math.round(x)}%`;
}

export function toDateInput(ts: number | null): string {
  if (ts === null) return '';
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Дата з <input type=date> → кінець дня (локальний час). */
export function fromDateInput(v: string): number | null {
  if (!v) return null;
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 23, 59, 0, 0).getTime();
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

// Транслітерація (спрощена офіційна українська) — щоб «Петро» ставав «petro», а не «user».
const TRANSLIT: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'h',
  ґ: 'g',
  д: 'd',
  е: 'e',
  є: 'ie',
  ж: 'zh',
  з: 'z',
  и: 'y',
  і: 'i',
  ї: 'i',
  й: 'i',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ь: '',
  ю: 'iu',
  я: 'ia',
  ы: 'y',
  э: 'e',
  ё: 'io',
  ъ: '',
  ʼ: '',
  "'": '',
  '’': '',
};

/** На початку слова (офіційна транслітерація): Євген → Yevhen, Юлія → Yuliia, Їжак → Yizhak. */
const TRANSLIT_FIRST: Record<string, string> = { є: 'ye', ї: 'yi', й: 'y', ю: 'yu', я: 'ya' };

export function slugify(s: string): string {
  const chars = [...s.toLowerCase().trim()];
  return (
    chars
      .map(
        (ch, i) =>
          (i === 0 || !/[\p{L}'’ʼ]/u.test(chars[i - 1]!) ? TRANSLIT_FIRST[ch] : undefined) ??
          TRANSLIT[ch] ??
          ch,
      )
      .join('')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'user'
  );
}

export const PRIORITY_COLORS = ['#ef4444', '#f97316', '#3b82f6', '#9ca3af'];
