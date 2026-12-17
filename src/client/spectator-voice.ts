import type { SignalMessage } from './voice';

type Ice = { urls: string | string[]; username?: string; credential?: string };
export type Seat = 'w' | 'b';

/** Spectator side: one receive-only connection to each player. */
export class SpectatorVoice {
  readonly streams: Record<Seat, MediaStream> = { w: new MediaStream(), b: new MediaStream() };
  private readonly peers = new Map<Seat, RTCPeerConnection>();
  private readonly pending = new Map<Seat, RTCIceCandidateInit[]>();
  private iceServers: Ice[];
  private closed = false;
  private readonly send: (to: Seat, message: SignalMessage) => void;
  private readonly onTrack: (seat: Seat) => void;
  private readonly onState: (seat: Seat, state: string) => void;

  constructor(options: {
    iceServers: Ice[];
    send: (to: Seat, message: SignalMessage) => void;
    onTrack: (seat: Seat) => void;
    onState: (seat: Seat, state: string) => void;
  }) {
    this.iceServers = options.iceServers;
    this.send = options.send;
    this.onTrack = options.onTrack;
    this.onState = options.onState;
  }

  setIce(ice: Ice[] | undefined) {
    if (ice && ice.length > 0) this.iceServers = ice;
  }

  async handleSignal(seat: Seat, message: SignalMessage): Promise<void> {
    if (this.closed) return;
    try {
      if (message.description) {
        if (message.description.type !== 'offer') return;
        // A fresh offer means the player (re)opened the link.
        this.drop(seat);
        const pc = new RTCPeerConnection({ iceServers: this.iceServers });
        this.peers.set(seat, pc);
        pc.ontrack = (event) => {
          const stream = this.streams[seat];
          if (!stream.getTracks().includes(event.track)) stream.addTrack(event.track);
          this.onTrack(seat);
        };
        pc.onicecandidate = (event) => {
          if (event.candidate) this.send(seat, { candidate: event.candidate.toJSON() });
        };
        pc.onconnectionstatechange = () => this.onState(seat, pc.connectionState);
        await pc.setRemoteDescription(message.description);
        for (const transceiver of pc.getTransceivers()) {
          if (transceiver.direction === 'sendrecv') transceiver.direction = 'recvonly';
        }
        await pc.setLocalDescription(await pc.createAnswer());
        const description = pc.localDescription;
        if (description) this.send(seat, { description: { type: description.type, sdp: description.sdp } });
        for (const candidate of this.pending.get(seat) ?? []) {
          try {
            await pc.addIceCandidate(candidate);
          } catch {
            /* ignore */
          }
        }
        this.pending.delete(seat);
        return;
      }
      if (message.candidate) {
        const pc = this.peers.get(seat);
        if (!pc || !pc.remoteDescription) {
          const list = this.pending.get(seat) ?? [];
          list.push(message.candidate);
          this.pending.set(seat, list);
          return;
        }
        try {
          await pc.addIceCandidate(message.candidate);
        } catch {
          /* ignore */
        }
      }
    } catch {
      this.onState(seat, 'failed');
    }
  }

  private drop(seat: Seat) {
    const pc = this.peers.get(seat);
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    this.peers.delete(seat);
    for (const track of this.streams[seat].getTracks()) this.streams[seat].removeTrack(track);
  }

  close() {
    this.closed = true;
    this.drop('w');
    this.drop('b');
  }
}
