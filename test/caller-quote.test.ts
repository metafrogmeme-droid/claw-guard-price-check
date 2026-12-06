// The caller's own quote: the Jupiter answer an agent is about to sign, passed to the check together with the
// time the agent fetched it. It is labelled "from the caller", never as a quote the gate fetched itself.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { callerQuote } from '../src/quote/caller.js';
import { orderPath, parseOrder } from '../src/quote/jupiter.js';
import { QuoteError, QuoteMismatchError, type QuoteRequest } from '../src/quote/types.js';
import { sourceLine } from '../src/sourced.js';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const USDC_TSLAX = JSON.parse(readFileSync(join(FIXTURES, 'jupiter', 'order.usdc-tslax.json'), 'utf8')) as {
  body: Record<string, unknown>;
};
const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';
const usdcTslax: QuoteRequest = { inputMint: USDC, outputMint: TSLAX, amount: 50_000_000n, slippageBps: 50 };
const QUOTED_AT = '2026-12-06T13:39:02.657Z';

/** What `fn` throws, or undefined when it does not throw. */
function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

const MISMATCHES: [string, Record<string, unknown>][] = [
  ['input mint', { inputMint: SOL }],
  ['output mint', { outputMint: SOL }],
  ['amount', { inAmount: '49999999' }],
  ['mode', { swapMode: 'ExactOut' }],
  ['slippage', { slippageBps: 51 }],
];

describe('the caller quote', () => {
  it('reads the Jupiter answer with the time the caller fetched it, labelled as from the caller', () => {
    const got = callerQuote({ ...USDC_TSLAX.body, quotedAt: QUOTED_AT }, usdcTslax);
    expect(got.value).toEqual(parseOrder(USDC_TSLAX.body, usdcTslax));
    expect(got.provenance).toEqual({
      provider: 'jupiter',
      endpoint: orderPath(usdcTslax),
      fetchedAt: QUOTED_AT,
      mode: 'caller',
    });
    expect(got.credit).toBeUndefined();
    expect(sourceLine(got.provenance)).toBe(
      `jupiter quote from the caller for GET ${orderPath(usdcTslax)}, quoted at ${QUOTED_AT}`,
    );
  });

  it('writes the time back the way receipts write times', () => {
    const got = callerQuote({ ...USDC_TSLAX.body, quotedAt: '2026-12-06T13:39:02Z' }, usdcTslax);
    expect(got.provenance.fetchedAt).toBe('2026-12-06T13:39:02.000Z');
  });

  it('needs the time the caller fetched it, as an ISO 8601 time in UTC', () => {
    for (const quotedAt of [
      undefined,
      '',
      'now',
      '2026-12-06',
      Date.parse(QUOTED_AT),
      '2026-12-06T13:39:02+01:00',
      '2026-13-06T13:39:02Z',
      // days and hours that do not exist, which Date.parse rolls over into the next ones
      '2026-11-31T13:39:02Z',
      '2026-12-06T24:00:00Z',
    ]) {
      const e = thrown(() => callerQuote({ ...USDC_TSLAX.body, quotedAt }, usdcTslax));
      expect(e, String(quotedAt)).toBeInstanceOf(QuoteError);
      expect(e, String(quotedAt)).not.toBeInstanceOf(QuoteMismatchError);
      expect((e as Error).message, String(quotedAt)).toMatch(/quotedAt/);
    }
  });

  it('tells a quote for another swap (a mismatch) apart from a quote it cannot read', () => {
    for (const [why, change] of MISMATCHES)
      expect(
        () => callerQuote({ ...USDC_TSLAX.body, ...change, quotedAt: QUOTED_AT }, usdcTslax),
        why,
      ).toThrow(QuoteMismatchError);
    const unreadable: unknown[] = [
      null,
      'a quote',
      [],
      { ...USDC_TSLAX.body, otherAmountThreshold: '12190414', quotedAt: QUOTED_AT },
      { ...USDC_TSLAX.body, routePlan: [], quotedAt: QUOTED_AT },
      { error: 'Could not find any route', quotedAt: QUOTED_AT },
    ];
    for (const body of unreadable) {
      const e = thrown(() => callerQuote(body, usdcTslax));
      expect(e, JSON.stringify(body)).toBeInstanceOf(QuoteError);
      expect(e, JSON.stringify(body)).not.toBeInstanceOf(QuoteMismatchError);
    }
  });
});

describe('a Jupiter answer for another swap', () => {
  it('is a QuoteMismatchError, which is still a QuoteError with the same words as before', () => {
    for (const [why, change] of MISMATCHES) {
      const e = thrown(() => parseOrder({ ...USDC_TSLAX.body, ...change }, usdcTslax));
      expect(e, why).toBeInstanceOf(QuoteMismatchError);
      expect(e, why).toBeInstanceOf(QuoteError);
      expect((e as Error).name, why).toBe('QuoteMismatchError');
    }
    expect(() => parseOrder({ ...USDC_TSLAX.body, outputMint: SOL }, usdcTslax)).toThrow(
      'Jupiter quoted another pair of mints than the one asked for',
    );
  });
});
