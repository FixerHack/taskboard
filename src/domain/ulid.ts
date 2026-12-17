// Мінімальна реалізація ULID (монотонна в межах однієї мілісекунди).
const ENC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = -1;
let lastRandom: number[] = [];

function randomChars(n: number): number[] {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b % 32);
}

function encodeTime(t: number): string {
  let out = '';
  for (let i = 0; i < 10; i++) {
    out = ENC[t % 32] + out;
    t = Math.floor(t / 32);
  }
  return out;
}

export function ulid(now: number = Date.now()): string {
  if (now === lastTime) {
    // інкремент випадкової частини для монотонності
    let i = lastRandom.length - 1;
    while (i >= 0 && lastRandom[i] === 31) {
      lastRandom[i] = 0;
      i--;
    }
    if (i >= 0) lastRandom[i] = (lastRandom[i] ?? 0) + 1;
  } else {
    lastTime = now;
    lastRandom = randomChars(16);
  }
  return encodeTime(now) + lastRandom.map((d) => ENC[d]).join('');
}

/** Коротший випадковий id для дрібних сутностей (пункти чекліста, посилання). */
export function shortId(): string {
  return randomChars(10)
    .map((d) => ENC[d])
    .join('');
}
