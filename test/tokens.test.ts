// The tokens the gate knows without asking (USDC, USDT and SOL, by mint), and sizes in whole tokens turned into
// raw units exactly.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { USDC_MINT, USDT_MINT } from '../src/check/policy.js';
import { knownToken, KNOWN_TOKENS, rawAmount, WSOL_MINT } from '../src/tokens.js';

describe('known tokens', () => {
  it('are USDC, USDT and wrapped SOL, by mint, with their decimals and Coingecko ids', () => {
    expect(KNOWN_TOKENS.map((t) => [t.symbol, t.mint, t.decimals, t.coingeckoId])).toEqual([
      ['USDC', USDC_MINT, 6, 'usd-coin'],
      ['USDT', USDT_MINT, 6, 'tether'],
      ['SOL', WSOL_MINT, 9, 'solana'],
    ]);
    expect(WSOL_MINT).toBe('So11111111111111111111111111111111111111112');
  });

  it('are found by mint, by Coingecko id and by symbol in any letter case, and nothing else is', () => {
    expect(knownToken(USDC_MINT)?.symbol).toBe('USDC');
    expect(knownToken('usd-coin')?.mint).toBe(USDC_MINT);
    expect(knownToken('usdc')?.mint).toBe(USDC_MINT);
    expect(knownToken('Sol')?.mint).toBe(WSOL_MINT);
    expect(knownToken('wrapped-solana')?.mint).toBe(WSOL_MINT);
    expect(knownToken('tether')?.mint).toBe(USDT_MINT);
    for (const other of ['tesla-xstock', 'TSLAx', '', 'usd', 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB'])
      expect(knownToken(other), other).toBeUndefined();
  });
});

describe('sizes in whole tokens', () => {
  it('become raw units exactly', () => {
    expect(rawAmount('50', 6)).toBe(50_000_000n);
    expect(rawAmount('0.5', 9)).toBe(500_000_000n);
    expect(rawAmount('1.000001', 6)).toBe(1_000_001n);
    expect(rawAmount('0.000001', 6)).toBe(1n);
    expect(rawAmount('7', 0)).toBe(7n);
    expect(rawAmount('18446744073709.551615', 6)).toBe(2n ** 64n - 1n);
  });

  it('refuse what is not a plain size above zero, more places than the token has, or more than a u64', () => {
    for (const [size, decimals] of [
      ['0', 6],
      ['0.0000001', 6],
      ['-1', 6],
      ['1e3', 6],
      ['', 6],
      ['1.', 6],
      ['.5', 6],
      [' 1', 6],
      ['1,5', 6],
      ['0x10', 6],
      ['1.5', 0],
      ['18446744073709.551616', 6],
    ] as const) {
      expect(() => rawAmount(size, decimals), `${size} at ${decimals}`).toThrow(RangeError);
    }
  });

  it('agree with whole numbers of raw units for any size that fits', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 2n ** 64n - 1n }), fc.integer({ min: 0, max: 12 }), (raw, d) => {
        const text = raw.toString().padStart(d + 1, '0');
        const size = d === 0 ? text : `${text.slice(0, -d)}.${text.slice(-d)}`;
        expect(rawAmount(size, d)).toBe(raw);
      }),
    );
  });
});
