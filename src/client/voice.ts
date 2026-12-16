export type VoicePhase = 'connecting' | 'live' | 'failed' | 'listen';

export type SignalMessage = {
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
};

type Ice = { urls: string | string[]; username?: string; credential?: string };

type Options = {
  polite: boolean;
  iceServers: Ice[];
  localStream: MediaStream | null;
  send: (message: SignalMessage) => void;
  onPhase: (phase: VoicePhase) => void;
  onRemote: () => void;
};

export class VoiceSession {
  readonly pc: RTCPeerConnection;
  readonly remoteStream = new MediaStream();
  private readonly polite: boolean;
  private localStream: MediaStream | null;
  private readonly send: (message: SignalMessage) => void;
  private readonly onPhase: (phase: VoicePhase) => void;
  private readonly onRemote: () => void;
  private makingOffer = false;
  private ignoreOffer = false;
  private closed = false;
  private restarted = false;
  private phase: VoicePhase = 'connecting';

  constructor(options: Options) {
    this.polite = options.polite;
    this.localStream = options.localStream;
    this.send = options.send;
    this.onPhase = options.onPhase;
    this.onRemote = options.onRemote;
    this.pc = new RTCPeerConnection({ iceServers: options.iceServers });
    this.pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      this.send({ candidate: event.candidate.toJSON() });
    };
    this.pc.ontrack = (event) => {
      const tracks = event.streams[0]?.getTracks() ?? [event.track];
      for (const track of tracks) {
        if (!this.remoteStream.getTracks().includes(track)) this.remoteStream.addTrack(track);
      }
      this.onRemote();
    };
    this.pc.onnegotiationneeded = () => {
      void this.negotiate();
    };
    this.pc.onconnectionstatechange = () => this.onLink(this.pc.connectionState);
    this.pc.oniceconnectionstatechange = () => {
      const state = this.pc.iceConnectionState;
      if (state === 'failed') this.onLink('failed');
      if (state === 'disconnected') this.onLink('disconnected');
      if (state === 'connected' || state === 'completed') this.onLink('connected');
    };
  }

  async start(): Promise<void> {
    if (!this.polite) await wait(50);
    if (this.closed) return;
    const tracks = this.localStream?.getAudioTracks() ?? [];
    if (tracks.length === 0) {
      this.pc.addTransceiver('audio', { direction: 'recvonly' });
      return;
    }
    for (const track of tracks) this.pc.addTrack(track, this.localStream as MediaStream);
  }

  async handleSignal(message: SignalMessage): Promise<void> {
    if (this.closed) return;
    try {
      if (message.description) {
        const description = message.description;
        const offerCollision =
          description.type === 'offer' && (this.makingOffer || this.pc.signalingState !== 'stable');
        this.ignoreOffer = !this.polite && offerCollision;
        if (this.ignoreOffer) return;
        if (offerCollision && this.pc.signalingState === 'have-local-offer') {
          await this.pc.setLocalDescription({ type: 'rollback' });
        }
        await this.pc.setRemoteDescription(description);
        if (description.type === 'offer') {
          await this.pc.setLocalDescription(await this.pc.createAnswer());
          this.emitLocal();
        }
        return;
      }
      if (message.candidate) {
        try {
          await this.pc.addIceCandidate(message.candidate);
        } catch {
          if (!this.ignoreOffer) this.setPhase('failed');
        }
      }
    } catch {
      this.setPhase('failed');
    }
  }

  async restart(): Promise<void> {
    if (this.closed) return;
    try {
      this.makingOffer = true;
      this.setPhase('connecting');
      const offer = await this.pc.createOffer({ iceRestart: true });
      if (this.closed) return;
      await this.pc.setLocalDescription(offer);
      this.emitLocal();
    } catch {
      this.setPhase('failed');
    } finally {
      this.makingOffer = false;
    }
  }

  setMuted(muted: boolean) {
    for (const track of this.localStream?.getAudioTracks() ?? []) track.enabled = !muted;
  }

  /** Adds a mic the player turned on after the call had already started. */
  attachLocalStream(stream: MediaStream) {
    if (this.closed) return;
    this.localStream = stream;
    const track = stream.getAudioTracks()[0];
    if (!track) return;
    const sender = this.pc.getSenders().find((item) => item.track?.kind === 'audio');
    if (sender) {
      void sender.replaceTrack(track);
      return;
    }
    const transceiver = this.pc.getTransceivers().find((item) => item.receiver.track?.kind === 'audio');
    if (transceiver) {
      transceiver.direction = 'sendrecv';
      void transceiver.sender.replaceTrack(track).then(() => this.negotiate());
      return;
    }
    this.pc.addTrack(track, stream);
  }

  close() {
    this.closed = true;
    this.pc.onnegotiationneeded = null;
    this.pc.onicecandidate = null;
    this.pc.ontrack = null;
    this.pc.onconnectionstatechange = null;
    this.pc.oniceconnectionstatechange = null;
    this.pc.close();
  }

  private async negotiate() {
    if (this.closed) return;
    try {
      this.makingOffer = true;
      const offer = await this.pc.createOffer();
      if (this.closed || this.pc.signalingState !== 'stable') return;
      await this.pc.setLocalDescription(offer);
      this.emitLocal();
    } catch {
      this.setPhase('failed');
    } finally {
      this.makingOffer = false;
    }
  }

  private emitLocal() {
    const description = this.pc.localDescription;
    if (!description) return;
    this.send({ description: { type: description.type, sdp: description.sdp } });
  }

  private onLink(state: RTCPeerConnectionState) {
    if (this.closed) return;
    if (state === 'connected') {
      this.setPhase('live');
      return;
    }
    if (state === 'failed') {
      this.setPhase('failed');
      if (!this.restarted) {
        this.restarted = true;
        window.setTimeout(() => void this.restart(), this.polite ? 400 : 40);
      }
      return;
    }
    if (state === 'disconnected' || state === 'connecting' || state === 'new') this.setPhase('connecting');
  }

  private setPhase(phase: VoicePhase) {
    if (this.phase === phase) return;
    this.phase = phase;
    this.onPhase(phase);
  }
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
