// What the browser bundle puts in place of node:crypto, node:path and node:fs/promises, and the receipt log a
// page keeps in memory. The sha256 is checked against node:crypto, so a receipt hashed in the browser is the
// receipt the CLI would verify.
import { createHash as nodeHash } from 'node:crypto';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { MemoryLog } from '../src/receipts/memory-log.js';
import { verifyChain } from '../src/receipts/receipt.js';
import { createHash } from '../src/web/shims/crypto.js';
import { appendFile, mkdir, readdir, readFile } from '../src/web/shims/fs.js';
import { dirname, join } from '../src/web/shims/path.js';
import { sha256 } from '../src/web/sha256.js';

const hexOf = (text: string): string => nodeHash('sha256').update(text, 'utf8').digest('hex');

describe('sha256', () => {
  it('matches node:crypto on known texts, across block edges, and on any text', () => {
    const texts = [
      '',
      'abc',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'a'.repeat(1000),
      'Zürich 東京 🚀',
    ];
    for (const t of texts)
      expect(createHash('sha256').update(t, 'utf8').digest('hex'), t.slice(0, 10)).toBe(hexOf(t));
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (t) => {
        expect(createHash('sha256').update(t, 'utf8').digest('hex')).toBe(hexOf(t));
      }),
    );
  });

  it('gives base64 too, and takes text in more than one update', () => {
    expect(createHash('sha256').update('ab').update('c').digest('base64')).toBe(
      nodeHash('sha256').update('abc').digest('base64'),
    );
    expect(sha256(new Uint8Array([1, 2, 3]))).toEqual(
      new Uint8Array(
        nodeHash('sha256')
          .update(Buffer.from([1, 2, 3]))
          .digest(),
      ),
    );
  });

  it('knows sha256 only', () => {
    expect(() => createHash('md5')).toThrow(/sha256 only/);
  });
});

describe('path and fs in the browser', () => {
  it('joins and splits with slashes', () => {
    expect(join('runs', 'receipts.jsonl')).toBe('runs/receipts.jsonl');
    expect(join('a/', '/b', 'c')).toBe('a/b/c');
    expect(dirname('runs/receipts.jsonl')).toBe('runs');
    expect(dirname('receipts.jsonl')).toBe('.');
  });

  it('has no file system: every call rejects and says so', async () => {
    for (const p of [readFile('x'), readdir('x'), appendFile('x', 'y'), mkdir('x')]) {
      await expect(p).rejects.toThrow(/no file system in the browser/);
    }
  });
});

describe('a receipt log in memory', () => {
  it('chains its receipts as the journal does, one append at a time', async () => {
    let t = Date.parse('2026-12-12T18:00:00.000Z');
    const log = new MemoryLog(() => new Date((t += 1000)));
    const seen: number[] = [];
    const appends = [1, 2, 3].map((n) =>
      log.appendWith((receipts) => {
        seen.push(receipts.length);
        return { kind: 'check', policyHash: '0'.repeat(64), data: { n } };
      }),
    );
    const receipts = await Promise.all(appends);
    expect(seen).toEqual([0, 1, 2]);
    expect(receipts.map((r) => r.seq)).toEqual([0, 1, 2]);
    expect(receipts[1]?.ts).toBe('2026-12-12T18:00:02.000Z');
    expect(verifyChain(log.receipts).ok).toBe(true);
  });

  it('an append that fails writes nothing and does not stop the next', async () => {
    const log = new MemoryLog();
    await expect(
      log.appendWith(() => {
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    await log.appendWith(() => ({ kind: 'check', policyHash: '0'.repeat(64), data: {} }));
    expect(log.receipts.map((r) => r.seq)).toEqual([0]);
  });
});
