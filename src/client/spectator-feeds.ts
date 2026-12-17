import type { SignalMessage } from './voice';

type Ice = { urls: string | string[]; username?: string; credential?: string };

/**
 * Player side of spectating: sends this player's own mic track, one way, to each spectator.
 * Spectators never send audio back, and nothing here touches the connection to the opponent.
 */
export class SpectatorFeeds {
  private readonly peers = new Map<string, RTCPeerConnection>();
  private stream: MediaStream | null;
  private iceServers: Ice[];
  private readonly send: (spectatorId: string, message: SignalMessage) => void;

  constructor(options: { stream: MediaStream | null; iceServers: Ice[]; send: (spectatorId: string, message: SignalMessage) => void }) {
    this.stream = options.stream;
    this.iceServers = options.iceServers;
    this.send = options.send;
  }

  ids(): string[] {
    return [...this.peers.keys()];
  }

  async add(spectatorId: string, iceServers?: Ice[]): Promise<void> {
    this.remove(spectatorId);
    if (iceServers && iceServers.length > 0) this.iceServers = iceServers;
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.peers.set(spectatorId, pc);
    pc.onicecandidate = (event) => {
      if (event.candidate) this.send(spectatorId, { candidate: event.candidate.toJSON() });
    };
    const track = this.stream?.getAudioTracks()[0];
    if (track && this.stream) pc.addTransceiver(track, { direction: 'sendonly', streams: [this.stream] });
    else pc.addTransceiver('audio', { direction: 'sendonly' });
    try {
      await pc.setLocalDescription(await pc.createOffer());
      const description = pc.localDescription;
      if (description && this.peers.get(spectatorId) === pc) {
        this.send(spectatorId, { description: { type: description.type, sdp: description.sdp } });
      }
    } catch {
      this.remove(spectatorId);
    }
  }

  async handleSignal(spectatorId: string, message: SignalMessage): Promise<void> {
    const pc = this.peers.get(spectatorId);
    if (!pc) return;
    try {
      if (message.description) {
        await pc.setRemoteDescription(message.description);
        return;
      }
      if (message.candidate) await pc.addIceCandidate(message.candidate);
    } catch {
      /* a spectator that cannot connect just hears nothing */
    }
  }

  /** A mic turned on mid-game is passed on to every spectator. */
  setStream(stream: MediaStream | null) {
    this.stream = stream;
    const track = stream?.getAudioTracks()[0] ?? null;
    for (const [id, pc] of this.peers) {
      const transceiver = pc.getTransceivers()[0];
      if (!transceiver) continue;
      void transceiver.sender.replaceTrack(track).then(async () => {
        if (track && stream && transceiver.sender.transport === null) return;
        if (pc.signalingState !== 'stable') return;
        try {
          await pc.setLocalDescription(await pc.createOffer());
          const description = pc.localDescription;
          if (description) this.send(id, { description: { type: description.type, sdp: description.sdp } });
        } catch {
          /* ignore */
        }
      });
    }
  }

  remove(spectatorId: string) {
    const pc = this.peers.get(spectatorId);
    if (!pc) return;
    this.peers.delete(spectatorId);
    pc.onicecandidate = null;
    pc.close();
  }

  close() {
    for (const id of [...this.peers.keys()]) this.remove(id);
  }
}
