// GitHubRepoAdapter: журнал подій у гілці репозиторію через GitHub REST API.
// Кожен учасник пише лише у свій файл events/<YYYY-MM>/<userId>.jsonl → немає конфліктів злиття.
import type { AnyEvent } from '../domain/events';
import type { SyncAdapter } from './adapter';

export interface GitHubConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
  apiBase?: string;
}

export interface SyncMeta {
  etag: string | null;
  /** path → blob sha, який уже завантажено */
  shas: Record<string, string>;
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly resetAt: number | null = null,
  ) {
    super(message);
  }
  get rateLimited(): boolean {
    return this.resetAt !== null;
  }
}

const FILE_RE = /^events\/(\d{4}-\d{2})\/([a-z0-9][a-z0-9._-]{0,63})\.jsonl$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function decodeBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function monthOf(ts: number): string {
  return new Date(ts).toISOString().slice(0, 7);
}

export function eventPath(e: { ts: number; actor: string }): string {
  return `events/${monthOf(e.ts)}/${e.actor}.jsonl`;
}

export function parseJsonl(text: string): unknown[] {
  const out: unknown[] = [];
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l) continue;
    try {
      out.push(JSON.parse(l));
    } catch {
      /* пошкоджений рядок пропускаємо */
    }
  }
  return out;
}

export class GitHubRepoAdapter implements SyncAdapter {
  meta: SyncMeta = { etag: null, shas: {} };
  private api: string;

