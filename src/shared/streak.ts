export type StreakOutcome = 'win' | 'loss' | 'draw' | 'none';

export function nextStreak(streak: number, outcome: StreakOutcome): number {
  if (outcome === 'win') return streak + 1;
  if (outcome === 'loss') return 0;
  return streak;
}
