import { describe, expect, it } from 'vitest';
import { isValidKey, keyBetween, keysBetween } from '../src/domain/fractional-index';

describe('fractional index', () => {
  it('generates ordered keys', () => {
    const a = keyBetween(null, null);
    const b = keyBetween(a, null);
    const c = keyBetween(null, a);
    const m = keyBetween(a, b);
    expect(c < a && a < m && m < b).toBe(true);
    for (const k of [a, b, c, m]) expect(isValidKey(k)).toBe(true);
  });

  it('survives many inserts at the same spot', () => {
    let lo = keyBetween(null, null);
    const hi = keyBetween(lo, null);
    for (let i = 0; i < 200; i++) {
      const k = keyBetween(lo, hi);
      expect(lo < k && k < hi).toBe(true);
      expect(isValidKey(k)).toBe(true);
      lo = k;
    }
    let h2 = hi;
    for (let i = 0; i < 200; i++) {
      const k = keyBetween(null, h2);
      expect(k < h2 && isValidKey(k)).toBe(true);
      h2 = k;
    }
  });

  it('keysBetween is sorted and unique', () => {
    const ks = keysBetween(null, null, 50);
    expect(ks).toHaveLength(50);
    expect([...ks].sort()).toEqual(ks);
    expect(new Set(ks).size).toBe(50);
  });

  it('handles equal neighbours (concurrent moves)', () => {
    const a = keyBetween(null, null);
    const k = keyBetween(a, a);
    expect(k > a).toBe(true);
  });
});