  constructor(
    readonly cfg: GitHubConfig,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {
    if (!NAME_RE.test(cfg.owner) || !NAME_RE.test(cfg.repo) || !/^[A-Za-z0-9._/-]{1,100}$/.test(cfg.branch)) {
      throw new Error('Invalid repository settings');
    }
    this.api = (cfg.apiBase ?? 'https://api.github.com').replace(/\/$/, '');
  }

  private repoUrl(path: string): string {
    return `${this.api}/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}${path}`;
  }

  private async req(url: string, init: RequestInit = {}, okStatuses: number[] = []): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/vnd.github+json');
    headers.set('Authorization', `Bearer ${this.cfg.token}`);
    headers.set('X-GitHub-Api-Version', '2022-11-28');
    if (init.body) headers.set('Content-Type', 'application/json');
    const res = await this.fetchFn(url, { ...init, headers, cache: 'no-store' });
    if (res.ok || okStatuses.includes(res.status)) return res;
    const remaining = res.headers.get('x-ratelimit-remaining');
    const reset = res.headers.get('x-ratelimit-reset');
    const retryAfter = res.headers.get('retry-after');
    let resetAt: number | null = null;
    if ((res.status === 403 || res.status === 429) && (remaining === '0' || retryAfter)) {
      resetAt = retryAfter ? Date.now() + Number(retryAfter) * 1000 : Number(reset) * 1000;
    }
    let msg = `GitHub ${res.status}`;
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) msg += `: ${body.message}`;
    } catch {
      /* без тіла */
    }
    throw new GitHubError(msg, res.status, resetAt);
  }

  /** Перевіряє токен і доступ; створює гілку даних за потреби. Повертає login. */
  async verify(): Promise<{ login: string; canPush: boolean; createdBranch: boolean }> {
    const user = (await (await this.req(`${this.api}/user`)).json()) as { login: string };
    const repo = (await (await this.req(this.repoUrl(''))).json()) as {
      default_branch: string;
      permissions?: { push?: boolean };
    };
    const canPush = repo.permissions?.push ?? false;
    const br = await this.req(this.repoUrl(`/branches/${encodeURIComponent(this.cfg.branch)}`), {}, [404]);
    let createdBranch = false;
    if (br.status === 404) {
      if (!canPush) throw new GitHubError('No write access to create data branch', 403);
      let base = await this.req(
        this.repoUrl(`/git/ref/heads/${encodeURIComponent(repo.default_branch)}`),
        {},
        [404, 409],
      );
      if (base.status !== 200) {
        // Порожній репозиторій — створюємо перший коміт
        await this.req(this.repoUrl('/contents/README.md'), {
          method: 'PUT',
          body: JSON.stringify({
            message: 'chore: init TaskBoard data repo',
            content: encodeBase64('# TaskBoard data\n'),
          }),
        });
        base = await this.req(this.repoUrl(`/git/ref/heads/${encodeURIComponent(repo.default_branch)}`));
      }
      const sha = ((await base.json()) as { object: { sha: string } }).object.sha;
      await this.req(this.repoUrl('/git/refs'), {
        method: 'POST',
        body: JSON.stringify({ ref: `refs/heads/${this.cfg.branch}`, sha }),
      });
      createdBranch = true;
    }
    return { login: user.login.toLowerCase(), canPush, createdBranch };
  }

  /** Завантажує лише змінені файли (Trees API + ETag). */
  async pull(): Promise<unknown[]> {
    const headers: Record<string, string> = {};
    if (this.meta.etag) headers['If-None-Match'] = this.meta.etag;
    const res = await this.req(
      this.repoUrl(`/git/trees/${encodeURIComponent(this.cfg.branch)}?recursive=1`),
      { headers },
      [304],
    );
    if (res.status === 304) return [];
    const etag = res.headers.get('etag');
    const tree = (await res.json()) as {
      tree: { path: string; type: string; sha: string }[];
      truncated?: boolean;
    };
    const out: unknown[] = [];
    const changed = tree.tree.filter(
      (n) => n.type === 'blob' && FILE_RE.test(n.path) && this.meta.shas[n.path] !== n.sha,
    );
    // Обмежена паралельність, щоб не впертись у secondary rate limit.
    // sha/etag фіксуються лише після успіху всіх файлів: інакше збій одного blob
    // назавжди «сховав» би події вже прочитаних файлів.
    const seen: Record<string, string> = {};
    const queue = [...changed];
    const worker = async () => {
      for (let n = queue.shift(); n; n = queue.shift()) {
        const owner = FILE_RE.exec(n.path)![2]!;
        const text = await this.readBlob(n.sha);
        for (const ev of parseJsonl(text)) {
          // Події в чужому файлі ігноруємо: автор = власник файлу
          if ((ev as { actor?: unknown })?.actor === owner) out.push(ev);
        }
        seen[n.path] = n.sha;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    Object.assign(this.meta.shas, seen);
    this.meta.etag = etag;
    return out;
  }

  private async readBlob(sha: string): Promise<string> {
    const res = await this.req(this.repoUrl(`/git/blobs/${sha}`));
    const blob = (await res.json()) as { content: string; encoding: string };
    return blob.encoding === 'base64' ? decodeBase64(blob.content) : blob.content;
  }

  /** Дописує події у файли автора (append). При конфлікті sha — повтор. */
  async push(events: AnyEvent[]): Promise<void> {
    const byPath = new Map<string, AnyEvent[]>();
    for (const e of events) {
      const p = eventPath(e);
      byPath.set(p, [...(byPath.get(p) ?? []), e]);
    }
    for (const [path, list] of byPath) {
      for (let attempt = 0; ; attempt++) {
        try {
          await this.appendFile(path, list);
          break;
        } catch (err) {
          if (err instanceof GitHubError && (err.status === 409 || err.status === 422) && attempt < 3)
            continue;
          throw err;
        }
      }
    }
  }

  private async appendFile(path: string, events: AnyEvent[]): Promise<void> {
    const url = this.repoUrl(`/contents/${path.split('/').map(encodeURIComponent).join('/')}`);
    const res = await this.req(`${url}?ref=${encodeURIComponent(this.cfg.branch)}`, {}, [404]);
    let existing = '';
    let sha: string | undefined;
    if (res.status === 200) {
      const file = (await res.json()) as { sha: string; content?: string; encoding?: string };
      sha = file.sha;
      existing =
        file.content && file.encoding === 'base64'
          ? decodeBase64(file.content)
          : await this.readBlob(file.sha);
    }
    const have = new Set(parseJsonl(existing).map((e) => (e as { id?: string })?.id));
    const fresh = events.filter((e) => !have.has(e.id));
    if (fresh.length === 0) return;
    const text =
      (existing && !existing.endsWith('\n') ? existing + '\n' : existing) +
      fresh.map((e) => JSON.stringify(e)).join('\n') +
      '\n';
    const body: Record<string, unknown> = {
      message: `events: ${fresh.length} from ${fresh[0]!.actor}`,
      content: encodeBase64(text),
      branch: this.cfg.branch,
    };
    if (sha) body.sha = sha;
    const put = await this.req(url, { method: 'PUT', body: JSON.stringify(body) });
    const out = (await put.json()) as { content?: { sha?: string } };
    // Власний файл уже маємо локально — не перезавантажувати при наступному pull
    if (out.content?.sha) this.meta.shas[path] = out.content.sha;
  }
}
