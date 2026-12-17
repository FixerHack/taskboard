// Перевірка структури подій з ненадійних джерел (pull з GitHub, імпорт JSON).
import { EVENT_TYPES, type AnyEvent } from './events';
import { isValidKey } from './fractional-index';

export const MAX_EVENT_BYTES = 64 * 1024;
const ID_RE = /^[0-9A-Za-z:._~-]{1,80}$/;
const USER_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MIN_TS = Date.UTC(2000, 0, 1);
const MAX_TS = Date.UTC(2200, 0, 1);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 500) => typeof v === 'string' && v.length <= max;
const optStr = (v: unknown, max = 500) => v === undefined || str(v, max);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const optNum = (v: unknown) => v === undefined || num(v);
const nullableNum = (v: unknown) => v === undefined || v === null || num(v);
const strArr = (v: unknown, maxItems = 50, maxLen = 80) =>
  Array.isArray(v) && v.length <= maxItems && v.every((x) => str(x, maxLen));
const optStrArr = (v: unknown) => v === undefined || strArr(v);
const bool = (v: unknown) => typeof v === 'boolean';
const optBool = (v: unknown) => v === undefined || bool(v);
const userId = (v: unknown) => typeof v === 'string' && USER_RE.test(v);
const nullableUser = (v: unknown) => v === null || userId(v);
const optNullableUser = (v: unknown) => v === undefined || nullableUser(v);
const color = (v: unknown) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
const optColor = (v: unknown) => v === undefined || color(v);

function estimate(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  return (
    isObj(v) &&
    (v.unit === 'h' || v.unit === 'pt') &&
    num(v.value) &&
    (v.value as number) >= 0 &&
    (v.value as number) <= 10000
  );
}
function priority(v: unknown) {
  return v === undefined || v === 0 || v === 1 || v === 2 || v === 3;
}
function recurrence(v: unknown) {
  if (v === undefined || v === null) return true;
  return (
    isObj(v) &&
    (v.every === 'day' || v.every === 'week' || v.every === 'month') &&
    Number.isInteger(v.interval) &&
    (v.interval as number) >= 1 &&
    (v.interval as number) <= 365
  );
}

function taskPatch(p: Obj): boolean {
  return (
    optStr(p.title, 300) &&
    optStr(p.descriptionMd, 20000) &&
    priority(p.priority) &&
    optStrArr(p.labels) &&
    nullableNum(p.dueAt) &&
    estimate(p.estimate) &&
    (p.parentId === undefined || p.parentId === null || str(p.parentId, 80)) &&
    optStrArr(p.blockedBy) &&
    (p.sprintId === undefined || p.sprintId === null || str(p.sprintId, 80)) &&
    optBool(p.milestone) &&
    recurrence(p.recurrence) &&
    optStr(p.projectId, 80)
  );
}

const isRole = (v: unknown): boolean => v === 'admin' || v === 'lead' || v === 'member' || v === 'viewer';

