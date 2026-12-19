import { io, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, turnMode } from '../src/server/config';
import { startServer, type RunningServer } from '../src/server/create-server';
import type { IceServer, SessionInfo } from '../src/shared/types';
import {
  METERED_TURN_URLS,
  TURN_EXPIRY_SECONDS,
  createCloudflareIceServers,
  createMeteredCredential,
  deleteMeteredCredential,
  meteredIceServers,
} from '../src/server/turn';

const secret = 'metered-secret-key-do-not-leak';

describe('metered turn client', () => {
  it('posts a three-hour credential and keeps the secret out of the result', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(
        JSON.stringify({
          username: 'metered-user',
          password: 'metered-pass',
          apiKey: 'cred-api-key',
          expiryInSeconds: TURN_EXPIRY_SECONDS,
          label: 'game-1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await createMeteredCredential({
      domain: 'yap.metered.live',
      secretKey: `${secret}+/=`,
      label: `game-1${'x'.repeat(120)}`,
      fetchImpl,
    });

    expect(result).toEqual({ ok: true, username: 'metered-user', password: 'metered-pass' });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(JSON.stringify(result)).not.toContain('cred-api-key');
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.init.method).toBe('POST');
    expect(call?.url.startsWith('https://yap.metered.live/api/v1/turn/credential?secretKey=')).toBe(true);
    expect(call?.url).toContain(encodeURIComponent(`${secret}+/=`));
    expect(JSON.parse(String(call?.init.body))).toEqual({
      expiryInSeconds: TURN_EXPIRY_SECONDS,
      label: `game-1${'x'.repeat(93)}`,
    });
    const ice = meteredIceServers(loadConfig({ stunUrls: ['stun:stun.l.google.com:19302'] }), 'metered-user', 'metered-pass');
    expect(ice.map((server) => server.urls)).toEqual([['stun:stun.l.google.com:19302'], ...METERED_TURN_URLS]);
  });

  it('treats a timeout, an HTTP error, and a thrown URL as a safe failure', async () => {
    const hanging = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('The operation was aborted');
          error.name = 'TimeoutError';
          reject(error);
        });
      });
      return new Response(null, { status: 500 });
    }) as typeof fetch;
    const timedOut = await createMeteredCredential({
      domain: 'yap.metered.live',
      secretKey: secret,
      label: 'game-1',
      fetchImpl: hanging,
      timeoutMs: 20,
    });
    expect(timedOut).toEqual({ ok: false, reason: 'timeout' });
    expect(JSON.stringify(timedOut)).not.toContain(secret);

    const http = (async () => new Response('nope', { status: 400 })) as typeof fetch;
    await expect(
      createMeteredCredential({ domain: 'yap.metered.live', secretKey: secret, label: 'game-1', fetchImpl: http }),
    ).resolves.toEqual({ ok: false, reason: 'http', status: 400 });

    const exploding = (async (input: RequestInfo | URL) => {
      throw new Error(String(input));
    }) as typeof fetch;
    const failed = await createMeteredCredential({
      domain: 'yap.metered.live',
      secretKey: secret,
      label: 'game-1',
      fetchImpl: exploding,
    });
    expect(failed).toEqual({ ok: false, reason: 'network' });
    expect(JSON.stringify(failed)).not.toContain(secret);
  });

  it('deletes by username and ignores a missing credential or a network error', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 200;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(JSON.stringify({ success: status === 200, message: 'credential removed' }), { status });
    }) as typeof fetch;

    await deleteMeteredCredential({ domain: 'yap.metered.live', secretKey: secret, username: 'metered-user', fetchImpl });
    status = 400;
    await deleteMeteredCredential({ domain: 'yap.metered.live', secretKey: secret, username: 'metered-user', fetchImpl });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.init.method).toBe('DELETE');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ username: 'metered-user' });
    expect(calls[1]?.url).toContain(encodeURIComponent(secret));

    const exploding = (async (input: RequestInfo | URL) => {
      throw new Error(String(input));
    }) as typeof fetch;
    await expect(
      deleteMeteredCredential({ domain: 'yap.metered.live', secretKey: secret, username: 'metered-user', fetchImpl: exploding }),
    ).resolves.toBeUndefined();
    await expect(
      deleteMeteredCredential({ domain: 'yap.metered.live', secretKey: secret, username: '', fetchImpl: exploding }),
    ).resolves.toBeUndefined();
  });

  it('classifies turn mode without leaking the secret into health or config', async () => {
    expect(loadConfig({ meteredDomain: 'https://Yap.metered.live/ignored' }).meteredDomain).toBe('yap.metered.live');
    expect(loadConfig({ meteredDomain: 'https://user:pass@yap.metered.live' }).meteredDomain).toBe('');
    expect(
      turnMode(
        loadConfig({
          meteredDomain: 'yap.metered.live',
          meteredSecretKey: secret,
          turnUrls: ['turn:static.example:3478'],
          turnUsername: 'static-user',
          turnCredential: 'static-turn-password',
        }),
      ),
    ).toBe('metered');
    expect(
      turnMode(
        loadConfig({
          meteredDomain: '',
          meteredSecretKey: '',
          turnUrls: ['turn:static.example:3478'],
          turnUsername: 'static-user',
          turnCredential: 'static-turn-password',
        }),
      ),
    ).toBe('static');
    expect(turnMode(loadConfig({ meteredDomain: '', meteredSecretKey: '', turnUrls: [], turnUsername: '', turnCredential: '' }))).toBe(
      'none',
    );
  });
});

