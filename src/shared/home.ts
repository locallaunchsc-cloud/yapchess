/**
 * Header Home during a live game asks for a second tap. Queue, game over,
 * and the post-game buttons leave immediately.
 */
export function homeDecision(input: { live: boolean; armed: boolean }): { leave: boolean; armed: boolean } {
  if (!input.live) return { leave: true, armed: false };
  if (!input.armed) return { leave: false, armed: true };
  return { leave: true, armed: false };
}

/** What leaving for the lobby has to clean up. A finished game is not a forfeit. */
export function homeEffects(input: { queued: boolean; live: boolean }): {
  cancelQueue: boolean;
  forfeit: boolean;
  closeVoice: boolean;
  phase: 'lobby';
} {
  return {
    cancelQueue: input.queued,
    forfeit: input.live,
    closeVoice: true,
    phase: 'lobby',
  };
}
