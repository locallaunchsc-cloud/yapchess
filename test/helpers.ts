import type { AppConfig } from '../src/server/config';
import { loadConfig } from '../src/server/config';
import { Lobby } from '../src/server/lobby';
import { createLogger, type Logger } from '../src/server/logger';
import type { Handle, Scheduler } from '../src/server/scheduler';
import type { ClipAllowance } from '../src/server/clip-allowance';
import type { CreatorBook } from '../src/server/creators';
import type { TurnClient } from '../src/server/turn';
import { MemoryRepo, type SocialRepo } from '../src/server/social';

type Job = { at: number; fn: () => void; dead: boolean };

export function manualClock() {
  let now = 1_000_000;
  const jobs: Job[] = [];
  const schedule: Scheduler = {
    after(ms, fn) {
      const job: Job = { at: now + ms, fn, dead: false };
      jobs.push(job);
      return { cancel: () => { job.dead = true; } };
    },
    every(ms, fn) {
      const job: Job = { at: now + ms, fn: () => {}, dead: false };
      job.fn = () => {
        fn();
        job.at = now + ms;
        job.dead = false;
      };
      jobs.push(job);
      return { cancel: () => { job.dead = true; } };
    },
  };
  return {
    now: () => now,
    schedule,
    advance(ms: number) {
      const target = now + ms;
      for (;;) {
        const next = jobs
          .filter((job) => !job.dead && job.at <= target)
          .sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        now = next.at;
        next.dead = true;
        next.fn();
      }
      now = target;
    },
  };
}

export function createTestLobby(
  partial: Partial<AppConfig> = {},
  extra: { turn?: TurnClient; creators?: CreatorBook; clips?: ClipAllowance; social?: SocialRepo } = {},
) {
  const clock = manualClock();
  const events: { id: string; event: string; payload: Record<string, unknown> }[] = [];
  const lines: string[] = [];
  const config = loadConfig({
    graceMs: 5_000,
    flexWaitMs: 8_000,
    skipLimit: 5,
    skipWindowMs: 60_000,
    idleMs: 120_000,
    testHooks: true,
    logLevel: 'error',
    port: 0,
    host: '127.0.0.1',
    meteredDomain: '',
    meteredSecretKey: '',
    cloudflareTurnKeyId: '',
    cloudflareTurnApiToken: '',
    turnUrls: [],
    turnUsername: '',
    turnCredential: '',
    ...partial,
  });
  const printed = createLogger('error');
  const remember = (level: string, msg: string, fields?: Record<string, unknown>) => {
    lines.push(JSON.stringify({ level, msg, ...fields }));
  };
  const log: Logger = {
    debug: (msg, fields) => remember('debug', msg, fields),
    info: (msg, fields) => remember('info', msg, fields),
    warn: (msg, fields) => remember('warn', msg, fields),
    error: (msg, fields) => {
      remember('error', msg, fields);
      printed.error(msg, fields);
    },
  };
  const lobby = new Lobby({
    config,
    now: clock.now,
    random: () => 0,
    schedule: clock.schedule,
    log,
    emit: (id, event, payload) => events.push({ id, event, payload: payload as Record<string, unknown> }),
    turn: extra.turn,
    creators: extra.creators,
    clips: extra.clips,
    social: extra.social ?? new MemoryRepo(),
  });
  return { lobby, clock, events, config, lines };
}

export function eventsOf(
  events: { id: string; event: string; payload: Record<string, unknown> }[],
  id: string,
  event: string,
) {
  return events.filter((entry) => entry.id === id && entry.event === event);
}

export type { Handle };
