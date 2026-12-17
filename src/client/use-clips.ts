import { useEffect, useRef, useState } from 'react';
import type { BoardThemeId } from './board-theme';
import type { PieceSetId } from './pieces';
import { clipsCapability, paintClip } from './clips';

type Input = {
  local: MediaStream | null;
  remote: MediaStream | null;
  fen: string;
  lastMove: { from: string; to: string } | null;
  theme: BoardThemeId;
  whiteName?: string;
  blackName?: string;
  pieceSet?: PieceSetId;
  clipMark?: string;
  supporter?: boolean;
  whiteRank?: string;
  blackRank?: string;
};

type ClipFile = { blob: Blob; mime: string; ext: string };

const ROTATE_MS = 30_000;

export function useClipRecorder(active: boolean, input: Input) {
  const capability = clipsCapability();
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const picked = useRef(capability.ok ? capability : null);
  const draw = useRef(input);
  draw.current = input;
  const anim = useRef({ key: '', start: 0 });
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const previous = useRef<ClipFile | null>(null);
  const stopRecording = useRef<(() => Promise<ClipFile | null>) | null>(null);

  useEffect(() => {
    if (!active || !picked.current) {
      setReady(false);
      return;
    }
    const format = picked.current;
    const canvas = document.createElement('canvas');
    const audio = new AudioContext();
    const dest = audio.createMediaStreamDestination();
    const connected = new Set<string>();
    let rec: MediaRecorder | null = null;
    let raf = 0;
    let rotateTimer = 0;
    let closed = false;

    const liveAudio = (stream: MediaStream | null) =>
      stream?.getAudioTracks().filter((track) => track.readyState === 'live') ?? [];

    const addStream = (stream: MediaStream | null) => {
      if (!stream || connected.has(stream.id)) return;
      const tracks = liveAudio(stream);
      if (tracks.length === 0) return;
      connected.add(stream.id);
      audio.createMediaStreamSource(new MediaStream(tracks)).connect(dest);
    };

    const paint = (now: number) => {
      const snap = draw.current;
      addStream(snap.local);
      addStream(snap.remote);
      const key = snap.lastMove ? `${snap.lastMove.from}${snap.lastMove.to}` : '';
      if (anim.current.key !== key) anim.current = { key, start: now };
      paintClip(canvas, {
        fen: snap.fen,
        lastMove: snap.lastMove,
        theme: snap.theme,
        host: typeof location === 'undefined' ? 'yapchess.onrender.com' : location.host,
        now,
        animStart: anim.current.start,
        whiteName: snap.whiteName,
        blackName: snap.blackName,
        pieceSet: snap.pieceSet,
        clipMark: snap.clipMark,
        supporter: snap.supporter,
        whiteRank: snap.whiteRank,
        blackRank: snap.blackRank,
      });
    };

    const fileFrom = (parts: Blob[]): ClipFile | null => {
      if (parts.length === 0) return null;
      const blob = new Blob(parts, { type: format.mime });
      if (blob.size < 200) return null;
      return { blob, mime: format.mime, ext: format.ext };
    };

    const begin = () => {
      paint(performance.now());
      const video = canvas.captureStream(12);
      const hasVoice = liveAudio(draw.current.local).length + liveAudio(draw.current.remote).length > 0;
      const tracks = hasVoice ? [...video.getVideoTracks(), ...dest.stream.getAudioTracks()] : [...video.getVideoTracks()];
      const next = new MediaRecorder(new MediaStream(tracks), { mimeType: format.mime });
      chunks.current = [];
      startedAt.current = Date.now();
      next.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.current.push(event.data);
      };
      next.start(1000);
      rec = next;
      recorder.current = next;
      setReady(true);
      setError('');
    };

    const finishCurrent = () =>
      new Promise<ClipFile | null>((resolve) => {
        const current = rec;
        if (!current || current.state === 'inactive') {
          resolve(fileFrom(chunks.current));
          return;
        }
        const onStop = () => {
          current.removeEventListener('stop', onStop);
          resolve(fileFrom(chunks.current));
        };
        current.addEventListener('stop', onStop);
        try {
          current.stop();
        } catch {
          current.removeEventListener('stop', onStop);
          resolve(fileFrom(chunks.current));
        }
      });

    stopRecording.current = () => {
      const age = Date.now() - startedAt.current;
      const prior = previous.current;
      return finishCurrent().then((file) => {
        rec?.stream.getVideoTracks().forEach((track) => track.stop());
        if (file) previous.current = file;
        if (!closed) {
          try {
            begin();
          } catch {
            setError('clip.noBoard');
            setReady(false);
          }
        }
        if (file && age >= 1500) return file;
        return file ?? prior;
      });
    };

    paint(performance.now());
    raf = requestAnimationFrame(function loop(now: number) {
      paint(now);
      raf = requestAnimationFrame(loop);
    });
    try {
      void audio.resume();
      begin();
    } catch {
      cancelAnimationFrame(raf);
      void audio.close();
      setError('clip.noBoard');
      setReady(false);
      return;
    }
    rotateTimer = window.setInterval(() => {
      void stopRecording.current?.();
    }, ROTATE_MS);

    return () => {
      closed = true;
      cancelAnimationFrame(raf);
      window.clearInterval(rotateTimer);
      stopRecording.current = null;
      if (rec && rec.state !== 'inactive') rec.stop();
      rec?.stream.getTracks().forEach((track) => track.stop());
      void audio.close();
      recorder.current = null;
      setReady(false);
    };
  }, [active]);

  function capture(): Promise<ClipFile | null> {
    if (!picked.current) return Promise.resolve(null);
    const stop = stopRecording.current;
    if (!stop) return Promise.resolve(previous.current);
    return stop();
  }

  return { capability, error, ready, capture };
}
