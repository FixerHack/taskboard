import uk from './uk.json';
import en from './en.json';

export type Lang = 'uk' | 'en';
type Dict = Record<string, string>;
const DICTS: Record<Lang, Dict> = { uk, en };

let lang: Lang =
  ((typeof localStorage !== 'undefined' && localStorage.getItem('lang')) as Lang | null) || 'uk';
if (!DICTS[lang]) lang = 'uk';

export function getLang(): Lang {
  return lang;
}

export function setLang(l: Lang): void {
  lang = l;
  localStorage.setItem('lang', l);
  document.documentElement.lang = l;
  location.reload();
}

/** Переклад з підстановкою {name}. Відсутній ключ → українська → сам ключ. */
export function t(key: string, params?: Record<string, string | number>): string {
  let s = DICTS[lang][key] ?? DICTS.uk[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export function locale(): string {
  return lang === 'uk' ? 'uk-UA' : 'en-US';
}
