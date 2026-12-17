/** Win-count badges, free for everyone. Shown next to a player's name. */
export const WIN_TIERS = [
  { wins: 25, code: 'YC', title: 'Yap Champ' },
  { wins: 100, code: 'YJ', title: 'Yung Jedi' },
  { wins: 500, code: 'ITT', title: 'International Trash Talker' },
  { wins: 1000, code: 'HGM', title: 'HGM' },
] as const;

export type WinCode = (typeof WIN_TIERS)[number]['code'];
/** Name badge codes: a win tier, or the founder badge. */
export type RankCode = WinCode | 'SHGM';

export const FOUNDER_TITLE = 'Super Hood Grandmaster';

export function cleanWins(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : 0;
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(1_000_000, Math.floor(n));
}

export function tierForWins(wins: number): (typeof WIN_TIERS)[number] | null {
  let best: (typeof WIN_TIERS)[number] | null = null;
  for (const tier of WIN_TIERS) if (cleanWins(wins) >= tier.wins) best = tier;
  return best;
}

export function rankForWins(wins: number): WinCode | '' {
  return tierForWins(wins)?.code ?? '';
}

export function sanitizeRank(value: unknown): RankCode | '' {
  if (value === 'SHGM') return 'SHGM';
  return typeof value === 'string' && WIN_TIERS.some((tier) => tier.code === value) ? (value as WinCode) : '';
}

export function titleForRank(rank: string): string {
  if (rank === 'SHGM') return FOUNDER_TITLE;
  return WIN_TIERS.find((tier) => tier.code === rank)?.title ?? '';
}

export type WinProgress = {
  wins: number;
  /** Wins at the start of this stretch (the tier already earned, or 0). */
  from: number;
  /** Next threshold, or null when every badge is earned. */
  next: number | null;
  nextCode: WinCode | null;
  nextTitle: string | null;
  /** 0..1 progress from `from` to `next`. */
  ratio: number;
  current: WinCode | null;
};

export function winProgress(rawWins: number): WinProgress {
  const wins = cleanWins(rawWins);
  const current = tierForWins(wins);
  const next = WIN_TIERS.find((tier) => wins < tier.wins) ?? null;
  const from = current?.wins ?? 0;
  const ratio = next ? Math.max(0, Math.min(1, (wins - from) / (next.wins - from))) : 1;
  return {
    wins,
    from,
    next: next?.wins ?? null,
    nextCode: next?.code ?? null,
    nextTitle: next?.title ?? null,
    ratio,
    current: current?.code ?? null,
  };
}

/** The badge newly earned by moving from `before` to `after` wins, if any. */
export function unlockedTier(before: number, after: number): (typeof WIN_TIERS)[number] | null {
  const a = tierForWins(before);
  const b = tierForWins(after);
  return b && b.code !== a?.code ? b : null;
}
