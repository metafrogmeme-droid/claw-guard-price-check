// The request lines the client sends. Fixtures are matched on exactly these lines.
import type { Network } from './types.js';

/** At most this many addresses in one tokens/multi call (the API's limit). */
export const MAX_TOKENS_PER_CALL = 30;

/** Path and query for token market data. Throws CoingeckoError on a malformed address or count. */
export function tokensPath(_network: Network, _addresses: readonly string[]): string {
  throw new Error('not implemented');
}

/** Path for holder and security data of one token. Throws CoingeckoError on a malformed address. */
export function tokenInfoPath(_network: Network, _address: string): string {
  throw new Error('not implemented');
}

/** Path and query for one real-world asset with its tokens and market data. Throws on a malformed id. */
export function rwaPath(_id: string): string {
  throw new Error('not implemented');
}
