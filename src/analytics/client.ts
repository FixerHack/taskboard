// Клієнт воркера аналітики з кешем за (ревізія журналу + параметри).
import type { AppStore } from '../app/store';
import type { Report, ReportParams } from './report';

let worker: Worker | null = null;
let sentRev = -1;
let seq = 0;
const pending = new Map<number, { resolve: (r: Report) => void; reject: (e: Error) => void }>();
const cache = new Map<string, Report>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('../workers/analytics.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; report?: Report; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.report) p.resolve(e.data.report);
      else p.reject(new Error(e.data.error ?? 'worker error'));
    };
  }
  return worker;
}

export function requestReport(store: AppStore, params: ReportParams): Promise<Report> {
  const key = `${store.revision}|${JSON.stringify(params)}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const w = getWorker();
  if (sentRev !== store.revision) {
    w.postMessage({ type: 'events', rev: store.revision, events: store.allEvents() });
    sentRev = store.revision;
    cache.clear();
  }
  const id = ++seq;
  return new Promise<Report>((resolve, reject) => {
    pending.set(id, {
      resolve: (r) => {
        cache.set(key, r);
        if (cache.size > 20) cache.delete(cache.keys().next().value!);
        resolve(r);
      },
      reject,
    });
    w.postMessage({ type: 'report', id, rev: store.revision, params });
  });
}
