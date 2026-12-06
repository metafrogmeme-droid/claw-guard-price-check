// How figures are written: exact decimals, and text from other services quoted so it cannot pass for the gate's
// own words or hide characters a terminal or a page would act on.
import { describe, expect, it } from 'vitest';

import { exact, hours, minutes, percent, quoted, seconds, usd } from '../src/check/format.js';

const ch = (code: number): string => String.fromCharCode(code);

describe('quoted', () => {
  it('puts text in double quotes and escapes quotes, backslashes and control characters as JSON does', () => {
    expect(quoted('TSLAx')).toBe('"TSLAx"');
    expect(quoted('a "b" \\ c' + ch(10) + 'd' + ch(27))).toBe('"a \\"b\\" \\\\ c\\nd\\u001b"');
  });

  it('writes characters that could hide or turn text around as escapes', () => {
    for (const code of [
      0x7f, 0x9b, 0xad, 0x61c, 0x180e, 0x200b, 0x200e, 0x2028, 0x2029, 0x202e, 0x2066, 0xfeff, 0xfff9,
    ]) {
      const escaped = `\\u${code.toString(16).padStart(4, '0')}`;
      expect(quoted(`x${ch(code)}y`), escaped).toBe(`"x${escaped}y"`);
    }
  });

  it('keeps other text as it is, and cuts it after 64 characters without splitting one', () => {
    expect(quoted('Wojak 2.0 ' + ch(0x4e2d) + ch(0x6587))).toBe(`"Wojak 2.0 ${ch(0x4e2d)}${ch(0x6587)}"`);
    expect(quoted('A'.repeat(64))).toBe(`"${'A'.repeat(64)}"`);
    expect(quoted('A'.repeat(65))).toBe(`"${'A'.repeat(64)}..."`);
    const face = String.fromCodePoint(0x1f600);
    expect(quoted(face.repeat(70))).toBe(`"${face.repeat(64)}..."`);
  });
});

describe('numbers', () => {
  it('writes a sum or product of Coingecko decimals and raw amounts in full', () => {
    expect(exact({ n: 6029n, d: 1000n })).toBe('6.029');
    expect(exact({ n: 41000n, d: 100n })).toBe('410');
    expect(exact({ n: 1n, d: 10n ** 64n })).toBe(`0.${'0'.repeat(63)}1`);
  });

  it('rounds anything else, or anything longer, to 64 places', () => {
    expect(exact({ n: 1n, d: 3n })).toBe(`0.${'3'.repeat(64)}`);
    expect(exact({ n: 1n, d: 10n ** 65n })).toBe('0');
    expect(exact({ n: 1n, d: -4n })).toBe('-0.25');
  });

  it('writes money to the millionth of a dollar, shares to four places, and spans of time', () => {
    expect(usd({ n: 50n, d: 1n })).toBe('50 USD');
    expect(usd({ n: 2n, d: 3n })).toBe('0.666667 USD');
    expect(percent({ n: 53842n, d: 100000n })).toBe('0.5384 %');
    expect(seconds(10_000)).toBe('10 s');
    expect(seconds(-5_001)).toBe('-5.001 s');
    expect(minutes(3_600_060)).toBe('60 min');
    expect(minutes(3_659_000)).toBe('61 min');
    expect(hours(86_399_000)).toBe('24 h');
    expect(hours(5_400_000)).toBe('1.5 h');
  });
});
