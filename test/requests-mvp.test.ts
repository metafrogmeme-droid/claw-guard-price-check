// The request lines the MVP adds: Coingecko's coin entry (to turn a Coingecko id into a Solana mint), the same
// onchain requests on GeckoTerminal's public API (keyless live mode), and Pyth Hermes's equity feeds and latest
// prices (the stock reference). Every part of a line is checked before it is built.
import { describe, expect, it } from 'vitest';

import {
  coinPath,
  GECKOTERMINAL_ROOT,
  geckoterminalPath,
  tokenInfoPath,
  tokensPath,
} from '../src/coingecko/requests.js';
import { CoingeckoError } from '../src/coingecko/types.js';
import { HERMES_ROOT, pythFeedsPath, pythLatestPath, PythError } from '../src/reference/requests.js';

const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const FEED = '16dad506d7db8da01c87581c87ca897a012a153557d4d578c3b9c9e1bc0632f1';

describe('Coingecko coin entry', () => {
  it('asks for the platforms of one coin and leaves out everything else', () => {
    expect(coinPath('tesla-xstock')).toBe(
      '/coins/tesla-xstock?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false',
    );
  });

  it('refuses an id that is not a Coingecko id', () => {
    for (const bad of ['', 'Tesla', 'tesla/xstock', 'tesla?x=1', '-tesla', 'a'.repeat(101), '../etc'])
      expect(() => coinPath(bad), bad).toThrow(CoingeckoError);
  });
});

describe('GeckoTerminal public API', () => {
  it('serves the onchain requests under its own root, without the /onchain prefix', () => {
    expect(GECKOTERMINAL_ROOT).toBe('https://api.geckoterminal.com/api/v2');
    expect(geckoterminalPath(tokensPath('solana', [TSLAX, USDC]))).toBe(
      `/networks/solana/tokens/multi/${TSLAX},${USDC}?include=top_pools`,
    );
    expect(geckoterminalPath(tokenInfoPath('solana', TSLAX))).toBe(`/networks/solana/tokens/${TSLAX}/info`);
  });

  it('refuses a request that is not an onchain request', () => {
    for (const bad of ['/rwas/list?asset_type=stock', '/onchain', '/onchainx/networks', 'onchain/networks'])
      expect(() => geckoterminalPath(bad), bad).toThrow(CoingeckoError);
  });
});

describe('Pyth Hermes requests', () => {
  it('search the equity feeds of one ticker, and read the latest parsed price of one feed', () => {
    expect(HERMES_ROOT).toBe('https://hermes.pyth.network');
    expect(pythFeedsPath('TSLA')).toBe('/v2/price_feeds?query=TSLA&asset_type=equity');
    expect(pythFeedsPath('tsla')).toBe('/v2/price_feeds?query=TSLA&asset_type=equity');
    expect(pythFeedsPath('BRK.B')).toBe('/v2/price_feeds?query=BRK.B&asset_type=equity');
    expect(pythLatestPath(FEED)).toBe(`/v2/updates/price/latest?ids[]=${FEED}&parsed=true`);
  });

  it('refuse a ticker or a feed id that could change the request', () => {
    for (const bad of ['', 'TSLA&asset_type=crypto', 'TS LA', 'A'.repeat(13), '.', 'TSLA/USD'])
      expect(() => pythFeedsPath(bad), bad).toThrow(PythError);
    for (const bad of [
      '',
      FEED.toUpperCase(),
      `${FEED}0`,
      FEED.slice(1),
      `0x${FEED}`,
      `${FEED.slice(0, 63)}g`,
    ])
      expect(() => pythLatestPath(bad), bad).toThrow(PythError);
  });
});
