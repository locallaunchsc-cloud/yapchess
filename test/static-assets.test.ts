import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cacheControlFor, packClient, selectBody } from '../src/server/static-assets';

describe('static assets', () => {
  it('keeps hashed files immutable and serves a smaller gzip body', () => {
    expect(cacheControlFor('/assets/index-CNGep1Zm.js')).toBe('public, max-age=31536000, immutable');
    expect(cacheControlFor('/')).toBe('no-cache');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yap-assets-'));
    const assets = path.join(dir, 'assets');
    fs.mkdirSync(assets);
    fs.writeFileSync(path.join(assets, 'app-abcdefgh.js'), `console.log(${JSON.stringify('x'.repeat(800))});`);
    fs.writeFileSync(path.join(dir, 'index.html'), '<html>__LANG__</html>');
    const packed = packClient(dir);
    expect(packed.has('/index.html')).toBe(false);
    const file = packed.get('/assets/app-abcdefgh.js');
    expect(file?.cacheControl).toContain('immutable');
    expect(file?.gz?.length ?? Number.MAX_SAFE_INTEGER).toBeLessThan(file?.raw.length ?? 0);
    const gzip = selectBody(file!, 'gzip, deflate');
    expect(gzip.encoding).toBe('gzip');
    const brotli = selectBody(file!, 'br, gzip');
    expect(brotli.encoding).toBe('br');
    const raw = selectBody(file!, 'identity');
    expect(raw.encoding).toBeNull();
  });
});