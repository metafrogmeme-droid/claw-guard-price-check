// A Coingecko coin entry, read for one thing: the coin's Solana mint and its decimals, so a check can be asked
// for by Coingecko id ("tesla-xstock") instead of by mint.
import { describe, expect, it } from 'vitest';

import { parseCoin } from '../src/coingecko/parse.js';
import { CoingeckoError } from '../src/coingecko/types.js';

const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';

/** The shape of GET /coins/tesla-xstock?... as Coingecko answered it on 12 Dec 2026, cut to the fields read. */
const entry = (solana: unknown, detail: unknown): unknown => ({
  id: 'tesla-xstock',
  symbol: 'tslax',
  name: 'Tesla xStock',
  asset_platform_id: 'arbitrum-one',
  platforms: { 'arbitrum-one': '0x8ad3c73f833d3f9a523ab01476625f269aeb7cf0', solana },
  detail_platforms: {
    'arbitrum-one': { decimal_place: 18, contract_address: '0x8ad3c73f833d3f9a523ab01476625f269aeb7cf0' },
    solana: detail,
  },
});

describe('Coingecko coin entry parser', () => {
  it('reads the Solana mint and its decimals', () => {
    expect(parseCoin(entry(TSLAX, { decimal_place: 8, contract_address: TSLAX }))).toEqual({
      id: 'tesla-xstock',
      symbol: 'tslax',
      name: 'Tesla xStock',
      solana: { mint: TSLAX, decimals: 8 },
    });
  });

  it('leaves the decimals undefined when the entry does not give them for that mint', () => {
    for (const detail of [
      undefined,
      {},
      { decimal_place: null },
      { decimal_place: 8.5 },
      { decimal_place: 8, contract_address: 'other' },
    ])
      expect(parseCoin(entry(TSLAX, detail)).solana, JSON.stringify(detail)).toEqual({
        mint: TSLAX,
        decimals: undefined,
      });
  });

  it('gives no Solana mint for a coin that is not on Solana, or has no readable address there', () => {
    for (const solana of [undefined, '', 'not-a-mint', 7])
      expect(parseCoin(entry(solana, undefined)).solana).toBeUndefined();
    expect(
      parseCoin({ id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', platforms: { '': '' } }).solana,
    ).toBeUndefined();
  });

  it('refuses an answer that is not a coin entry', () => {
    for (const bad of [null, [], 'x', {}, { id: '' }, { id: 7 }])
      expect(() => parseCoin(bad)).toThrow(CoingeckoError);
  });
});
