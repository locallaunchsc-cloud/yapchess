import type { MoveSound } from '../shared/sounds';
import { audioContext } from './audio';
import { loadSound } from './storage';

let enabled = typeof window !== 'undefined' ? loadSound() : true;

export function setSoundEnabled(on: boolean) {
  enabled = on;
}

export function soundEnabled(): boolean {
  return enabled;
}

type Tone = { freq: number; dur: number; type?: OscillatorType; gain?: number; slide?: number; delay?: number };

function tone(ctx: AudioContext, note: Tone) {
  const start = ctx.currentTime + (note.delay ?? 0);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = note.type ?? 'sine';
  osc.frequency.setValueAtTime(note.freq, start);
  if (note.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, note.slide), start + note.dur);
  const peak = note.gain ?? 0.08;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + note.dur + 0.02);
}

const KITS: Record<MoveSound | 'end' | 'start', Tone[]> = {
  move: [{ freq: 540, dur: 0.07, gain: 0.05 }],
  capture: [
    { freq: 180, dur: 0.12, type: 'triangle', gain: 0.09 },
    { freq: 90, dur: 0.1, type: 'sine', gain: 0.04, delay: 0.02 },
  ],
  castle: [
    { freq: 392, dur: 0.09, gain: 0.05 },
    { freq: 523, dur: 0.12, gain: 0.05, delay: 0.08 },
  ],
  check: [
    { freq: 660, dur: 0.1, slide: 880, gain: 0.06 },
    { freq: 880, dur: 0.14, gain: 0.04, delay: 0.09 },
  ],
  promote: [
    { freq: 523, dur: 0.1, gain: 0.05 },
    { freq: 659, dur: 0.1, gain: 0.05, delay: 0.08 },
    { freq: 784, dur: 0.16, gain: 0.05, delay: 0.16 },
  ],
  start: [
    { freq: 349, dur: 0.1, gain: 0.05 },
    { freq: 523, dur: 0.16, gain: 0.05, delay: 0.09 },
  ],
  end: [
    { freq: 392, dur: 0.16, type: 'triangle', gain: 0.06 },
    { freq: 311, dur: 0.18, type: 'triangle', gain: 0.05, delay: 0.12 },
    { freq: 233, dur: 0.28, type: 'triangle', gain: 0.05, delay: 0.24 },
  ],
};

export function playSound(kind: MoveSound | 'end' | 'start') {
  if (typeof window !== 'undefined') window.__lastSound = kind;
  if (!enabled) return;
  let ctx: AudioContext;
  try {
    ctx = audioContext();
  } catch {
    return;
  }
  if (ctx.state !== 'running') return;
  for (const note of KITS[kind]) tone(ctx, note);
}
