import { describe, expect, it } from 'vitest';
import { chooseIce, shouldRestartVoice } from '../src/client/ice';
import type { IceServer } from '../src/shared/types';

const matchIce: IceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'turn:global.relay.metered.ca:80', username: 'game-user', credential: 'game-pass' },
];
const staticIce: IceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'turn:static.example:3478', username: 'static-user', credential: 'static-turn-password' },
];

describe('client ice selection', () => {
  it('builds the peer connection from the match payload, not the public session', () => {
    expect(chooseIce(matchIce, null, staticIce)).toEqual(matchIce);
    expect(chooseIce(undefined, matchIce, staticIce)).toEqual(matchIce);
    expect(chooseIce(undefined, null, staticIce)).toEqual(staticIce);
    expect(chooseIce(undefined, null, undefined)).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
  });

  it('restarts voice on rematch only when the credential changed', () => {
    expect(shouldRestartVoice(true, matchIce, matchIce)).toBe(true);
    expect(shouldRestartVoice(false, staticIce, staticIce)).toBe(false);
    expect(shouldRestartVoice(false, matchIce, staticIce)).toBe(true);
    expect(shouldRestartVoice(undefined, undefined, null)).toBe(true);
  });
});
