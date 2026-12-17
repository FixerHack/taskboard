// Preact 11 не додає «px» до числових значень у style: `width: 28` просто ігнорується.
// Цей тест не дає повернути такі значення в JSX.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LENGTH_PROPS =
  'width|height|minWidth|minHeight|maxWidth|maxHeight|top|left|right|bottom|fontSize|lineHeight|' +
  'margin\\w*|padding\\w*|gap|borderRadius|borderWidth|inset';
// Значення властивості довжини, що не є рядком/шаблоном: число, змінна чи вираз.
const BAD = new RegExp(`\\b(${LENGTH_PROPS})\\s*:\\s*(?![\\s'"\`])[^,}\\n]+`, 'g');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

describe('inline styles', () => {
  it('length values in JSX style={{…}} carry explicit units', () => {
    const offenders: string[] = [];
    for (const f of files('src')) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/style=\{\{([\s\S]*?)\}\}/g)) {
        for (const bad of m[1]!.matchAll(BAD)) offenders.push(`${f}: ${bad[0].trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
