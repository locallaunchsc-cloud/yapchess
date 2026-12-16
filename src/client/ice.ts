import type { IceServer } from '../shared/types';

const GOOGLE_STUN: IceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

export function sameIce(left?: IceServer[], right?: IceServer[]): boolean {
  return JSON.stringify(left ?? []) === JSON.stringify(right ?? []);
}

/** Match payload wins. Session ice is only a STUN fallback when the match sent nothing. */
export function chooseIce(
  incoming: IceServer[] | undefined,
  remembered: IceServer[] | null,
  session: IceServer[] | undefined,
): IceServer[] {
  if (incoming && incoming.length > 0) return incoming;
  if (remembered && remembered.length > 0) return remembered;
  if (session && session.length > 0) return session;
  return GOOGLE_STUN;
}

/** A rematch keeps the call when the relay credential did not change. */
export function shouldRestartVoice(
  freshVoice: boolean | undefined,
  incoming: IceServer[] | undefined,
  remembered: IceServer[] | null,
): boolean {
  if (freshVoice !== false) return true;
  return Boolean(incoming && incoming.length > 0 && !sameIce(incoming, remembered ?? undefined));
}
