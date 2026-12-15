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
  publicUrl: string;
  testHooks: boolean;
  logLevel: LogLevel;
  clientDir: string;
  nodeEnv: string;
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

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const logRaw = process.env.LOG_LEVEL;
  const logLevel: LogLevel = LEVELS.includes(logRaw as LogLevel) ? (logRaw as LogLevel) : 'info';
  const base: AppConfig = {
    port: num('PORT', 8787),
    host: process.env.HOST || '0.0.0.0',
    graceMs: num('RECONNECT_GRACE_MS', 25_000),
    flexWaitMs: num('FLEX_WAIT_MS', 8_000),
    skipLimit: num('SKIP_LIMIT', 5),
    skipWindowMs: num('SKIP_WINDOW_MS', 60_000),
    idleMs: num('SESSION_IDLE_MS', 60_000),
    maxPerIp: num('MAX_PER_IP', 80),
    stunUrls: list('STUN_URLS', ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']),
    turnUrls: list('TURN_URLS', []),
    turnUsername: process.env.TURN_USERNAME || '',
    turnCredential: process.env.TURN_CREDENTIAL || '',
    publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
    testHooks: process.env.ENABLE_TEST_HOOKS === '1' || process.env.ENABLE_TEST_HOOKS === 'true',
    logLevel,
    clientDir: process.env.CLIENT_DIR || 'dist/client',
    nodeEnv: process.env.NODE_ENV || 'development',
  };
  return { ...base, ...overrides };
}

export function iceServersFrom(config: AppConfig): IceServer[] {
  const servers: IceServer[] = [];
  if (config.stunUrls.length > 0) servers.push({ urls: config.stunUrls });
  if (config.turnUrls.length > 0 && config.turnUsername && config.turnCredential) {
    servers.push({
      urls: config.turnUrls,
      username: config.turnUsername,
      credential: config.turnCredential,
    });
  }
  if (servers.length === 0) servers.push({ urls: 'stun:stun.l.google.com:19302' });
  return servers;
}

export function turnConfigured(config: AppConfig): boolean {
  return Boolean(config.turnUrls.length > 0 && config.turnUsername && config.turnCredential);
}
