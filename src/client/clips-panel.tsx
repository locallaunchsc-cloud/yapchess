import { useEffect, useRef, useState } from 'react';
import { hasMessageKey, type MessageKey } from '../shared/i18n';
import type { BoardThemeId } from './board-theme';
import { ClipDock } from './ClipDock';
import { useT } from './i18n';
import { clipIntroFresh, downloadClip, markClipIntroSeen, shareClip } from './clips';
import { useClipRecorder } from './use-clips';
import type { PieceSetId } from './pieces';

type ClipFile = { blob: Blob; mime: string; ext: string };

type Props = {
  gameId: string;
  yourClips: boolean;
  opponentClips: boolean;
  entitled: boolean;
  freeLeft: number | null;
  fen: string;
  lastMove: { from: string; to: string } | null;
  theme: BoardThemeId;
  whiteName: string;
  blackName: string;
  pieceSet: PieceSetId;
  clipMark?: string;
  supporter?: boolean;
  whiteRank?: string;
  blackRank?: string;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onClips: (on: boolean) => void;
  onFeature: (feature: 'clips' | 'review') => void;
  onFreeClip: () => void;
  onPlus: (reason: MessageKey) => void;
  onClipSaved?: () => void;
};

export function ClipsPanel(props: Props) {
  const tr = useT();
  const [clipsOn, setClipsOn] = useState(props.yourClips);
  const [intro, setIntro] = useState(clipIntroFresh);
  const [confirm, setConfirm] = useState<{ message: MessageKey; file: ClipFile | null; actions: boolean; count: boolean } | null>(null);
  const confirmNeedsCount = useRef(false);
  useEffect(() => {
    setClipsOn(props.yourClips);
    setConfirm(null);
  }, [props.gameId]);
  useEffect(() => {
    if (props.yourClips) setClipsOn(true);
  }, [props.yourClips]);
  // Buffer locally for the whole game so the first Clip it tap already has the last 30 seconds.
  const clips = useClipRecorder(props.entitled || props.freeLeft == null || props.freeLeft > 0, {
    local: props.localStream,
    remote: props.remoteStream,
    fen: props.fen,
    lastMove: props.lastMove,
    theme: props.theme,
    whiteName: props.whiteName,
    blackName: props.blackName,
    pieceSet: props.pieceSet,
    clipMark: props.clipMark,
    supporter: props.supporter,
    whiteRank: props.whiteRank,
    blackRank: props.blackRank,
  });

  function dismissIntro() {
    markClipIntroSeen();
    setIntro(false);
  }

  function spendFreeClip(file: ClipFile | null) {
    if (!file || props.entitled || !confirmNeedsCount.current) return file;
    confirmNeedsCount.current = false;
    props.onFreeClip();
    props.onClipSaved?.();
    return file;
  }

  async function onClipIt() {
    dismissIntro();
    if (!props.entitled && (props.freeLeft ?? 0) <= 0) {
      props.onPlus('plus.clips');
      return;
    }
    if (!clips.capability.ok) {
      setConfirm({ message: clips.capability.reason, file: null, actions: false, count: false });
      return;
    }
    const justArmed = !clipsOn;
    if (justArmed) {
      setClipsOn(true);
      props.onClips(true);
      props.onFeature('clips');
    }
    if (!props.entitled) confirmNeedsCount.current = true;
    setConfirm({ message: 'clip.saving', file: null, actions: true, count: !props.entitled });
    const file = await clips.capture();
    if (file) {
      setConfirm({ message: 'clip.ready', file, actions: true, count: false });
      spendFreeClip(file);
      return;
    }
    setConfirm({
      message: 'clip.armed',
      file: null,
      actions: true,
      count: !props.entitled && confirmNeedsCount.current,
    });
  }

  async function currentFile() {
    if (confirm?.file) return confirm.file;
    return clips.capture();
  }

  async function onDownload() {
    const file = spendFreeClip(await currentFile());
    if (!file) {
      setConfirm({ message: 'clip.bufferDownload', file: null, actions: true, count: confirmNeedsCount.current });
      return;
    }
    downloadClip([file.blob], file.mime, file.ext);
    setConfirm({ message: 'clip.ready', file, actions: true, count: false });
  }

  async function onShare() {
    const file = spendFreeClip(await currentFile());
    if (!file) {
      setConfirm({ message: 'clip.bufferShare', file: null, actions: true, count: confirmNeedsCount.current });
      return;
    }
    await shareClip(file.blob, file.mime, file.ext);
    setConfirm({ message: 'clip.ready', file, actions: true, count: false });
  }

  return (
    <>
    {clips.error ? <p className="hint">{hasMessageKey(clips.error) ? tr(clips.error) : clips.error}</p> : null}
    <ClipDock
      intro={intro}
      clipsOn={clipsOn || props.yourClips}
      opponentOnly={props.opponentClips && !clipsOn && !props.yourClips}
      freeLeft={props.freeLeft}
      confirm={confirm}
      onClip={() => void onClipIt()}
      onDismissIntro={dismissIntro}
      onDownload={() => void onDownload()}
      onShare={() => void onShare()}
      onCloseConfirm={() => setConfirm(null)}
    />
    </>
  );
}