describe('cloudflare turn client', () => {
  it('mints iceServers with bearer auth and keeps the token out of the result', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(
        JSON.stringify({
          iceServers: [
            { urls: ['stun:stun.cloudflare.com:3478'] },
            {
              urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:5349?transport=tcp'],
              username: 'cf-user',
              credential: 'cf-pass',
            },
            { urls: ['https://evil.example'] },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    const result = await createCloudflareIceServers({ keyId: 'key-1', apiToken: 'cf-secret-token', fetchImpl });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.iceServers).toHaveLength(2);
      expect(JSON.stringify(result)).not.toContain('cf-secret-token');
    }
    expect(calls[0]?.url).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/key-1/credentials/generate-ice-servers');
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer cf-secret-token');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ ttl: TURN_EXPIRY_SECONDS });
    expect(
      turnMode(loadConfig({ cloudflareTurnKeyId: 'key-1', cloudflareTurnApiToken: 'cf-secret-token', meteredDomain: 'yap.metered.live', meteredSecretKey: secret })),
    ).toBe('cloudflare');
  });
});


describe('turn http surface', () => {
  const running: RunningServer[] = [];
  const sockets: Socket[] = [];

  afterEach(async () => {
    for (const socket of sockets) socket.close();
    sockets.length = 0;
    for (const server of running) await server.close();
    running.length = 0;
  });

  it('serves static TURN only on the match, and reports turnMode', async () => {
    const server = await startServer({
      port: 0,
      host: '127.0.0.1',
      logLevel: 'error',
      testHooks: false,
      meteredDomain: '',
      meteredSecretKey: '',
      turnUrls: ['turn:static.example:3478'],
      turnUsername: 'static-user',
      turnCredential: 'static-turn-password',
    });
    running.push(server);

    const health = await fetch(`${server.url}/health`).then((response) => response.json());
    const config = await fetch(`${server.url}/config.json`).then((response) => response.json());
    expect(health.turnMode).toBe('static');
    expect(health.turn).toBe(true);
    expect(JSON.stringify(health)).not.toContain('static-turn-password');
    expect(JSON.stringify(config)).not.toContain('static-turn-password');
    expect(config.iceServers).toEqual([
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    ]);
    expect(config.testHooks).toBe(false);

    const white = await connect(server.url);
    const black = await connect(server.url);
    sockets.push(white.socket, black.socket);
    expect(JSON.stringify(white.session.iceServers)).not.toContain('static-turn-password');
    white.socket.emit('queue', { timeControl: '5', voice: 'listen' });
    black.socket.emit('queue', { timeControl: '5', voice: 'listen' });
    await waitFor(() => white.matched.length > 0 && black.matched.length > 0);
    expect(white.matched[0]?.iceServers).toContainEqual({
      urls: ['turn:static.example:3478'],
      username: 'static-user',
      credential: 'static-turn-password',
    });
    expect(black.matched[0]?.iceServers).toEqual(white.matched[0]?.iceServers);

    const offer = { description: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\n' } };
    const answer = { description: { type: 'answer', sdp: 'v=0\r\nanswer\r\n' } };
    const candidates = Array.from({ length: 8 }, (_, index) => ({
      candidate: {
        candidate: `candidate:${index} 1 udp 2122260223 192.0.2.${index} ${40000 + index} typ host`,
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    }));
    const blackSignals: unknown[] = [];
    const whiteSignals: unknown[] = [];
    const peerVoice: unknown[] = [];
    black.socket.on('signal', (payload: unknown) => blackSignals.push(payload));
    white.socket.on('signal', (payload: unknown) => whiteSignals.push(payload));
    black.socket.on('peer_voice', (payload: unknown) => peerVoice.push(payload));
    white.socket.emit('signal', offer);
    for (const candidate of candidates) white.socket.emit('signal', candidate);
    black.socket.emit('signal', answer);
    white.socket.emit('voice_state', { muted: false, mode: 'voice' });
    await waitFor(() => blackSignals.length === 9 && whiteSignals.length === 1 && peerVoice.length === 1);
    expect(blackSignals).toEqual([offer, ...candidates]);
    expect(whiteSignals).toEqual([answer]);
    expect(peerVoice).toEqual([{ muted: false, mode: 'voice' }]);
  });

  it('reports metered mode without calling Metered or publishing the secret', async () => {
    const logs: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      const server = await startServer({
        port: 0,
        host: '127.0.0.1',
        logLevel: 'info',
        testHooks: false,
        meteredDomain: 'https://yap.metered.live',
        meteredSecretKey: secret,
        turnUsername: '',
        turnCredential: '',
        turnUrls: [],
      });
      running.push(server);
      const healthText = await fetch(`${server.url}/health`).then((response) => response.text());
      const configText = await fetch(`${server.url}/config.json`).then((response) => response.text());
      expect(JSON.parse(healthText).turnMode).toBe('metered');
      expect(healthText).not.toContain(secret);
      expect(configText).not.toContain(secret);
      expect(configText).not.toContain('turn:');
      expect(logs.join('\n')).toContain('"turnMode":"metered"');
      expect(logs.join('\n')).not.toContain(secret);
    } finally {
      console.log = original;
    }
  });
});

type Matched = { game: { id: string }; iceServers?: IceServer[] };

async function connect(url: string) {
  const socket = io(url, { transports: ['websocket'], forceNew: true });
  const matched: Matched[] = [];
  socket.on('matched', (payload: Matched) => matched.push(payload));
  const session = await new Promise<SessionInfo>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('session timeout')), 4_000);
    socket.on('session', (info: SessionInfo) => {
      clearTimeout(timer);
      resolve(info);
    });
    socket.on('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on('connect', () => socket.emit('hello', { nickname: 'Ada' }));
  });
  return { socket, session, matched };
}

async function waitFor(check: () => boolean) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > 4_000) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
