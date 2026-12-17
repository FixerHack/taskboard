// Hash-роутер: GitHub Pages не має SPA fallback, тому маршрути живуть у location.hash.
import { useEffect, useState } from 'preact/hooks';

export interface Route {
  path: string;
  parts: string[];
  query: URLSearchParams;
  /** Вихідний location.hash, з якого розібрано маршрут. */
  raw: string;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/';
  const [path = '/', qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { path: '/' + parts.join('/'), parts, query: new URLSearchParams(qs), raw: hash };
}

export function currentRoute(): Route {
  return parseHash(location.hash);
}

export function href(path: string, query?: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {}))
    if (v !== null && v !== undefined && v !== '') q.set(k, v);
  const qs = q.toString();
  return '#' + path + (qs ? '?' + qs : '');
}

export function navigate(
  path: string,
  query?: Record<string, string | null | undefined>,
  replace = false,
): void {
  const h = href(path, query);
  if (replace) history.replaceState(null, '', h);
  else location.hash = h;
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Змінює лише query поточного маршруту (напр. відкрита задача). */
export function setQuery(patch: Record<string, string | null>, replace = false): void {
  const r = currentRoute();
  const q: Record<string, string> = {};
  r.query.forEach((v, k) => (q[k] = v));
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete q[k];
    else q[k] = v;
  }
  navigate(r.path, q, replace);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    // Новий об'єкт лише якщо хеш справді змінився — без зайвих перерендерів.
    const on = () => setRoute((prev) => (prev.raw === location.hash ? prev : currentRoute()));
    window.addEventListener('hashchange', on);
    // Хеш міг змінитися між рендером і підпискою (ефекти запускаються після відмальовування).
    on();
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
