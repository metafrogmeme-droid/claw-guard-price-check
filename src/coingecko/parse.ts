// Turns Coingecko answers into plain data. Strict about the shape it relies on (a missing data array is an
// error, not an empty answer) and lenient about fields it only passes on (missing ones become undefined).
import type { Network, RwaAsset, TokenInfo, TokenMarket } from './types.js';

/** Throws CoingeckoError when the answer is not a tokens/multi answer. */
export function parseTokensMulti(_body: unknown, _network: Network): TokenMarket[] {
  throw new Error('not implemented');
}

/** Throws CoingeckoError when the answer is not a token info answer. */
export function parseTokenInfo(_body: unknown, _network: Network): TokenInfo {
  throw new Error('not implemented');
}

/** Throws CoingeckoError when the answer is not an RWA answer. */
export function parseRwa(_body: unknown): RwaAsset {
  throw new Error('not implemented');
}
