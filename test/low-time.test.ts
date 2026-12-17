import { describe, expect, it } from 'vitest';
import { freshLowTime, nextLowTime, type LowTimeTrack } from '../src/shared/low-time';

const THREE = 180_000;
const ONE = 60_000;

function step(
  ms: number,
  previousMs: number | null,
  track: LowTimeTrack,
  extra: Partial<Parameters<typeof nextLowTime>[0]> = {},
) {
  return nextLowTime({
    ms,
    previousMs,
    running: true,
    over: false,
    initialMs: THREE,
    track,
    ...extra,
  });
}

describe('low-time cues', () => {
  it('chimes once when a longer game crosses under one minute', () => {
    const first = step(59_000, 61_000, freshLowTime());
    expect(first.cue).toBe('minute');
    const again = step(58_000, 59_000, first.track);
    expect(again.cue).toBeNull();
    expect(again.track.minute).toBe(true);
  });

  it('stays quiet on move 1 of a 1-minute game', () => {
    const first = step(59_000, 60_000, freshLowTime(), { initialMs: ONE });
    expect(first.cue).toBeNull();
    expect(first.track.minute).toBe(false);
  });

  it('does not chime a threshold that was already behind on the first sample', () => {
    const seen = step(50_000, null, freshLowTime());
    expect(seen.cue).toBeNull();
    expect(seen.track.minute).toBe(false);
  });

  it('plays the urgent chime once under 20 seconds, including 1-minute games', () => {
    for (const initialMs of [ONE, THREE]) {
      const first = step(19_000, 21_000, freshLowTime(), { initialMs });
      expect(first.cue).toBe('twenty');
      const again = step(18_000, 19_000, first.track, { initialMs });
      expect(again.cue).toBeNull();
    }
  });

  it('plays the urgent chime when one sample jumps across both lines and does not follow it with the minute chime', () => {
    const jumped = step(15_000, 70_000, freshLowTime());
    expect(jumped.cue).toBe('twenty');
    expect(jumped.track.minute).toBe(true);
    expect(jumped.track.twenty).toBe(true);
    expect(step(14_000, 15_000, jumped.track).cue).toBeNull();
  });

  it('ticks once per whole second in the last 10 seconds and not at exactly 10.000', () => {
    const edge = step(10_000, 10_400, freshLowTime());
    expect(edge.cue).toBeNull();
    const nine = step(9_500, 10_400, edge.track);
    expect(nine.cue).toBe('tick');
    const still = step(9_100, 9_500, nine.track);
    expect(still.cue).toBeNull();
    const eight = step(8_500, 9_100, still.track);
    expect(eight.cue).toBe('tick');
  });

  it('ticks only the second it landed on when the clock jumps', () => {
    const landed = step(7_200, 12_000, freshLowTime());
    expect(landed.cue).toBe('tick');
    expect(landed.track.tickSecond).toBe(7);
    expect(step(7_000, 7_200, landed.track).cue).toBeNull();
  });

  it('prefers the urgent chime when the 20-second line and a tick arrive together', () => {
    const both = step(9_000, 21_000, freshLowTime());
    expect(both.cue).toBe('twenty');
    expect(both.track.tickSecond).toBe(9);
    expect(step(8_000, 9_000, both.track).cue).toBe('tick');
  });

  it('stays silent when the clock is not running or the game is over', () => {
    const track = freshLowTime();
    expect(step(19_000, 21_000, track, { running: false }).cue).toBeNull();
    expect(step(19_000, 21_000, track, { over: true }).cue).toBeNull();
    expect(step(9_000, 10_400, track, { over: true }).cue).toBeNull();
    expect(track).toEqual(freshLowTime());
  });

  it('arms again after a new game resets the tracker', () => {
    const used = step(19_000, 21_000, freshLowTime()).track;
    expect(step(19_000, 21_000, used).cue).toBeNull();
    expect(step(19_000, 21_000, freshLowTime()).cue).toBe('twenty');
  });
});
