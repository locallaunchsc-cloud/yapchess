import { CREATOR_COMMISSION_RATE, parseCreatorCommissionRate } from '../shared/creator';
import type { IceServer } from '../shared/types';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type AppConfig = {
  port: number;
  host: string;
  graceMs: number;
  flexWaitMs: number;
  skipLimit: number;
  skipWindowMs: number;
  idleMs: number;
  maxPerIp: number;
  stunUrls: string[];
  turnUrls: string[];
  turnUsername: string;
  turnCredential: string;
  meteredDomain: string;
  meteredSecretKey: string;
  cloudflareTurnKeyId: string;
  cloudflareTurnApiToken: string;
  publicUrl: string;
  testHooks: boolean;
  statsToken: string;
  /** Share of gross subscription revenue for a creator code. 0.5 means 50%. */
  creatorCommissionRate: number;
  stripeSecretKey: string;
  stripePublishableKey: string;
  stripePriceId: string;
  stripeWebhookSecret: string;
  /** Test servers only. Production leaves this unset so YapChess+ stays gated. */
  plusOpen: boolean;
  logLevel: LogLevel;
  clientDir: string;
  nodeEnv: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
};

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function list(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : fallback;
}

const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];

export type TurnMode = 'cloudflare' | 'metered' | 'static' | 'none';

/** Host only, so a pasted URL cannot smuggle a path, query, or userinfo. */
export function normalizeMeteredDomain(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    if (url.username || url.password) return '';
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.host;
  } catch {
    return '';
  }
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const logRaw = process.env.LOG_LEVEL;
  const logLevel: LogLevel = LEVELS.includes(logRaw as LogLevel) ? (logRaw as LogLevel) : 'info';
  const base: AppConfig = {
    port: num('PORT', 8787),
    host: process.env.HOST || '0.0.0.0',
    graceMs: num('RECONNECT_GRACE_MS', 60_000),
    flexWaitMs: num('FLEX_WAIT_MS', 8_000),
    skipLimit: num('SKIP_LIMIT', 5),
    skipWindowMs: num('SKIP_WINDOW_MS', 60_000),
    idleMs: num('SESSION_IDLE_MS', 60_000),
    maxPerIp: num('MAX_PER_IP', 80),
    stunUrls: list('STUN_URLS', ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']),
    turnUrls: list('TURN_URLS', []),
    turnUsername: process.env.TURN_USERNAME || '',
    turnCredential: process.env.TURN_CREDENTIAL || '',
    meteredDomain: normalizeMeteredDomain(process.env.METERED_DOMAIN || ''),
    meteredSecretKey: (process.env.METERED_SECRET_KEY || '').trim(),
    cloudflareTurnKeyId: (process.env.TURN_KEY_ID || process.env.CLOUDFLARE_TURN_KEY_ID || '').trim(),
    cloudflareTurnApiToken: (process.env.TURN_KEY_API_TOKEN || process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim(),
    publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
    testHooks: process.env.ENABLE_TEST_HOOKS === '1' || process.env.ENABLE_TEST_HOOKS === 'true',
    statsToken: (process.env.STATS_TOKEN || '').trim(),
    creatorCommissionRate: parseCreatorCommissionRate(process.env.CREATOR_COMMISSION_RATE, CREATOR_COMMISSION_RATE),
    stripeSecretKey: (process.env.STRIPE_SECRET_KEY || '').trim(),
    stripePublishableKey: (process.env.STRIPE_PUBLISHABLE_KEY || '').trim(),
    stripePriceId: (process.env.STRIPE_PRICE_ID || '').trim(),
    stripeWebhookSecret: (process.env.STRIPE_WEBHOOK_SECRET || '').trim(),
    plusOpen: process.env.PLUS_OPEN === '1' || process.env.PLUS_OPEN === 'true',
    logLevel,
    clientDir: process.env.CLIENT_DIR || 'dist/client',
    nodeEnv: process.env.NODE_ENV || 'development',
    supabaseUrl: (process.env.SUPABASE_URL || '').trim(),
    supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  };
  const config = { ...base, ...overrides };
  config.meteredDomain = normalizeMeteredDomain(config.meteredDomain);
  config.meteredSecretKey = config.meteredSecretKey.trim();
  config.cloudflareTurnKeyId = config.cloudflareTurnKeyId.trim();
  config.cloudflareTurnApiToken = config.cloudflareTurnApiToken.trim();
  return config;
}

/** STUN only. Safe to put on /config.json and the public session payload. */
export function publicIceServers(config: AppConfig): IceServer[] {
  if (config.stunUrls.length > 0) return [{ urls: config.stunUrls }];
  return [{ urls: 'stun:stun.l.google.com:19302' }];
}

/** Static TURN fallback used only inside a match payload, never on /config.json. */
export function staticIceServers(config: AppConfig): IceServer[] {
  const servers = publicIceServers(config);
  if (config.turnUrls.length > 0 && config.turnUsername && config.turnCredential) {
    servers.push({
      urls: config.turnUrls,
      username: config.turnUsername,
      credential: config.turnCredential,
    });
  }
  return servers;
}

export function iceServersFrom(config: AppConfig): IceServer[] {
  return publicIceServers(config);
}

export function turnMode(config: AppConfig): TurnMode {
  if (config.cloudflareTurnKeyId && config.cloudflareTurnApiToken) return 'cloudflare';
  if (config.meteredDomain && config.meteredSecretKey) return 'metered';
  if (config.turnUrls.length > 0 && config.turnUsername && config.turnCredential) return 'static';
  return 'none';
}

export function turnConfigured(config: AppConfig): boolean {
  return turnMode(config) !== 'none';
}
