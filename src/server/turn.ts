import type { IceServer } from '../shared/types';
import { publicIceServers, turnMode, type AppConfig, type TurnMode } from './config';

/** Global Metered relays. Username and credential are filled per game. */
export const METERED_TURN_URLS = [
  'turn:global.relay.metered.ca:80',
  'turn:global.relay.metered.ca:80?transport=tcp',
  'turn:global.relay.metered.ca:443',
  'turns:global.relay.metered.ca:443?transport=tcp',
] as const;

/** Safety cap. The credential is also deleted when the game ends. */
export const TURN_EXPIRY_SECONDS = 3 * 60 * 60;

export const TURN_REQUEST_TIMEOUT_MS = 3_000;

export type TurnIssue =
  | { ok: true; username: string; password: string; iceServers?: IceServer[] }
  | { ok: false; reason: 'unconfigured' | 'timeout' | 'http' | 'bad_response' | 'network'; status?: number };

export type TurnClient = {
  mode: TurnMode;
  issue(label: string): Promise<TurnIssue>;
  revoke(username: string): void;
};

export type TurnFetch = typeof fetch;

export function meteredIceServers(config: AppConfig, username: string, password: string): IceServer[] {
  return [
    ...publicIceServers(config),
    ...METERED_TURN_URLS.map((urls) => ({ urls, username, credential: password })),
  ];
}

export function createTurnClient(config: AppConfig, fetchImpl: TurnFetch = fetch): TurnClient {
  const mode = turnMode(config);
  return {
    mode,
    async issue(label: string) {
      if (mode === 'cloudflare') {
        const issued = await createCloudflareIceServers({
          keyId: config.cloudflareTurnKeyId,
          apiToken: config.cloudflareTurnApiToken,
          fetchImpl,
        });
        if (issued.ok || !config.meteredDomain || !config.meteredSecretKey) return issued;
        const fallback = await createMeteredCredential({
          domain: config.meteredDomain,
          secretKey: config.meteredSecretKey,
          label,
          fetchImpl,
        });
        return fallback.ok ? fallback : issued;
      }
      return createMeteredCredential({
        domain: config.meteredDomain,
        secretKey: config.meteredSecretKey,
        label,
        fetchImpl,
      });
    },
    revoke(username: string) {
      if (mode === 'static' || mode === 'none') return;
      void deleteMeteredCredential({
        domain: config.meteredDomain,
        secretKey: config.meteredSecretKey,
        username,
        fetchImpl,
      });
    },
  };
}

export async function createCloudflareIceServers(opts: {
  keyId: string;
  apiToken: string;
  fetchImpl?: TurnFetch;
  timeoutMs?: number;
}): Promise<TurnIssue> {
  const keyId = opts.keyId.trim();
  const apiToken = opts.apiToken.trim();
  if (!keyId || !apiToken) return { ok: false, reason: 'unconfigured' };
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiToken}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ ttl: TURN_EXPIRY_SECONDS }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? TURN_REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) return { ok: false, reason: 'http', status: response.status };
    const body = (await response.json().catch(() => null)) as { iceServers?: unknown } | null;
    const iceServers = sanitizeIceServers(body?.iceServers);
    if (!iceServers.some((server) => JSON.stringify(server.urls).includes('turn'))) {
      return { ok: false, reason: 'bad_response' };
    }
    return { ok: true, username: '', password: '', iceServers };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, reason: 'timeout' };
    return { ok: false, reason: 'network' };
  }
}

function sanitizeIceServers(raw: unknown): IceServer[] {
  if (!Array.isArray(raw)) return [];
  const servers: IceServer[] = [];
  for (const entry of raw.slice(0, 20)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as { urls?: unknown; username?: unknown; credential?: unknown };
    const urls = (Array.isArray(record.urls) ? record.urls : [record.urls])
      .filter((url): url is string => typeof url === 'string')
      .map((url) => url.trim())
      .filter((url) => /^(stun|turn|turns):[^\s]+$/.test(url))
      .slice(0, 20);
    if (urls.length === 0) continue;
    const server: IceServer = { urls: urls.length === 1 ? urls[0]! : urls };
    if (typeof record.username === 'string' && record.username) server.username = record.username;
    if (typeof record.credential === 'string' && record.credential) server.credential = record.credential;
    servers.push(server);
  }
  return servers;
}

export async function createMeteredCredential(opts: {
  domain: string;
  secretKey: string;
  label: string;
  fetchImpl?: TurnFetch;
  timeoutMs?: number;
}): Promise<TurnIssue> {
  const url = credentialUrl(opts.domain, opts.secretKey);
  if (!url) return { ok: false, reason: 'unconfigured' };
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        expiryInSeconds: TURN_EXPIRY_SECONDS,
        label: credentialLabel(opts.label),
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? TURN_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return { ok: false, reason: 'http', status: response.status };
    const body = await readJson(response);
    if (!body || typeof body.username !== 'string' || typeof body.password !== 'string') {
      return { ok: false, reason: 'bad_response' };
    }
    if (!body.username || !body.password) return { ok: false, reason: 'bad_response' };
    return { ok: true, username: body.username, password: body.password };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, reason: 'timeout' };
    return { ok: false, reason: 'network' };
  }
}

/** Best-effort and idempotent. A missing credential (400) is success. Never throws. */
export async function deleteMeteredCredential(opts: {
  domain: string;
  secretKey: string;
  username: string;
  fetchImpl?: TurnFetch;
}): Promise<void> {
  const url = credentialUrl(opts.domain, opts.secretKey);
  if (!url || !opts.username) return;
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    await fetchImpl(url, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username: opts.username }),
      signal: AbortSignal.timeout(TURN_REQUEST_TIMEOUT_MS),
    });
  } catch {
    // The three-hour expiry is the backstop when Metered is unreachable.
  }
}

function credentialUrl(domain: string, secretKey: string): string | null {
  const host = domain.trim();
  const secret = secretKey.trim();
  if (!host || !secret || host.includes('/') || host.includes('?') || host.includes('@')) return null;
  return `https://${host}/api/v1/turn/credential?secretKey=${encodeURIComponent(secret)}`;
}

function credentialLabel(label: string): string {
  const cleaned = label.replace(/[\u0000-\u001f]/g, '').slice(0, 99);
  return cleaned || 'game';
}

async function readJson(response: Response): Promise<{ username?: unknown; password?: unknown } | null> {
  try {
    const body = (await response.json()) as { username?: unknown; password?: unknown };
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}
