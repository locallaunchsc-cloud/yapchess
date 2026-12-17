export type Color = 'w' | 'b';
export type TimeControlId = '1' | '3' | '5' | '10';
export type VoiceMode = 'voice' | 'listen';

export type EndReason =
  | 'checkmate'
  | 'resignation'
  | 'timeout'
  | 'disconnect'
  | 'skip'
  | 'stalemate'
  | 'threefold'
  | 'fifty-move'
  | 'insufficient'
  | 'agreement'
  | 'timeout-insufficient'
  | 'abandoned';

export type GameResult = {
  winner: 'white' | 'black' | null;
  reason: EndReason;
};

export type HistoryMove = {
  san: string;
  from: string;
  to: string;
  color: Color;
  flags: string;
};

export type MoveAck =
  | { ok: true; moveId: string; ply: number; fen: string; duplicate: boolean }
  | { ok: false; moveId: string; ply: number; fen: string; reason: string };

export type GameView = {
  id: string;
  mode: 'random' | 'invite';
  timeControl: TimeControlId;
  /** Half-moves played. The server assigns this; clients treat a gap as a missed move. */
  ply: number;
  fen: string;
  turn: Color;
  yourColor: Color;
  whiteName: string;
  blackName: string;
  whiteBadge: string;
  blackBadge: string;
  /** Win-tier code (YC/YJ/ITT/HGM) or the founder badge SHGM. Optional for older servers. */
  whiteRank?: string;
  blackRank?: string;
  whitePlus?: boolean;
  blackPlus?: boolean;
  /** Founding Member tag for Plus players. */
  whiteFounding?: boolean;
  blackFounding?: boolean;
  /** Plus style "color.frame" chosen by that player. Empty for default or non-Plus. */
  whiteStyle?: string;
  blackStyle?: string;
  whiteMs: number;
  blackMs: number;
  serverNow: number;
  clockRunning: boolean;
  initialMs: number;
  inCheck: boolean;
  lastMove: { from: string; to: string } | null;
  history: HistoryMove[];
  status: 'active' | 'finished';
  result: GameResult | null;
  drawOffer: 'white' | 'black' | null;
  rematchWhite: boolean;
  rematchBlack: boolean;
  opponentConnected: boolean;
  yourVoice: VoiceMode;
  opponentVoice: VoiceMode;
  opponentLeft: boolean;
  pgn: string;
  /** Set for a private room so both players can share or rematch on the same link. */
  roomCode: string | null;
  yourClips: boolean;
  opponentClips: boolean;
};

export type IceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

export type LobbyStats = {
  playersOnline: number;
  gamesInProgress: number;
  queue: number;
};

export type SessionInfo = {
  playerId: string;
  token: string;
  nickname: string;
  iceServers: IceServer[];
  testHooks: boolean;
  expired: boolean;
  resumed: boolean;
  plus: boolean;
  /** `null` is unlimited (YapChess+). A number is how many free clips this device has left. */
  freeClipsLeft: number | null;
  /** True when this session claimed the founder badge. */
  founder?: boolean;
  flexWaitMs: number;
  graceMs: number;
  stats: LobbyStats;
};

export const EMOJIS = ['😂', '🔥', '👑', '💀', '👏', '🤝', '😱', '❤️'] as const;
export type Emoji = (typeof EMOJIS)[number];

export function isEmoji(value: unknown): value is Emoji {
  return typeof value === 'string' && (EMOJIS as readonly string[]).includes(value);
}
