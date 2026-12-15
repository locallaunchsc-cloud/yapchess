export type MoveSound = 'move' | 'capture' | 'castle' | 'check' | 'promote';

export function soundFor(move: { flags: string; san: string }): MoveSound {
  if (move.san.includes('#') || move.san.includes('+')) return 'check';
  if (move.flags.includes('k') || move.flags.includes('q') || move.san.startsWith('O-')) return 'castle';
  if (move.flags.includes('p')) return 'promote';
  if (move.flags.includes('c') || move.flags.includes('e')) return 'capture';
  return 'move';
}
