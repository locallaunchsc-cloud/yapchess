export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms));
  const tenths = Math.floor((total % 1000) / 100);
  const secsTotal = Math.floor(total / 1000);
  const minutes = Math.floor(secsTotal / 60);
  const seconds = secsTotal % 60;
  const body = `${minutes}:${seconds.toString().padStart(2, '0')}`;
  if (total < 20_000) return `${body}.${tenths}`;
  return body;
}
