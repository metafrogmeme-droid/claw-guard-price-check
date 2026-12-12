// The stock reference of a listed stock token: Pyth's US equity price first, Coingecko's price as the
// cross-check. Without a usable Pyth price the owner decides (STOCK_REFERENCE_UNAVAILABLE), and the stock
// price gap falls back to Coingecko's price.
import { describe, expect, it } from 'vitest';

import { runCheck } from '../src/check/pipeline.js';
import { parsePolicy } from '../src/check/policy.js';
import { pythSource } from '../src/reference/pyth.js';
import { pythFeedsPath } from '../src/reference/requests.js';
import { check, pyth, session, USDC_TSLAX, world, worldFetch } from './fixtures/check/world.js';

describe('stock reference', () => {
  it('Hermes down, no US feed, or no price: a hold naming why, and the gap against Coingecko', async () => {
    const cases: [string, Parameters<typeof world>[0], RegExp][] = [
      ['feed list down', (w) => (w.fail[pythFeedsPath('TSLA')] = { status: 503 }), /HTTP 503/],
      ['no US feed', (w) => (w.pyth = {}), /Pyth has no Equity\.US\.TSLA\/USD feed/],
      ['no price', (w) => (pyth(w, 'TSLA').price = null), /no price for feed/],
      [
        'price 0',
        (w) => (pyth(w, 'TSLA').price = '0'),
        /Pyth gives no price above 0 for Equity\.US\.TSLA\/USD/,
      ],
    ];
    for (const [what, edit, why] of cases) {
      const r = await check(world(edit));
      expect(r.line, what).toBe('Needs your OK: STOCK_REFERENCE_UNAVAILABLE');
      expect(r.findings[0]?.reason, what).toMatch(why);
      expect(r.findings[0]?.reason, what).toMatch(/measured against Coingecko's market price instead$/);
      expect(r.figures.find((f) => f.name === 'stock price gap')?.source, what).toBe(
        "computed: paid per stock token / Coingecko's market price - 1",
      );
    }
  });

  it('without a Pyth key: the hold says how to get a price, and nothing is sent for it', async () => {
    const w = world();
    const s = await session(w);
    const calls: string[] = [];
    const r = await runCheck(USDC_TSLAX, {
      policy: parsePolicy(w.policy),
      quotes: s.quotes,
      coingecko: s.coingecko,
      pyth: pythSource({ key: undefined, fetchFn: worldFetch(w, calls), now: () => Date.parse(w.now) }),
      journal: s.journal,
      now: () => new Date(w.now),
    });
    expect(r.codes).toEqual(['STOCK_REFERENCE_UNAVAILABLE']);
    expect(r.findings[0]?.reason).toMatch(/need an API key: set PYTH_API_KEY/);
    expect(calls).toEqual([`pyth GET ${pythFeedsPath('TSLA')}`]);
  });

  it('a closed market keeps the last close for its own limit; hours not given count as open', async () => {
    const old = await check(world((w) => (pyth(w, 'TSLA').publishedAt = '2026-12-02T13:39:59Z')));
    expect(old.findings[0]?.reason).toMatch(
      /, 96 h before the check; your limit is 96 h with the market closed/,
    );
    const unsaid = await check(world((w) => (pyth(w, 'TSLA').open = null)));
    expect(unsaid.codes).toEqual(['STOCK_REFERENCE_UNAVAILABLE']);
    expect(unsaid.findings[0]?.reason).toMatch(/your limit is 300 s with the market open/);
    expect(unsaid.figures.find((f) => f.name === 'stock price feed')?.value).toBe(
      'Equity.US.TSLA/USD, market hours not given',
    );
  });

  it('a Coingecko price below Pyth by more than the limit disagrees too', async () => {
    const r = await check(world((w) => (pyth(w, 'TSLA').price = '420.5')));
    expect(r.codes).toContain('STOCK_REFERENCE_DISAGREES');
    expect(r.findings.find((f) => f.code === 'STOCK_REFERENCE_DISAGREES')?.reason).toMatch(/-2\.0214 % off/);
  });
});
