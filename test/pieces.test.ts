import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cburnettMarkup } from '../src/client/cburnett-set';
import { DEFAULT_PIECE_SET, loadPieceSet } from '../src/client/pieces';

const NAMES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];

describe('Cburnett pieces', () => {
  it('defaults to Classic when nothing is saved', () => {
    expect(DEFAULT_PIECE_SET).toBe('cburnett');
    expect(loadPieceSet()).toBe('cburnett');
  });

  it('keeps all twelve drawings and a GPL notice', () => {
    const dir = path.resolve('src/client/cburnett');
    for (const name of NAMES) {
      const svg = fs.readFileSync(path.join(dir, `${name}.svg`), 'utf8');
      expect(svg).toContain('viewBox="0 0 45 45"');
    }
    const notice = fs.readFileSync(path.resolve('LICENSES.md'), 'utf8');
    expect(notice).toContain('Colin M.L. Burnett');
    expect(notice).toContain('GPL-2.0');
    expect(fs.existsSync(path.resolve('LICENSES/GPL-2.0.txt'))).toBe(true);
  });

  it('inlines a drawing without the outer svg tag', () => {
    const pawn = cburnettMarkup('w', 'p');
    const knight = cburnettMarkup('b', 'n');
    expect(pawn.startsWith('<svg')).toBe(false);
    expect(pawn).toContain('fill="#fff"');
    expect(knight).toContain('fill="#000"');
    expect(pawn).not.toBe(knight);
  });
});
