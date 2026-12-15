export {};

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
    __lastSound?: string;
    __yap?: { setFen: (fen: string) => void };
    __voicePc?: RTCPeerConnection;
  }
}
