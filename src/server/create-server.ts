import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createHttp, type Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { fillIndexHtml } from '../shared/html-locale';
import { LANG_STORAGE_KEY, LOCALES, localeFromHints, readCookie, type Locale } from '../shared/i18n';
import { isTimeControl } from '../shared/time';
import type { MoveAck, TimeControlId, VoiceMode } from '../shared/types';
import { loadConfig, turnConfigured, turnMode, type AppConfig } from './config';
import { ClipAllowance } from './clip-allowance';
import { Lobby } from './lobby';
import { PlusBilling } from './billing';
import { CreatorBook } from './creators';
import { claimCreatorCode, RateLimiter, renderCreatorPage, wouldCreateCreatorCode } from './creator-page';
import { DailyMetrics, renderStatsLogin, renderStatsPage, sealMatches, statsSeal, tokenMatches } from './metrics';
import { readPlusCookie } from './plus-cookie';
import { mountPlusRoutes } from './plus-routes';
import { liveStripeGateway, type StripeGateway } from './stripe-gateway';
import { createLogger, type Logger } from './logger';
import { systemScheduler } from './scheduler';
import { packClient, selectBody, type PackedAsset } from './static-assets';

export type RunningServer = {
  url: string;
  port: number;
  lobby: Lobby;
  close: () => Promise<void>;
};

export type StartOptions = Partial<AppConfig> & {
  listen?: boolean;
  stripe?: StripeGateway;
};

