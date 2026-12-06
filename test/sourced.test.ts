// Where a value came from, in one line, and the Coingecko credit.
import { describe, expect, it } from 'vitest';

import { COINGECKO_CREDIT, creditLine, sourceLine, type Provenance } from '../src/sourced.js';

describe('credit and source lines', () => {
  it('credit Coingecko with the wording and link of its attribution guide', () => {
    expect(COINGECKO_CREDIT).toEqual({
      text: 'Powered by Coingecko API',
      url: 'https://www.coingecko.com/en/api',
    });
    expect(creditLine(COINGECKO_CREDIT)).toBe('Powered by Coingecko API (https://www.coingecko.com/en/api)');
  });

  it('name the provider, the request, the time and whether the value is live or from the cache', () => {
    const p: Provenance = {
      provider: 'coingecko',
      endpoint: '/onchain/networks/solana/tokens/x/info',
      fetchedAt: '2026-12-06T13:39:06.061Z',
      mode: 'live',
    };
    expect(sourceLine(p)).toBe(
      'coingecko GET /onchain/networks/solana/tokens/x/info at 2026-12-06T13:39:06.061Z (live)',
    );
    expect(sourceLine({ ...p, mode: 'cache' })).toBe(
      'coingecko GET /onchain/networks/solana/tokens/x/info at 2026-12-06T13:39:06.061Z (cache)',
    );
  });

  it('say so when a value comes from a fixture, and how that fixture was made', () => {
    const p: Provenance = {
      provider: 'jupiter',
      endpoint: '/swap/v2/order?amount=1',
      fetchedAt: '2026-12-06T13:39:02.657Z',
      mode: 'fixture',
      fixture: {
        origin: 'live-recording',
        source: 'https://api.jup.ag/swap/v2/order',
        label: 'fixture: live recording from api.jup.ag, 2026-12-06',
      },
    };
    expect(sourceLine(p)).toBe(
      'jupiter GET /swap/v2/order?amount=1 (fixture: live recording from api.jup.ag, 2026-12-06)',
    );
    const { fixture: _unlabelled, ...bare } = p;
    expect(sourceLine(bare)).toBe('jupiter GET /swap/v2/order?amount=1 (fixture)');
  });
});
