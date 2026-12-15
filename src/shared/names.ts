const LEFT = [
  'Salty',
  'Feral',
  'Cozy',
  'Rapid',
  'Legal',
  'Blunder',
  'Yapping',
  'Silent',
  'Chaotic',
  'Forked',
  'Pinned',
  'Dusty',
  'Royal',
  'Petty',
  'Loud',
  'Late',
  'Wicked',
  'Gentle',
  'Swift',
  'Crooked',
];

const RIGHT = [
  'Bishop',
  'Rook',
  'Knight',
  'Pawn',
  'King',
  'Queen',
  'Gambit',
  'Fork',
  'Pin',
  'Skewer',
  'Blitz',
  'Castle',
  'File',
  'Rank',
  'Check',
  'Zug',
];

export function randomNickname(rng: () => number = Math.random): string {
  const left = LEFT[Math.floor(rng() * LEFT.length)] ?? 'Salty';
  const right = RIGHT[Math.floor(rng() * RIGHT.length)] ?? 'Rook';
  const n = 10 + Math.floor(rng() * 90);
  return `${left}${right}${n}`;
}

export function sanitizeNickname(input: unknown, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const clean = input
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  if (clean.length < 2) return fallback;
  return clean;
}
