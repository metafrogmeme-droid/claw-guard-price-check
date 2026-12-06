// Exact decimal arithmetic for money and percentages. Prices arrive as decimal strings and amounts as raw
// units; the rules compare them as exact ratios of whole numbers, so no floating point touches a price.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  add,
  cmp,
  div,
  fromLimit,
  fromRaw,
  mul,
  parseDecimal,
  sub,
  toDecimal,
  type Ratio,
} from '../src/check/decimal.js';

const r = (n: bigint, d = 1n): Ratio => ({ n, d });

/** A decimal the test knows to be well formed. */
function dec(text: string): Ratio {
  const v = parseDecimal(text);
  if (v === undefined) throw new Error(`not a decimal: ${text}`);
  return v;
}

describe('decimal: reading', () => {
  it('reads plain decimals as Coingecko writes them, however long', () => {
    expect(parseDecimal('0.002084321639')).toEqual({ n: 2_084_321_639n, d: 10n ** 12n });
    expect(parseDecimal('100000')).toEqual({ n: 100_000n, d: 1n });
    expect(parseDecimal('0')).toEqual({ n: 0n, d: 1n });
    const long = '327436.129455492952500291981212035111416063520235345591137965837590196823952';
    expect(toDecimal(dec(long), 6)).toBe('327436.129455');
  });

  it('reads nothing else: no sign, no exponent, no separator, no bare dot', () => {
    for (const bad of [
      '',
      '.5',
      '5.',
      '-1',
      '+1',
      '1e5',
      '1E5',
      '1,5',
      ' 1',
      '1 ',
      'NaN',
      'Infinity',
      '0x10',
      '1.2.3',
    ])
      expect(parseDecimal(bad), bad).toBeUndefined();
  });

  it('turns raw token units into whole tokens', () => {
    expect(cmp(fromRaw(50_000_000n, 6), dec('50'))).toBe(0);
    expect(cmp(fromRaw(12_129_460n, 8), dec('0.1212946'))).toBe(0);
    expect(cmp(fromRaw(1n, 0), dec('1'))).toBe(0);
    expect(() => fromRaw(1n, -1)).toThrow(RangeError);
    expect(() => fromRaw(1n, 1.5)).toThrow(RangeError);
    expect(() => fromRaw(1n, 256)).toThrow(RangeError);
  });

  it('reads a policy limit, a plain JSON number, as the decimal it prints as', () => {
    expect(cmp(fromLimit(0.1), dec('0.1'))).toBe(0);
    expect(cmp(fromLimit(100_000), dec('100000'))).toBe(0);
    expect(cmp(fromLimit(49.99), dec('49.99'))).toBe(0);
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1e21, 1e-7])
      expect(() => fromLimit(bad), String(bad)).toThrow(RangeError);
  });
});

describe('decimal: arithmetic', () => {
  it('adds, subtracts, multiplies, divides and compares exactly', () => {
    // 0.1 + 0.2 is exactly 0.3 here, unlike in floating point
    expect(cmp(add(dec('0.1'), dec('0.2')), dec('0.3'))).toBe(0);
    expect(toDecimal(sub(dec('0.1'), dec('0.2')), 4)).toBe('-0.1');
    expect(toDecimal(mul(dec('0.1212946'), dec('410')), 10)).toBe('49.730786');
    // what 50 USDC pays per TSLAx at the least amount out of the recorded quote
    expect(toDecimal(div(dec('50'), dec('0.1212946')), 6)).toBe('412.219505');
    expect(cmp(dec('1'), dec('1.0000'))).toBe(0);
    expect(cmp(dec('2'), dec('10'))).toBe(-1);
    expect(cmp(dec('10'), dec('2'))).toBe(1);
    expect(cmp(r(-1n, 3n), r(1n, 3n))).toBe(-1);
  });

  it('refuses to divide by zero, and a ratio with a zero denominator', () => {
    expect(() => div(dec('1'), dec('0'))).toThrow(RangeError);
    expect(() => div(dec('1'), r(0n, 7n))).toThrow(RangeError);
    expect(() => add(dec('1'), r(1n, 0n))).toThrow(RangeError);
    expect(() => toDecimal(r(1n, 0n), 2)).toThrow(RangeError);
  });

  it('keeps a negative divisor exact', () => {
    expect(toDecimal(div(dec('1'), r(-4n)), 4)).toBe('-0.25');
    expect(cmp(div(r(-1n), r(-4n)), dec('0.25'))).toBe(0);
  });

  it('agrees with whole-number arithmetic for any values (property)', () => {
    const big = fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n });
    const den = fc.bigInt({ min: 1n, max: 10n ** 20n });
    fc.assert(
      fc.property(big, den, big, den, (an, ad, bn, bd) => {
        const a = r(an, ad);
        const b = r(bn, bd);
        expect(cmp(sub(add(a, b), b), a)).toBe(0);
        expect(cmp(add(a, b), add(b, a))).toBe(0);
        expect(cmp(mul(a, b), mul(b, a))).toBe(0);
        if (bn !== 0n) expect(cmp(mul(div(a, b), b), a)).toBe(0);
        expect(cmp(a, b) + cmp(b, a)).toBe(0);
      }),
    );
  });
});

describe('decimal: printing', () => {
  it('rounds half away from zero and drops trailing zeros', () => {
    expect(toDecimal(r(2n, 3n), 4)).toBe('0.6667');
    expect(toDecimal(r(-2n, 3n), 4)).toBe('-0.6667');
    expect(toDecimal(r(1n, 2n), 0)).toBe('1');
    expect(toDecimal(r(-1n, 2n), 0)).toBe('-1');
    expect(toDecimal(r(15n, 10n), 4)).toBe('1.5');
    expect(toDecimal(r(1234n), 2)).toBe('1234');
    expect(toDecimal(r(5n, -10n), 1)).toBe('-0.5');
  });

  it('never prints a negative zero', () => {
    expect(toDecimal(r(1n, 100_000n), 4)).toBe('0');
    expect(toDecimal(r(-1n, 100_000n), 4)).toBe('0');
    expect(toDecimal(r(0n, 3n), 2)).toBe('0');
  });

  it('prints raw units back to the decimal they came from (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 2n ** 64n - 1n }),
        fc.integer({ min: 0, max: 30 }),
        (raw, decimals) => {
          const v = fromRaw(raw, decimals);
          expect(cmp(dec(toDecimal(v, decimals)), v)).toBe(0);
        },
      ),
    );
  });

  it('refuses a number of places that is not a whole number from 0 to 64', () => {
    for (const places of [-1, 1.5, 65]) expect(() => toDecimal(r(1n), places)).toThrow(RangeError);
  });
});
