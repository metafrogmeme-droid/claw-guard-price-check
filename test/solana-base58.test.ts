// Base58 against an independent encoder.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// test/solana-core.test.ts at 41326122 ("base58"); the perps program id is replaced by the Memo program id.
// See PROVENANCE.md.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { decodeBase58, decodeKey, encodeBase58, isKey } from '../src/chain/solana/base58.js';
import { b58, unb58 } from './fixtures/solana/wire.js';

const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

describe('base58', () => {
  it('encodes and decodes known values', () => {
    expect(encodeBase58(new Uint8Array(32))).toBe('11111111111111111111111111111111');
    expect(encodeBase58(Uint8Array.from([0, 0, 1]))).toBe('112');
    expect(encodeBase58(new Uint8Array(0))).toBe('');
    expect(decodeBase58('112')).toEqual(Uint8Array.from([0, 0, 1]));
    expect(encodeBase58(unb58(MEMO_PROGRAM))).toBe(MEMO_PROGRAM);
    expect(decodeKey(MEMO_PROGRAM)).toEqual(unb58(MEMO_PROGRAM));
  });

  it('agrees with the independent encoder in the fixtures, both ways (property)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 80 }), (bytes) => {
        const text = encodeBase58(bytes);
        expect(text).toBe(b58(bytes));
        expect(decodeBase58(text)).toEqual(bytes);
      }),
    );
  });

  it('refuses characters outside the alphabet, an empty string, and keys of another length', () => {
    for (const bad of ['', '0', 'O', 'I', 'l', 'abc def', 'Memo+']) expect(decodeBase58(bad)).toBeUndefined();
    expect(decodeKey('112')).toBeUndefined();
    expect(isKey(MEMO_PROGRAM)).toBe(true);
    expect(isKey('112')).toBe(false);
    expect(isKey(5)).toBe(false);
  });
});
