import type { MessageKey } from '../shared/i18n';
import type { VoiceMode } from '../shared/types';

export type MicKind = 'off' | 'muted' | 'denied' | 'missing' | 'insecure';
export type MicBlock = 'denied' | 'missing' | 'insecure';

/** A track the browser still has, whether or not the player just muted it. */
export function trackIsLive(stream: MediaStream | null): boolean {
  if (!stream) return false;
  return stream.getAudioTracks().some((track) => track.readyState === 'live');
}

export function opponentMicOff(voice: VoiceMode, muted: boolean): boolean {
  return voice !== 'voice' || muted;
}

export function micHelpKey(userAgent: string): MessageKey {
  if (/Edg\//.test(userAgent)) return 'mic.helpEdge';
  if (/Firefox\/|FxiOS\//.test(userAgent)) return 'mic.helpFirefox';
  if (/CriOS\//.test(userAgent)) return 'mic.helpChromeIos';
  if (/iPhone|iPad|iPod/.test(userAgent) && /Safari\//.test(userAgent)) return 'mic.helpSafariIos';
  if (/Android/i.test(userAgent) && /Chrome\//.test(userAgent)) return 'mic.helpChromeAndroid';
  if (/Chrome\//.test(userAgent)) return 'mic.helpChrome';
  if (/Safari\//.test(userAgent)) return 'mic.helpSafari';
  return 'mic.helpGeneric';
}
