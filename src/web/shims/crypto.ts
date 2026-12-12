// node:crypto in the browser bundle: createHash('sha256') only, the one call the receipts make
// (src/receipts/canonical.ts). The check never signs in the browser.
import { sha256 } from '../sha256.js';

export interface Hash {
  update(text: string, encoding?: 'utf8'): Hash;
  digest(encoding: 'hex' | 'base64'): string;
}

export function createHash(algorithm: string): Hash {
  if (algorithm !== 'sha256') throw new Error('the browser bundle hashes with sha256 only');
  const parts: Uint8Array[] = [];
  const hash: Hash = {
    update: (text) => {
      parts.push(new TextEncoder().encode(text));
      return hash;
    },
    digest: (encoding) => {
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        all.set(p, at);
        at += p.length;
      }
      const bytes = sha256(all);
      if (encoding === 'hex') return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return btoa(String.fromCharCode(...bytes));
    },
  };
  return hash;
}