export async function startServer(overrides: StartOptions = {}): Promise<RunningServer> {
  const { listen = true, stripe, ...configOverrides } = overrides;
  const config = loadConfig(configOverrides);
  const log = createLogger(config.logLevel);
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders);

  const httpServer = createHttp(app);
  const io = new Server(httpServer, {
    cors: { origin: true, credentials: true },
    maxHttpBufferSize: 1_000_000,
    // zlib on every clock, move, and voice packet pegs the single CPU core.
    perMessageDeflate: false,
  });

  const metrics = new DailyMetrics(() => Date.now(), path.join(process.cwd(), 'data', 'stats.json'));
  const creators = new CreatorBook(() => Date.now(), path.join(process.cwd(), 'data', 'creators.json'));
  const clips = new ClipAllowance(path.join(process.cwd(), 'data', 'clips.json'));
  const billing = createBilling(config, creators, stripe);
  let lobby!: Lobby;
  lobby = new Lobby({
    config,
    now: () => Date.now(),
    random: Math.random,
    schedule: systemScheduler(),
    log,
    emit: (playerId, event, payload) => {
      const socketId = lobby.socketIdOf(playerId);
      if (socketId) io.to(socketId).emit(event, payload);
    },
    metrics,
    creators,
    clips,
  });
  billing?.setListener((entitlementId, entitled) => {
    for (const playerId of lobby.playerIdsForEntitlement(entitlementId)) lobby.setPlus(playerId, entitled);
  });

  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      const fields = {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Date.now() - started,
      };
      if (req.path === '/health') log.debug('http', fields);
      else log.info('http', fields);
    });
    next();
  });

  // Flood guard: per-IP HTTP limits. Socket.io has its own per-IP connection cap,
  // /health is Render's probe, and the Stripe webhook is signature-verified.
  const httpPerIp = new RateLimiter(240, 60 * 1000);
  const postPerIp = new RateLimiter(60, 60 * 1000);
  app.use((req, res, next) => {
    if (req.path === '/health' || req.path === '/stripe/webhook' || req.path.startsWith('/socket.io')) {
      next();
      return;
    }
    const ip = req.ip || 'unknown';
    if (!httpPerIp.allow(ip) || (req.method === 'POST' && !postPerIp.allow(ip))) {
      res.status(429).type('text').send('Too many requests');
      return;
    }
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      uptime: process.uptime(),
      ...lobby.stats(),
      turn: turnConfigured(config),
      turnMode: turnMode(config),
    });
  });

  const statsPage = (notice = '', error = '') =>
    renderStatsPage(metrics.snapshot(), {
      notice,
      error,
      creators: creators.snapshot(),
      publicUrl: config.publicUrl,
      commissionRate: config.creatorCommissionRate,
    });
  const grantStats = (res: express.Response) => {
    const secure = config.publicUrl.startsWith('https://');
    res.setHeader(
      'Set-Cookie',
      `yap_stats=${statsSeal(config.statsToken)}; HttpOnly; SameSite=Lax; Path=/stats; Max-Age=43200${secure ? '; Secure' : ''}`,
    );
  };
  const statsAuthed = (req: express.Request) => {
    if (!config.statsToken) return false;
    const header = req.get('authorization') ?? '';
    const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
    if (bearer && tokenMatches(bearer, config.statsToken)) return true;
    return sealMatches(cookieValue(req.headers.cookie, 'yap_stats'), config.statsToken);
  };

  app.get('/stats', (req, res) => {
    if (!config.statsToken) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    if (!statsAuthed(req)) {
      res.type('html').send(renderStatsLogin());
      return;
    }
    grantStats(res);
    res.type('html').send(statsPage());
  });
  app.post('/stats', express.urlencoded({ extended: false, limit: '1kb' }), (req, res) => {
    if (!config.statsToken) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!tokenMatches(token, config.statsToken) && !statsAuthed(req)) {
      res.status(401).type('html').send(renderStatsLogin('That token did not match.'));
      return;
    }
    grantStats(res);
    res.type('html').send(statsPage());
  });
  app.post('/stats/codes', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
    if (!config.statsToken) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!tokenMatches(token, config.statsToken) && !statsAuthed(req)) {
      res.status(401).type('html').send(renderStatsLogin('That token did not match.'));
      return;
    }
    const created = creators.create(req.body?.code, req.body?.label);
    grantStats(res);
    if (!created.ok) {
      res.status(400).type('html').send(statsPage('', created.reason));
      return;
    }
    const notice = created.created
      ? `Created ${created.code}.`
      : `${created.code} is already a creator code.`;
    res.type('html').send(statsPage(notice));
  });
  app.get('/stats/creators.csv', (req, res) => {
    if (!config.statsToken) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    if (!statsAuthed(req)) {
      res.status(401).type('text/plain').send('Unauthorized');
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="yapchess-creators.csv"');
    res.send(creators.csv(config.publicUrl || `${req.protocol}://${req.get('host') ?? ''}`, config.creatorCommissionRate));
  });

  app.get('/config.json', (_req, res) => {
    res.json({
      iceServers: lobby.iceServers(),
      publicUrl: config.publicUrl,
      graceMs: config.graceMs,
      flexWaitMs: config.flexWaitMs,
      testHooks: config.testHooks,
    });
  });

  if (config.testHooks) {
    app.get('/debug/invariants', (_req, res) => {
      const problems = lobby.invariants();
      res.status(problems.length > 0 ? 500 : 200).json({
        ok: problems.length === 0,
        problems,
        metrics: lobby.metrics(),
        ...lobby.stats(),
      });
    });
  }

  // Public creator page: a creator enters their name and gets their own ?ref= link.
  const creatorPerIp = new RateLimiter(10, 60 * 60 * 1000);
  const creatorGlobalNew = new RateLimiter(200, 24 * 60 * 60 * 1000);
  const creatorOrigin = (req: express.Request) =>
    config.publicUrl || `${req.protocol}://${req.get('host') ?? 'yapchess.onrender.com'}`;
  const sendCreatorPage = (res: express.Response, html: string, status = 200) => {
    res.status(status).setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('html').send(html);
  };
  app.get(['/creator', '/creator/'], (_req, res) => {
    sendCreatorPage(res, renderCreatorPage());
  });
  app.post(['/creator', '/creator/'], express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    if (!creatorPerIp.allow(req.ip || 'unknown')) {
      sendCreatorPage(res, renderCreatorPage({ result: { ok: false, reason: 'Too many tries. Please wait a bit and try again.' }, name }), 429);
      return;
    }
    if (wouldCreateCreatorCode(creators, name) && !creatorGlobalNew.allow('all')) {
      sendCreatorPage(res, renderCreatorPage({ result: { ok: false, reason: 'New creator links are paused for today. Please try again tomorrow.' }, name }), 429);
      return;
    }
    const result = claimCreatorCode(creators, name, creatorOrigin(req));
    sendCreatorPage(res, renderCreatorPage({ result, name }), result.ok ? 200 : 400);
  });

  mountPlusRoutes(app, { billing, config, log });
  mountClient(app, config, log);
  bindSockets(io, lobby, log, config, billing);
  lobby.start();

  if (config.nodeEnv === 'production' && !config.publicUrl) {
    log.warn('public_url_missing', { msg: 'Set PUBLIC_URL so invite links and social previews use the real origin.' });
  }
  const mode = turnMode(config);
  if (mode === 'none') {
    log.info('stun_only', {
      stun: config.stunUrls,
      hint: 'Set TURN_KEY_ID and TURN_KEY_API_TOKEN, or METERED_DOMAIN and METERED_SECRET_KEY, or TURN_URLS with TURN_USERNAME and TURN_CREDENTIAL, for mobile networks.',
    });
  } else {
    log.info('turn_enabled', { turnMode: mode });
  }

  if (listen) {
    await new Promise<void>((resolve) => {
      httpServer.listen(config.port, config.host, () => resolve());
    });
  }

  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  const url = `http://127.0.0.1:${port}`;
  log.info('listening', { url, testHooks: config.testHooks, graceMs: config.graceMs });

  const shutdown = async () => {
    lobby.pauseMatching();
    io.emit('server_restarting', {});
    await Promise.all([metrics.flush(), creators.flush(), clips.flush(), lobby.flushCounters()]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await closeAll(httpServer, io, lobby);
  };

  return {
    url,
    port,
    lobby,
    close: () => shutdown(),
  };
}

