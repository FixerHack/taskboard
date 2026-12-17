import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import uk from '../src/i18n/uk.json';
import en from '../src/i18n/en.json';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : [];
  });
}

describe('i18n', () => {
  it('uk та en мають однаковий набір ключів', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(uk).sort());
  });

  it('кожен статичний ключ t(...) з коду є в словнику', () => {
    const used = new Set<string>();
    for (const f of files(join(__dirname, '../src'))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(['"]([a-zA-Z0-9_.]+)['"]/g)) used.add(m[1]!);
    }
    const missing = [...used].filter((k) => !(k in uk));
    expect(missing).toEqual([]);
  });

  it('плейсхолдери {x} збігаються між мовами', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const diff = Object.keys(uk).filter(
      (k) =>
        JSON.stringify(ph((uk as Record<string, string>)[k]!)) !==
        JSON.stringify(ph((en as Record<string, string>)[k]!)),
    );
    expect(diff).toEqual([]);
  });
});
