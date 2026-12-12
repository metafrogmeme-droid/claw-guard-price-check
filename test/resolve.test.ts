// From what a person types (a mint, a symbol of a known token, or a Coingecko id) and a size in whole units
// to the swap a check runs on: mints, a raw amount, and the slippage.
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildRequest, resolveToken, ResolveError } from '../src/check/resolve.js';
import { fixtureCoingeckoSource } from '../src/coingecko/fixture-source.js';
import type { CoingeckoSource } from '../src/coingecko/types.js';
import { loadFixtures } from '../src/fixtures/envelope.js';
import { DEMO_SLIPPAGE_BPS } from '../src/fixtures/scenarios.js';
import { WSOL_MINT } from '../src/tokens.js';

const DEMO = join(import.meta.dirname, '..', 'fixtures', 'demo');
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';
const NFLX = 'NFLX7qV57zuVxCoHy3s1jiGZyALraLNwttbxdvmYJLJ';

async function demoSource(): Promise<CoingeckoSource> {
  return fixtureCoingeckoSource([
    ...(await loadFixtures(DEMO, 'coingecko')),
    ...(await loadFixtures(DEMO, 'geckoterminal')),
  ]);
}

describe('resolving a token', () => {
  it('a known symbol, id or mint needs no call', async () => {
    const none = {} as CoingeckoSource;
    expect(await resolveToken('usdc', none)).toEqual({
      mint: USDC,
      symbol: 'USDC',
      decimals: 6,
      via: 'known token',
    });
    expect(await resolveToken('solana', none)).toMatchObject({ mint: WSOL_MINT, decimals: 9 });
    expect(await resolveToken(USDC, none)).toMatchObject({ symbol: 'USDC', decimals: 6 });
  });

  it('a Coingecko id: its Solana mint and decimals from its coin entry', async () => {
    expect(await resolveToken('tesla-xstock', await demoSource())).toEqual({
      mint: TSLAX,
      symbol: 'TSLAX',
      decimals: 8,
      via: 'Coingecko coin tesla-xstock',
    });
  });

  it('any other mint: as typed, decimals read from the market data when needed', async () => {
    expect(await resolveToken(NFLX, await demoSource())).toEqual({
      mint: NFLX,
      symbol: undefined,
      decimals: undefined,
      via: 'mint',
    });
  });

  it('refuses what it cannot place, saying why', async () => {
    const source = await demoSource();
    await expect(resolveToken('not a token!', source)).rejects.toThrow(ResolveError);
    await expect(resolveToken('nope-no-such-coin', source)).rejects.toThrow(
      /Coingecko id .*nope-no-such-coin/,
    );
    const noSolana = {
      coin: () =>
        Promise.resolve({
          value: { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', solana: undefined },
          provenance: { provider: 'coingecko', endpoint: '/coins/bitcoin', fetchedAt: '', mode: 'live' },
        }),
    } as unknown as CoingeckoSource;
    await expect(resolveToken('bitcoin', noSolana)).rejects.toThrow(/lists no Solana mint for bitcoin/);
    // a failed lookup says so, apart from input that cannot be read
    const lookupOf = (p: Promise<unknown>): Promise<unknown> =>
      p.then(
        () => 'resolved',
        (e: unknown) => (e instanceof ResolveError ? e.lookup : 'not a ResolveError'),
      );
    expect(await lookupOf(resolveToken('nope-no-such-coin', source))).toBe(true);
    expect(await lookupOf(resolveToken('not a token!', source))).toBe(false);
    expect(await lookupOf(resolveToken('bitcoin', noSolana))).toBe(false);
  });
});

describe('building the swap', () => {
  it('buys the token with USDC by default: the size is in USDC, at the demo slippage', async () => {
    const built = await buildRequest({ token: 'tesla-xstock', size: '50' }, await demoSource());
    expect(built.request).toEqual({
      inputMint: USDC,
      outputMint: TSLAX,
      amount: 50_000_000n,
      slippageBps: DEMO_SLIPPAGE_BPS,
    });
    expect(built.summary).toBe('buy TSLAX (XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB) with 50 USDC');
  });

  it('sells: the size is in the token, its decimals read from the market data when the entry has none', async () => {
    const sold = await buildRequest(
      { token: NFLX, size: '1.5', side: 'sell', slippageBps: 30 },
      await demoSource(),
    );
    expect(sold.request).toEqual({ inputMint: NFLX, outputMint: USDC, amount: 1_500_000n, slippageBps: 30 });
    expect(sold.summary).toBe(`sell 1.5 NFLX (${NFLX}) for USDC`);
  });

  it('refuses a size that does not fit the token, the same token on both sides, and an unknown size of decimals', async () => {
    const source = await demoSource();
    await expect(buildRequest({ token: 'solana', size: '0.0000001' }, source)).rejects.toThrow(
      /more decimal places than USDC has/,
    );
    await expect(buildRequest({ token: 'usdc', size: '1' }, source)).rejects.toThrow(
      /the same token on both sides/,
    );
    await expect(buildRequest({ token: 'solana', size: 'ten' }, source)).rejects.toThrow(/size/);
    const unknownMint = 'So11111111111111111111111111111111111111113';
    await expect(buildRequest({ token: unknownMint, size: '1', side: 'sell' }, source)).rejects.toThrow(
      /decimals of .* are not known/,
    );
    await expect(buildRequest({ token: unknownMint, size: '1', side: 'sell' }, source)).rejects.toMatchObject(
      {
        lookup: true,
      },
    );
  });
});