/**
 * Standard browser security headers on every response.
 * The CSP allows only this site's scripts, plus the two inline scripts (homepage board
 * theme, creator copy button) by hash, and WebAssembly for the Stockfish review engine.
 * If either inline script changes, update its hash here or the browser will block it.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' 'sha256-UX0a33vdmwYu20awSgMtNwjC/kdE81rljEBpu709/LA=' 'sha256-6IWXF/w/nR1h89ataCIjFHUITNNCqRane16L2pcEC9E='",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: mediastream:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  // Plus checkout and the billing portal answer with a redirect to Stripe.
  "form-action 'self' https://checkout.stripe.com https://billing.stripe.com",
  "frame-ancestors 'none'",
].join('; ');

function securityHeaders(_req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Browsers ignore HSTS on plain HTTP, so local development is unaffected.
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}

function mountClient(app: express.Express, config: AppConfig, log: Logger) {
  const clientDir = path.resolve(config.clientDir);
  const indexPath = path.join(clientDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    log.warn('client_missing', { clientDir, hint: 'Run npm run build before npm start. Dev uses Vite on :5173.' });
    return;
  }
  const template = fs.readFileSync(indexPath, 'utf8');
  const pages = new Map<Locale, string>(
    LOCALES.map((locale) => [locale, fillIndexHtml(template, locale, config.publicUrl)]),
  );
  const assets = packClient(clientDir);
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const asset = assets.get(req.path);
    if (!asset) {
      next();
      return;
    }
    sendAsset(req, res, asset);
  });
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    if (req.path.startsWith('/socket.io') || path.extname(req.path)) {
      next();
      return;
    }
    // Only the homepage is an app page. Random paths were answered with the full page,
    // which made a flood of junk URLs expensive. Unknown paths now get a tiny 404.
    if (req.path !== '/' && req.path !== '/index.html') {
      res.status(404).type('text').send('Not found');
      return;
    }
    const query = typeof req.query.lang === 'string' ? req.query.lang : null;
    const locale = localeFromHints({
      query,
      cookie: readCookie(req.headers.cookie, LANG_STORAGE_KEY),
      accept: req.get('accept-language'),
    });
    const html = pages.get(locale) ?? pages.get('en') ?? template;
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=()');
    res.type('html').send(html);
  });
}

function sendAsset(req: express.Request, res: express.Response, asset: PackedAsset) {
  const header = req.headers['accept-encoding'];
  const accept = Array.isArray(header) ? header.join(',') : header;
  const selected = selectBody(asset, accept);
  res.setHeader('Cache-Control', asset.cacheControl);
  res.setHeader('Content-Type', asset.type);
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (selected.encoding) res.setHeader('Content-Encoding', selected.encoding);
  res.send(selected.body);
}

function createBilling(config: AppConfig, creators: CreatorBook, stripe: StripeGateway | undefined): PlusBilling | null {
  if (!config.stripeSecretKey || !config.stripeWebhookSecret || !config.stripePriceId.startsWith('price_')) return null;
  const gateway = stripe ?? liveStripeGateway(config.stripeSecretKey);
  return new PlusBilling(
    gateway,
    config.stripePriceId,
    config.stripeWebhookSecret,
    config.stripeSecretKey,
    config.creatorCommissionRate,
    creators,
    () => Date.now(),
  );
}

function bindSockets(io: Server, lobby: Lobby, log: Logger, config: AppConfig, billing: PlusBilling | null) {
  const perIp = new Map<string, number>();
  io.use((socket, next) => {
    const ip = clientIp(socket.handshake.address, socket.handshake.headers['x-forwarded-for']);
    const count = perIp.get(ip) ?? 0;
    if (count >= config.maxPerIp) {
      next(new Error('too many connections'));
      return;
    }
    perIp.set(ip, count + 1);
    socket.on('disconnect', () => {
      const nextCount = (perIp.get(ip) ?? 1) - 1;
      if (nextCount <= 0) perIp.delete(ip);
      else perIp.set(ip, nextCount);
    });
    next();
  });

  io.on('connection', (socket) => {
    let playerId: string | null = null;
    log.info('connect', { socketId: socket.id });

    socket.on('hello', (payload: unknown) => {
      void (async () => {
        try {
          const access = await plusAccess(socket.handshake.headers.cookie, config, billing);
          const result = lobby.hello(socket.id, payload, access);
          playerId = result.session.id;
          if (result.replacedSocketId) {
            const previous = io.sockets.sockets.get(result.replacedSocketId);
            previous?.emit('replaced', {});
            previous?.disconnect(true);
          }
        } catch (error) {
          log.error('hello_failed', { error: errorText(error) });
          socket.emit('error', { code: 'internal', key: 'error.session', message: 'Could not start a session.' });
        }
      })();
    });

    const guard = (fn: () => void) => {
      if (!playerId) {
        socket.emit('error', { code: 'no_session', key: 'error.noSession', message: 'Still connecting…' });
        return;
      }
      try {
        fn();
      } catch (error) {
        log.error('socket_handler', { error: errorText(error), playerId });
        socket.emit('error', { code: 'internal', key: 'error.internal', message: 'Something went wrong.' });
      }
    };

    socket.on('queue', (payload: unknown) =>
      guard(() => {
        const body = asRecord(payload);
        if (!isTimeControl(body.timeControl)) {
          socket.emit('error', { code: 'bad_time', key: 'error.badTime', message: 'Pick 1, 3, 5, or 10 minutes.' });
          return;
        }
        const voice: VoiceMode = body.voice === 'listen' ? 'listen' : 'voice';
        lobby.queue(playerId as string, body.timeControl as TimeControlId, voice, body.skill);
      }),
    );
    socket.on('leave_queue', () => guard(() => lobby.leaveQueue(playerId as string)));
    socket.on('home', () => guard(() => lobby.home(playerId as string)));
    socket.on('invite_create', (payload: unknown) => guard(() => lobby.createInvite(playerId as string, payload)));
    socket.on('invite_cancel', () => guard(() => lobby.cancelInvite(playerId as string)));
    socket.on('invite_join', (payload: unknown) => guard(() => lobby.joinInvite(playerId as string, payload)));
    socket.on('move', (payload: unknown, ack?: unknown) => {
      const reply = (body: MoveAck) => {
        if (typeof ack === 'function') (ack as (value: MoveAck) => void)(body);
      };
      if (!playerId) {
        reply({ ok: false, moveId: '', ply: 0, fen: '', reason: 'no_session' });
        return;
      }
      try {
        reply(lobby.move(playerId, payload));
      } catch (error) {
        log.error('socket_handler', { error: errorText(error), playerId });
        reply({ ok: false, moveId: '', ply: 0, fen: '', reason: 'internal' });
      }
    });
    socket.on('sync', (payload: unknown) => guard(() => lobby.sync(playerId as string, payload)));
    socket.on('resign', () => guard(() => lobby.resign(playerId as string)));
    socket.on('next', () => guard(() => lobby.next(playerId as string)));
    socket.on('offer_draw', () => guard(() => lobby.offerDraw(playerId as string)));
    socket.on('respond_draw', (payload: unknown) => guard(() => lobby.respondDraw(playerId as string, payload)));
    socket.on('rematch', () => guard(() => lobby.rematch(playerId as string)));
    socket.on('block', () => guard(() => lobby.block(playerId as string)));
    socket.on('report', (payload: unknown) => guard(() => lobby.report(playerId as string, payload)));
    socket.on('reaction', (payload: unknown) => guard(() => lobby.reaction(playerId as string, payload)));
    socket.on('set_nickname', (payload: unknown) => guard(() => lobby.setNickname(playerId as string, payload)));
    socket.on('set_plus_style', (payload: unknown) => guard(() => lobby.setPlusStyle(playerId as string, payload)));
    socket.on('set_wins', (payload: unknown) => guard(() => lobby.setWins(playerId as string, payload)));
    socket.on('feature_used', (payload: unknown) => guard(() => lobby.featureUsed(playerId as string, payload)));
    socket.on('clips', (payload: unknown) => guard(() => lobby.setClips(playerId as string, payload)));
    socket.on('clip_used', (_payload: unknown, ack?: unknown) => {
      if (!playerId) {
        if (typeof ack === 'function') (ack as (value: { ok: boolean; freeClipsLeft: number | null }) => void)({ ok: false, freeClipsLeft: 0 });
        return;
      }
      const result = lobby.recordClip(playerId);
      if (typeof ack === 'function') (ack as (value: { ok: boolean; freeClipsLeft: number | null }) => void)(result);
    });
    socket.on('voice_state', (payload: unknown) => guard(() => lobby.setMuted(playerId as string, payload)));
    socket.on('signal', (payload: unknown) => guard(() => lobby.signal(playerId as string, payload)));
    socket.on('live_list', () => guard(() => lobby.liveList(playerId as string)));
    socket.on('spectate', (payload: unknown) => guard(() => lobby.spectate(playerId as string, payload)));
    socket.on('spectate_leave', () => guard(() => lobby.leaveSpectate(playerId as string)));
    socket.on('spectate_signal', (payload: unknown) => guard(() => lobby.spectateSignal(playerId as string, payload)));
    socket.on('spec_signal', (payload: unknown) => guard(() => lobby.playerSpecSignal(playerId as string, payload)));
    socket.on('count_visit', () => guard(() => lobby.countVisit(playerId as string)));
    socket.on('friend_add', (payload: unknown) => {
      if (!playerId) return;
      void lobby.addFriend(playerId, payload);
    });
    socket.on('friend_respond', (payload: unknown) => {
      if (!playerId) return;
      void lobby.respondFriend(playerId, payload);
    });
    socket.on('friend_remove', (payload: unknown) => {
      if (!playerId) return;
      void lobby.removeFriend(playerId, payload);
    });
    socket.on('friend_challenge', (payload: unknown) => {
      if (!playerId) return;
      void lobby.challengeFriend(playerId, payload);
    });
    socket.on('friend_accept', (payload: unknown) => {
      if (!playerId) return;
      void lobby.acceptChallenge(playerId, payload);
    });
    socket.on('friend_decline', (payload: unknown) => guard(() => lobby.declineChallenge(playerId as string, payload)));
    socket.on('test_set_fen', (payload: unknown) =>
      guard(() => {
        const fen = asRecord(payload).fen;
        if (typeof fen === 'string') lobby.testSetFen(playerId as string, fen);
      }),
    );

    socket.on('disconnect', (reason) => {
      log.info('disconnect', { socketId: socket.id, playerId, reason });
      lobby.disconnect(socket.id);
    });
  });
}

async function plusAccess(
  cookie: string | undefined,
  config: AppConfig,
  billing: PlusBilling | null,
): Promise<{ plus: boolean; entitlementId: string | null; founding?: boolean }> {
  if (config.plusOpen) return { plus: true, entitlementId: null };
  if (!billing) return { plus: false, entitlementId: null };
  const claim = readPlusCookie(cookie, billing.signingSecret);
  if (!claim) return { plus: false, entitlementId: null };
  try {
    const status = await Promise.race([
      billing.status(claim),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000)),
    ]);
    if (!status) return { plus: false, entitlementId: claim.entitlementId };
    return { plus: status.entitled, entitlementId: claim.entitlementId, founding: status.entitled && status.founding === true };
  } catch {
    return { plus: false, entitlementId: claim.entitlementId };
  }
}

function cookieValue(header: string | undefined, name: string): string {
  if (!header) return '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return '';
      }
    }
  }
  return '';
}

function clientIp(address: string, forwarded: string | string[] | undefined): string {
  // Trust only the hop appended by our own proxy (rightmost); earlier entries are client-supplied.
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    const hops = forwarded.split(',').map((hop) => hop.trim()).filter(Boolean);
    return hops[hops.length - 1] || address;
  }
  if (Array.isArray(forwarded) && forwarded[0]) return forwarded[0];
  return address;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  return {};
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function closeAll(httpServer: HttpServer, io: Server, lobby: Lobby) {
  lobby.stop();
  io.disconnectSockets(true);
  httpServer.closeAllConnections?.();
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 1_000);
    httpServer.close(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
