// Фейковий GitHub API у памʼяті: перевіряємо обмін подіями між двома клієнтами.
import { describe, expect, it } from 'vitest';
import { GitHubRepoAdapter, decodeBase64, encodeBase64, eventPath } from '../src/sync/github';
import { replay } from '../src/domain/reducer';
import { baseTeam, ev } from './helpers';
import type { AnyEvent } from '../src/domain/events';

function fakeGitHub() {
  const files = new Map<string, { sha: string; text: string }>();
  let shaN = 0;
  let treeVersion = 0;
  const calls: string[] = [];
  const users: Record<string, string> = { 'tok-lead': 'Lead', 'tok-ann': 'ann' };
  let failNextPut = false;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(status === 304 ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });

  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const token = headers.get('Authorization')?.replace('Bearer ', '') ?? '';
    calls.push(`${method} ${url.pathname}`);
    if (!users[token]) return json(401, { message: 'Bad credentials' });
    const p = url.pathname;
    if (p === '/user') return json(200, { login: users[token] });
    if (p === '/repos/o/r') return json(200, { default_branch: 'main', permissions: { push: true } });
    if (p === '/repos/o/r/branches/data') return json(200, {});
    if (p === '/repos/o/r/git/trees/data') {
      const etag = `"v${treeVersion}"`;
      if (headers.get('If-None-Match') === etag) return json(304, null);
      return json(
        200,
        { tree: [...files].map(([path, f]) => ({ path, type: 'blob', sha: f.sha })) },
        { etag },
      );
    }
    const blob = p.match(/^\/repos\/o\/r\/git\/blobs\/(.+)$/);
    if (blob) {
      const f = [...files.values()].find((x) => x.sha === blob[1]);
      return f ? json(200, { content: encodeBase64(f.text), encoding: 'base64' }) : json(404, {});
    }
    const contents = p.match(/^\/repos\/o\/r\/contents\/(.+)$/);
    if (contents) {
      const path = decodeURIComponent(contents[1]!);
      const f = files.get(path);
      if (method === 'GET')
        return f
          ? json(200, { sha: f.sha, content: encodeBase64(f.text), encoding: 'base64' })
          : json(404, { message: 'Not Found' });
      const body = JSON.parse(String(init!.body)) as { sha?: string; content: string };
      if (failNextPut) {
        failNextPut = false;
        return json(409, { message: 'conflict' });
      }
      if ((f && body.sha !== f.sha) || (!f && body.sha)) return json(409, { message: 'sha mismatch' });
      const sha = `s${++shaN}`;
      files.set(path, { sha, text: decodeBase64(body.content) });
      treeVersion++;
      return json(f ? 200 : 201, { content: { sha } });
    }
    return json(404, { message: `unhandled ${p}` });
  };
  return { fetchFn: fetchFn as typeof fetch, files, calls, conflictOnce: () => (failNextPut = true) };
}

const cfg = (token: string) => ({ owner: 'o', repo: 'r', branch: 'data', token, apiBase: 'https://gh.test' });

describe('GitHubRepoAdapter', () => {
  it('two clients exchange events via per-user files', async () => {
    const gh = fakeGitHub();
    const a = new GitHubRepoAdapter(cfg('tok-lead'), gh.fetchFn);
    const b = new GitHubRepoAdapter(cfg('tok-ann'), gh.fetchFn);
    expect((await a.verify()).login).toBe('lead');

    const leadEvents = [
      ...baseTeam(),
      ev('task.create', 'lead', 't1', {
        projectId: 'p1',
        title: 'Hi',
        status: 'todo',
        order: 'V',
        assigneeId: 'ann',
      }),
    ];
    await a.push(leadEvents);
    expect([...gh.files.keys()]).toEqual([eventPath(leadEvents[0]!)]);

    const got = (await b.pull()) as AnyEvent[];
    expect(got).toHaveLength(leadEvents.length);

    const annMove = ev('task.move', 'ann', 't1', { status: 'in_progress', order: 'V' });
    await b.push([annMove]);
    const fromAnn = (await a.pull()) as AnyEvent[];
    expect(fromAnn.map((e) => e.id)).toEqual([annMove.id]);

    // ETag: без змін — 304, жодних blob-запитів
    gh.calls.length = 0;
    expect(await a.pull()).toEqual([]);
    expect(gh.calls.filter((c) => c.includes('/blobs/'))).toHaveLength(0);

    const s1 = replay([...got, annMove]);
    const s2 = replay([...leadEvents, ...fromAnn]);
    expect(JSON.stringify(s1)).toBe(JSON.stringify(s2));
    expect(s2.tasks.t1?.status).toBe('in_progress');
  });

  it('append is idempotent and retries on sha conflict', async () => {
    const gh = fakeGitHub();
    const a = new GitHubRepoAdapter(cfg('tok-lead'), gh.fetchFn);
    const evs = baseTeam();
    await a.push(evs);
    await a.push(evs); // повтор після збою мережі — без дублікатів
    const text = [...gh.files.values()][0]!.text;
    expect(text.trim().split('\n')).toHaveLength(evs.length);
    gh.conflictOnce();
    await a.push([ev('project.create', 'lead', 'p2', { name: 'P2', color: '#000000' })]);
    expect([...gh.files.values()][0]!.text.trim().split('\n')).toHaveLength(evs.length + 1);
  });

  it('ignores events whose actor does not own the file', async () => {
    const gh = fakeGitHub();
    const forged = { ...ev('task.assign', 'lead', 't1', { assigneeId: 'ann' }) };
    gh.files.set(`events/2026-01/ann.jsonl`, { sha: 'x1', text: JSON.stringify(forged) + '\n' });
    const a = new GitHubRepoAdapter(cfg('tok-lead'), gh.fetchFn);
    expect(await a.pull()).toEqual([]);
  });

  it('a failed blob does not mark other files as read', async () => {
    const gh = fakeGitHub();
    const good = ev('task.comment', 'lead', 't1', { commentId: 'c1', text: 'hi' });
    gh.files.set(`events/2026-01/lead.jsonl`, { sha: 'g1', text: JSON.stringify(good) + '\n' });
    gh.files.set(`events/2026-01/ann.jsonl`, { sha: 'a1', text: '' });
    let failAnn = true;
    const flaky: typeof fetch = (input, init) =>
      failAnn && String(input).endsWith('/git/blobs/a1')
        ? Promise.resolve(new Response('{}', { status: 500 }))
        : gh.fetchFn(input, init);
    const a = new GitHubRepoAdapter(cfg('tok-lead'), flaky);
    await expect(a.pull()).rejects.toThrow();
    expect(a.meta.shas).toEqual({});
    expect(a.meta.etag).toBeNull();
    failAnn = false;
    expect(await a.pull()).toHaveLength(1);
  });

  it('reports bad token', async () => {
    const gh = fakeGitHub();
    const a = new GitHubRepoAdapter(cfg('nope'), gh.fetchFn);
    await expect(a.verify()).rejects.toThrow(/401/);
  });

  it('utf-8 base64 roundtrip', () => {
    const s = 'Привіт, світ! 🚀 '.repeat(5000);
    expect(decodeBase64(encodeBase64(s))).toBe(s);
  });
});
