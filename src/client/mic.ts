import type { MessageKey } from '../shared/i18n';
import type { VoiceMode } from '../shared/types';

export type MicKind = 'off' | 'muted' | 'denied' | 'missing' | 'insecure';

/** A missing mic never blocks a match. The table just starts listen-only. */
export function voiceForMatch(preferred: VoiceMode, micLive: boolean): VoiceMode {
  return preferred === 'voice' && micLive ? 'voice' : 'listen';
}

export function opponentMicOff(voice: VoiceMode, muted: boolean): boolean {
  return voice !== 'voice' || muted;
}

export function micIsLive(stream: MediaStream | null, muted: boolean): boolean {
  if (!stream || muted) return false;
  return stream.getAudioTracks().some((track) => track.readyState === 'live' && track.enabled);
}

export function bannerKind(input: {
  stream: MediaStream | null;
  muted: boolean;
  voice: VoiceMode;
  block: MicKind | null;
}): MicKind | null {
  if (input.voice === 'voice' && micIsLive(input.stream, input.muted)) return null;
  if (input.block === 'denied' || input.block === 'missing' || input.block === 'insecure') return input.block;
  if (input.muted && input.stream?.getAudioTracks().some((track) => track.readyState === 'live')) return 'muted';
  return 'off';
}

export function micHelpKey(userAgent: string): MessageKey {
  if (/Edg\//.test(userAgent)) return 'mic.helpEdge';
  if (/Firefox\/|FxiOS\//.test(userAgent)) return 'mic.helpFirefox';
  if (/CriOS\//.test(userAgent)) return 'mic.helpChromeIos';
  if (/iPhone|iPad|iPod/.test(userAgent) && /Safari\//.test(userAgent)) return 'mic.helpSafariIos';
  if (/Chrome\//.test(userAgent)) return 'mic.helpChrome';
  if (/Safari\//.test(userAgent)) return 'mic.helpSafari';
  return 'mic.helpGeneric';
}
