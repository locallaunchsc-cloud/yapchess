import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

export type PackedAsset = {
  raw: Buffer;
  gz: Buffer | null;
  br: Buffer | null;
  type: string;
  cacheControl: string;
};

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

const SKIP_COMPRESS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff', '.woff2', '.gz', '.br']);

export function cacheControlFor(urlPath: string): string {
  if (urlPath === '/index.html' || urlPath === '/') return 'no-cache';
  if (urlPath.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  return 'public, max-age=3600';
}

/** Read the built client once and keep gzip and brotli copies in memory. */
export function packClient(dir: string): Map<string, PackedAsset> {
  const packed = new Map<string, PackedAsset>();
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return packed;
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      const abs = path.join(current, name);
      const info = statSync(abs);
      if (info.isDirectory()) {
        walk(abs);
        continue;
      }
      const rel = `/${path.relative(dir, abs).split(path.sep).join('/')}`;
      if (rel === '/index.html') continue;
      const ext = path.extname(name).toLowerCase();
      const raw = readFileSync(abs);
      const compressible = !SKIP_COMPRESS.has(ext) && raw.length >= 256;
      const gz = compressible ? gzipSync(raw, { level: 6 }) : null;
      const br = compressible ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : null;
      packed.set(rel, {
        raw,
        gz: gz && gz.length < raw.length ? gz : null,
        br: br && br.length < raw.length ? br : null,
        type: TYPES[ext] ?? 'application/octet-stream',
        cacheControl: cacheControlFor(rel),
      });
    }
  };
  walk(dir);
  return packed;
}

export function selectBody(asset: PackedAsset, accept: string | undefined): { body: Buffer; encoding: string | null } {
  const header = accept ?? '';
  if (asset.br && header.includes('br')) return { body: asset.br, encoding: 'br' };
  if (asset.gz && header.includes('gzip')) return { body: asset.gz, encoding: 'gzip' };
  return { body: asset.raw, encoding: null };
}
