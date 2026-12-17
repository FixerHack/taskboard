// Вхід через Google без бекенду: OAuth 2.0 implicit flow у спливаючому вікні.
// Токен доступу живе ~1 год; оновлення — повторний вхід (той самий акаунт, без згоди вдруге).
import { SyncError } from './adapter';

export const GOOGLE_SCOPES = 'https://www.googleapis.com/auth/spreadsheets openid email';

export interface GoogleToken {
  accessToken: string;
  expiresAt: number;
}

export function redirectUri(): string {
  return new URL(`${import.meta.env.BASE_URL}oauth.html`, location.origin).href;
}

/** Client ID OAuth: з налаштувань збірки або вказаний вручну. Публічний, не секрет. */
export function defaultClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '';
}

export const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

function randomState(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Відкриває вікно входу. Викликати СИНХРОННО з обробника кліку: інакше браузер заблокує вікно.
 */
export function signInWithGoogle(clientId: string, loginHint?: string): Promise<GoogleToken> {
  if (!CLIENT_ID_RE.test(clientId)) return Promise.reject(new SyncError('Invalid Google Client ID', 400));
  const state = randomState();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: GOOGLE_SCOPES,
    include_granted_scopes: 'true',
    state,
    ...(loginHint ? { login_hint: loginHint } : { prompt: 'select_account' }),
  }).toString();
  const popup = window.open(url.href, 'taskboard-google', 'popup,width=500,height=650');
  if (!popup) return Promise.reject(new SyncError('popup-blocked', 0));
  return new Promise((resolve, reject) => {
    const ch = new BroadcastChannel('taskboard-oauth');
    const done = () => {
      clearTimeout(timer);
      ch.close();
    };
    const timer = setTimeout(() => {
      done();
      reject(new SyncError('sign-in-timeout', 0));
    }, 5 * 60_000);
    ch.onmessage = (e: MessageEvent) => {
      const m = e.data as {
        type?: string;
        state?: string;
        accessToken?: string;
        expiresIn?: number;
        scope?: string;
        error?: string;
      };
      if (m?.type !== 'taskboard-oauth' || m.state !== state) return;
      done();
      if (m.error || !m.accessToken) return reject(new SyncError(m.error || 'sign-in-failed', 401));
      if (!m.scope?.includes('spreadsheets')) return reject(new SyncError('scope-denied', 403));
      resolve({ accessToken: m.accessToken, expiresAt: Date.now() + (m.expiresIn || 3600) * 1000 });
    };
  });
}
