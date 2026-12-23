import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server/create-server';

let server: RunningServer;
beforeAll(async () => {
  server = await startServer({ port: 0, host: '127.0.0.1', publicUrl: 'http://127.0.0.1', logLevel: 'error' });
});
afterAll(async () => {
  await server.close();
});

function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\ssrc)[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`,
  );
}

describe('security headers', () => {
  it('sets CSP, frame, HSTS, nosniff and referrer headers on every response', async () => {
    for (const path of ['/', '/health', '/creator', '/missing-page']) {
      const res = await fetch(server.url + path);
      const csp = res.headers.get('content-security-policy') ?? '';
      expect(csp, path).toContain("frame-ancestors 'none'");
      expect(csp, path).toContain("object-src 'none'");
      expect(res.headers.get('x-frame-options'), path).toBe('DENY');
      expect(res.headers.get('strict-transport-security'), path).toBe('max-age=31536000');
      expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(res.headers.get('referrer-policy'), path).toBe('strict-origin-when-cross-origin');
    }
  });

  it('allows every inline script the pages ship', async () => {
    for (const path of ['/', '/creator']) {
      const res = await fetch(server.url + path);
      const csp = res.headers.get('content-security-policy') ?? '';
      const hashes = inlineScriptHashes(await res.text());
      expect(hashes.length, path).toBeGreaterThan(0);
      for (const hash of hashes) expect(csp, `${path} ${hash}`).toContain(hash);
    }
  });
});