const PAYLOAD_CHECKS: Record<string, (p: Obj) => boolean> = {
  'team.create': (p) =>
    str(p.name, 100) &&
    str(p.leadName, 100) &&
    color(p.color) &&
    (p.settings === undefined || isObj(p.settings)),
  'team.update': (p) => optStr(p.name, 100) && (p.settings === undefined || isObj(p.settings)),
  'team.member.add': (p) =>
    userId(p.userId) && str(p.name, 100) && isRole(p.role) && num(p.capacityHoursPerWeek) && color(p.color),
  'team.member.update': (p) =>
    userId(p.userId) &&
    optStr(p.name, 100) &&
    optColor(p.color) &&
    (p.role === undefined || isRole(p.role)) &&
    optNum(p.capacityHoursPerWeek),
  'team.member.remove': (p) => userId(p.userId),
  'team.transferLead': (p) => userId(p.userId),
  'project.create': (p) => str(p.name, 100) && color(p.color),
  'project.update': (p) => optStr(p.name, 100) && optColor(p.color) && optBool(p.archived),
  'task.create': (p) =>
    taskPatch(p) &&
    str(p.projectId, 80) &&
    str(p.title, 300) &&
    str(p.status, 40) &&
    typeof p.order === 'string' &&
    isValidKey(p.order) &&
    optNullableUser(p.assigneeId) &&
    (p.checklist === undefined || strArr(p.checklist, 100, 300)),
  'task.update': taskPatch,
  'task.move': (p) => str(p.status, 40) && typeof p.order === 'string' && isValidKey(p.order),
  'task.assign': (p) => nullableUser(p.assigneeId),
  'task.approve': (p) => str(p.status, 40),
  'task.delete': () => true,
  'task.restore': () => true,
  'task.comment': (p) => str(p.commentId, 80) && str(p.text, 10000) && (p.text as string).trim().length > 0,
  'task.comment.delete': (p) => str(p.commentId, 80),
  'task.checklist.add': (p) => str(p.itemId, 80) && str(p.text, 300),
  'task.checklist.toggle': (p) => str(p.itemId, 80) && bool(p.done),
  'task.checklist.remove': (p) => str(p.itemId, 80),
  'task.link.add': (p) =>
    str(p.id, 80) && str(p.url, 2000) && /^https?:\/\//i.test(p.url as string) && str(p.title, 300),
  'task.link.remove': (p) => str(p.linkId, 80),
  'time.log': (p) =>
    num(p.ms) && (p.ms as number) > 0 && (p.ms as number) <= 24 * 3600_000 && optStr(p.note, 300),
  'sprint.create': (p) =>
    str(p.projectId, 80) &&
    str(p.name, 100) &&
    num(p.startAt) &&
    num(p.endAt) &&
    (p.endAt as number) > (p.startAt as number),
  'sprint.start': () => true,
  'sprint.close': (p) => p.carryOverTo === null || str(p.carryOverTo, 80),
  'rule.upsert': (p) =>
    str(p.name, 100) &&
    bool(p.enabled) &&
    isObj(p.trigger) &&
    Array.isArray(p.conditions) &&
    Array.isArray(p.actions) &&
    p.actions.length <= 10,
  'rule.delete': () => true,
  'template.upsert': (p) => str(p.name, 100) && isObj(p.task),
  'template.delete': () => true,
  'filter.upsert': (p) => str(p.name, 100) && isObj(p.query),
  'filter.delete': () => true,
  'inbox.read': (p) => strArr(p.ids, 1000, 200),
};

export type ValidationResult = { ok: true; event: AnyEvent } | { ok: false; error: string };

export function validateEvent(raw: unknown): ValidationResult {
  if (!isObj(raw)) return { ok: false, error: 'not an object' };
  const { id, ts, actor, type, entity, payload, v } = raw;
  if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, error: 'bad id' };
  if (!num(ts) || (ts as number) < MIN_TS || (ts as number) > MAX_TS) return { ok: false, error: 'bad ts' };
  if (!userId(actor)) return { ok: false, error: 'bad actor' };
  if (typeof type !== 'string' || !EVENT_TYPES.has(type))
    return { ok: false, error: `unknown type ${String(type)}` };
  if (typeof entity !== 'string' || !ID_RE.test(entity)) return { ok: false, error: 'bad entity' };
  if (v !== 1) return { ok: false, error: 'bad version' };
  if (!isObj(payload)) return { ok: false, error: 'bad payload' };
  const check = PAYLOAD_CHECKS[type];
  if (!check || !check(payload)) return { ok: false, error: `invalid payload for ${type}` };
  const size = JSON.stringify(raw).length;
  if (size > MAX_EVENT_BYTES) return { ok: false, error: 'event too large' };
  return { ok: true, event: { id, ts, actor, type, entity, payload, v: 1 } as AnyEvent };
}

/** Відфільтровує валідні події, решту повертає як помилки. */
export function validateEvents(raws: unknown[]): { events: AnyEvent[]; errors: string[] } {
  const events: AnyEvent[] = [];
  const errors: string[] = [];
  for (const r of raws) {
    const res = validateEvent(r);
    if (res.ok) events.push(res.event);
    else errors.push(res.error);
  }
  return { events, errors };
}
