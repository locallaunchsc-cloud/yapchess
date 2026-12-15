import { useEffect, useState } from 'react';

let context: AudioContext | null = null;

export function audioContext(): AudioContext {
  if (!context) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    context = new Ctx();
  }
  return context;
}

export async function unlockAudio(): Promise<void> {
  try {
    const ctx = audioContext();
    if (ctx.state === 'suspended') await ctx.resume();
  } catch {
    /* autoplay policies vary; the tap button covers the failure */
  }
}

export function micAvailable(): { ok: boolean; reason?: string } {
  if (!window.isSecureContext) {
    return { ok: false, reason: 'Voice needs a secure page. Use the https link, or play listen-only.' };
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, reason: 'This browser has no microphone. You can still play listen-only.' };
  }
  return { ok: true };
}

export function friendlyMicError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Mic is blocked. Allow it in the browser, or play listen-only and still hear them.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone found. You can still play listen-only.';
  }
  if (name === 'NotReadableError') {
    return 'The microphone is busy in another app. Close it, or play listen-only.';
  }
  return 'Could not open the mic. You can retry or play listen-only.';
}

/** True while the stream is louder than room tone. Updates only when the boolean flips. */
export function useSpeaking(stream: MediaStream | null, bump: number): boolean {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!stream || stream.getAudioTracks().length === 0) {
      setSpeaking(false);
      return;
    }
    let ctx: AudioContext;
    try {
      ctx = audioContext();
    } catch {
      return;
    }
    let source: MediaStreamAudioSourceNode;
    try {
      source = ctx.createMediaStreamSource(stream);
    } catch {
      return;
    }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let raf = 0;
    let last = false;
    let hang = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let index = 0; index < data.length; index += 1) {
        const sample = ((data[index] ?? 128) - 128) / 128;
        sum += sample * sample;
      }
      const rms = Math.sqrt(sum / data.length);
      const hot = rms > 0.045;
      if (hot) hang = performance.now();
      const on = hot || performance.now() - hang < 180;
      if (on !== last) {
        last = on;
        setSpeaking(on);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      source.disconnect();
      analyser.disconnect();
      setSpeaking(false);
    };
  }, [stream, bump]);
  return speaking;
}
