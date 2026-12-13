// Price freshness when the onchain answer gives no last trade time (GeckoTerminal, keyless): the trade counts
// of the token's top pools decide it when they show a recent trade; otherwise the check reads the token's pools
// list, and only that list can show the price is stale. Counts that decide nothing are DATA_UNAVAILABLE.
import { describe, expect, it } from 'vitest';

import { poolsPath } from '../src/coingecko/requests.js';
import { address, check, token, TSLAX, USDC, world, type World } from './fixtures/check/world.js';

const POOLS_CALL = `coingecko GET ${poolsPath('solana', TSLAX)}`;

/** TSLAx without a last trade time, its top pools trading as given. */
function noLastTrade(edit: (w: World) => void = () => undefined): World {
  return world((w) => {
    const t = token(w, TSLAX);
    t.lastTradeAt = null;
    edit(w);
  });
}

describe('price freshness from trade counts', () => {
  it('a trade in a top pool within the limit: fresh, shown as a figure, and no pools list is read', async () => {
    const r = await check(
      noLastTrade((w) => {
        for (const p of token(w, TSLAX).pools) p.trades = { m5: 0, m15: 3, h1: 20 };
      }),
    );
    expect(r.codes).toEqual([]);
    expect(r.figures.find((f) => f.name === 'last trade of the token bought')?.value).toBe(
      'at most 15 min before the check (a trade in the 15 min before 2026-12-06T13:40:00.000Z, in 2 pools)',
    );
    expect(r.calls).not.toContain(POOLS_CALL);
  });

  it('no recent trade in the top pools: the pools list decides, and can show a fresh trade', async () => {
    const r = await check(
      noLastTrade((w) => {
        const t = token(w, TSLAX);
        for (const p of t.pools) p.trades = { m5: 0, m15: 0, m30: 0, h1: 0, h6: 4 };
        t.poolList = [{ address: address('a busy TSLAx pool'), createdAt: null, trades: { m5: 2 } }];
      }),
    );
    expect(r.codes).toEqual([]);
    expect(r.calls).toContain(POOLS_CALL);
    expect(r.figures.find((f) => f.name === 'last trade of the token bought')?.source).toBe(
      `coingecko GET ${poolsPath('solana', TSLAX)} at 2026-12-06T13:40:00.000Z (live)`,
    );
  });

  it('no trade in the pools list over the limit: PRICE_STALE, saying how quiet it was', async () => {
    const r = await check(
      noLastTrade((w) => {
        const t = token(w, TSLAX);
        for (const p of t.pools) p.trades = { m5: 0, m15: 0, m30: 0, h1: 0, h6: 4 };
        t.poolList = t.pools;
      }),
    );
    expect(r.line).toBe('Blocked by your rule: PRICE_STALE');
    expect(r.findings).toEqual([
      {
        code: 'PRICE_STALE',
        reason: `Coingecko lists no trade of the token bought (${TSLAX}) in the 60 min before 2026-12-06T13:40:00.000Z in the 2 pools it lists, so its price is at least 60 min old; your limit is 60 min`,
      },
    ]);
  });

  it('the top pools alone never show a price as stale: with the pools list down, DATA_UNAVAILABLE', async () => {
    const r = await check(
      noLastTrade((w) => {
        for (const p of token(w, TSLAX).pools) p.trades = { m5: 0, m15: 0, m30: 0, h1: 0 };
        w.fail[poolsPath('solana', TSLAX)] = { status: 500 };
      }),
    );
    expect(r.codes).toEqual(['DATA_UNAVAILABLE']);
    expect(r.findings[0]?.reason).toMatch(
      new RegExp(
        `^Coingecko gives no last trade time for the token bought \\(${TSLAX}\\), and the trade counts of its top pools show no trade within your limit of 60 min; its pools list could not be read: .*HTTP 500`,
      ),
    );
  });

  it('counts that decide nothing, or none at all: DATA_UNAVAILABLE', async () => {
    const between = await check(
      noLastTrade((w) => {
        w.policy = { priceMaxAgeMinutes: 120 };
        for (const p of token(w, TSLAX).pools) p.trades = { h1: 0, h6: 3 };
      }),
    );
    expect(between.codes).toEqual(['DATA_UNAVAILABLE']);
    expect(between.findings[0]?.reason).toBe(
      `Coingecko gives no last trade time for the token bought (${TSLAX}), and the trade counts of the 2 pools it lists do not tell whether it traded in the last 120 min`,
    );
    const none = await check(noLastTrade());
    expect(none.codes).toEqual(['DATA_UNAVAILABLE']);
  });

  it('the token sold is read the same way', async () => {
    const r = await check(
      world((w) => {
        const t = token(w, USDC);
        t.lastTradeAt = null;
        for (const p of t.pools) p.trades = { m5: 9 };
      }),
    );
    expect(r.codes).toEqual([]);
    expect(r.figures.find((f) => f.name === 'last trade of the token sold')?.value).toMatch(/^at most 5 min/);
  });
});
