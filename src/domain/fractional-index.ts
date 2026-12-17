// Fractional indexing: рядкові ключі порядку, що лексикографічно сортуються.
// Переміщення картки змінює лише її ключ, а не всю колонку.
// Інваріант: ключ непорожній і не закінчується на '0'.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function digit(c: string | undefined): number {
  if (c === undefined) return 0;
  const i = DIGITS.indexOf(c);
  if (i < 0) throw new Error(`Invalid order key char: ${c}`);
  return i;
}

function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) throw new Error(`midpoint: ${a} >= ${b}`);
  if (b !== null) {
    let n = 0;
    while (n < b.length && (a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? digit(a[0]) : 0;
  const db = b !== null ? digit(b[0]) : DIGITS.length;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]!;
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da]! + midpoint(a.slice(1), null);
}

export function isValidKey(k: string): boolean {
  return k.length > 0 && k.length < 512 && !k.endsWith('0') && [...k].every((c) => DIGITS.includes(c));
}

/** Ключ строго між a і b (null — межа відсутня). */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null && b !== null && a >= b) {
    // Конфлікт (однакові ключі від паралельних переміщень) — ставимо одразу після a.
    return midpoint(a, null);
  }
  return midpoint(a ?? '', b);
}

/** n рівномірно розподілених ключів між a і b. */
export function keysBetween(a: string | null, b: string | null, n: number): string[] {
  if (n <= 0) return [];
  if (n === 1) return [keyBetween(a, b)];
  const mid = Math.floor(n / 2);
  const m = keyBetween(a, b);
  return [...keysBetween(a, m, mid), m, ...keysBetween(m, b, n - mid - 1)];
}
