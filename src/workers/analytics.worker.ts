// Web Worker: replay і важка аналітика поза головним потоком.
import type { AnyEvent } from '../domain/events';
import { buildReport, type ReportParams } from '../analytics/report';

let events: AnyEvent[] = [];
let rev = -1;

type Msg =
  | { type: 'events'; rev: number; events: AnyEvent[] }
  | { type: 'report'; id: number; rev: number; params: ReportParams };

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  if (m.type === 'events') {
    events = m.events;
    rev = m.rev;
    return;
  }
  if (m.rev !== rev) {
    self.postMessage({ id: m.id, error: 'stale' });
    return;
  }
  try {
    self.postMessage({ id: m.id, report: buildReport(events, m.params) });
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err) });
  }
};
