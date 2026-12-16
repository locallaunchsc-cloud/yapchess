import bB from './cburnett/bB.svg?raw';
import bK from './cburnett/bK.svg?raw';
import bN from './cburnett/bN.svg?raw';
import bP from './cburnett/bP.svg?raw';
import bQ from './cburnett/bQ.svg?raw';
import bR from './cburnett/bR.svg?raw';
import wB from './cburnett/wB.svg?raw';
import wK from './cburnett/wK.svg?raw';
import wN from './cburnett/wN.svg?raw';
import wP from './cburnett/wP.svg?raw';
import wQ from './cburnett/wQ.svg?raw';
import wR from './cburnett/wR.svg?raw';

/** Inner markup of a Cburnett drawing, ready to drop into our own `<svg>`. */
export function cburnettMarkup(color: string, type: string): string {
  const raw = DRAWINGS[`${color}${type}`] ?? DRAWINGS.wP;
  return raw.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
}

const DRAWINGS: Record<string, string> = {
  wk: wK,
  wq: wQ,
  wr: wR,
  wb: wB,
  wn: wN,
  wp: wP,
  bk: bK,
  bq: bQ,
  br: bR,
  bb: bB,
  bn: bN,
  bp: bP,
};
