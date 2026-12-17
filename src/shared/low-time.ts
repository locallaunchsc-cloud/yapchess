/** Two-tone chime, urgent chime, and the once-per-second tick in the last 10 seconds. */
export type LowTimeCue = 'minute' | 'twenty' | 'tick';

export type LowTimeTrack = {
  minute: boolean;
  twenty: boolean;
  /** Whole second already announced, so a frame cannot tick twice. */
  tickSecond: number | null;
};

export const MINUTE_MS = 60_000;
export const URGENT_MS = 20_000;
export const TICK_MS = 10_000;

export function freshLowTime(): LowTimeTrack {
  return { minute: false, twenty: false, tickSecond: null };
}

/**
 * Decide whether the player's own running clock just crossed a warning.
 * A 1-minute game starts at 60s, so the minute chime only arms when the
 * clock began above one minute. Each chime latches. Ticks step downward
 * one second at a time and stop when the game is over.
 */
export function nextLowTime(input: {
  ms: number;
  previousMs: number | null;
  running: boolean;
  over: boolean;
  initialMs: number;
  track: LowTimeTrack;
}): { cue: LowTimeCue | null; track: LowTimeTrack } {
  if (input.over || !input.running) return { cue: null, track: input.track };
  const previous = input.previousMs;
  const ms = input.ms;
  let { minute, twenty, tickSecond } = input.track;
  let cue: LowTimeCue | null = null;
  if (!minute && input.initialMs > MINUTE_MS && previous != null && previous >= MINUTE_MS && ms < MINUTE_MS) {
    minute = true;
    cue = 'minute';
  }
  if (!twenty && previous != null && previous >= URGENT_MS && ms < URGENT_MS) {
    twenty = true;
    minute = true;
    cue = 'twenty';
  }
  if (ms < TICK_MS) {
    const second = Math.floor(Math.max(0, ms) / 1000);
    if (tickSecond == null || second < tickSecond) {
      tickSecond = second;
      if (!cue) cue = 'tick';
    }
  }
  if (minute === input.track.minute && twenty === input.track.twenty && tickSecond === input.track.tickSecond) {
    return { cue, track: input.track };
  }
  return { cue, track: { minute, twenty, tickSecond } };
}
