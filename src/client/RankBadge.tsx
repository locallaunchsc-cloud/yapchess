import { FOUNDER_TITLE, sanitizeRank, titleForRank } from '../shared/wins';

/** Short colored badge next to a player's name: win tier, or the gold founder badge. */
export function RankBadge(props: { rank: string | undefined; testId?: string }) {
  const rank = sanitizeRank(props.rank ?? '');
  if (!rank) return null;
  const founder = rank === 'SHGM';
  return (
    <span
      className={founder ? 'rank-badge founder' : `rank-badge rank-${rank.toLowerCase()}`}
      data-testid={props.testId ?? 'rank-badge'}
      data-rank={rank}
      title={titleForRank(rank)}
    >
      {founder ? FOUNDER_TITLE : rank}
    </span>
  );
}

export function FoundingTag() {
  return (
    <span className="founding-tag" data-testid="founding-tag" title="Founding Member">
      Founding Member
    </span>
  );
}

export function SupporterChip() {
  return (
    <span className="supporter-chip" data-testid="supporter-chip">
      HoodChess supporter
    </span>
  );
}

export function PlusMark() {
  return (
    <span className="plus-mark" data-testid="plus-mark" title="YapChess+">
      +
    </span>
  );
}
