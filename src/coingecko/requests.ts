// The request lines the client sends. Fixtures are matched on exactly these lines. Every part of a line is
// checked before it is built, so nothing from outside can add a path segment or a query parameter.
import { isKey } from '../chain/solana/base58.js';
import { brief } from '../http.js';
import { CoingeckoError, type Network } from './types.js';

/** At most this many addresses in one tokens/multi call (the API's limit). */
export const MAX_TOKENS_PER_CALL = 30;

const NETWORKS: readonly string[] = ['solana'];
/** A Coingecko asset id: lowercase words joined by single hyphens. */
export const ASSET_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_ASSET_ID = 100;

function checkNetwork(network: Network): void {
  if (!NETWORKS.includes(network))
    throw new CoingeckoError(`not a network this client asks about: ${brief(network)}`);
}

function checkAddress(address: string): void {
  if (!isKey(address)) throw new CoingeckoError(`not a Solana address: ${brief(address)}`);
}

/** Path and query for token market data. Throws CoingeckoError on a malformed address or count. */
export function tokensPath(network: Network, addresses: readonly string[]): string {
  checkNetwork(network);
  if (addresses.length === 0) throw new CoingeckoError('no token address to ask about');
  if (addresses.length > MAX_TOKENS_PER_CALL) {
    throw new CoingeckoError(`at most ${MAX_TOKENS_PER_CALL} addresses in one call, not ${addresses.length}`);
  }
  addresses.forEach(checkAddress);
  if (new Set(addresses).size !== addresses.length) throw new CoingeckoError('an address is listed twice');
  return `/onchain/networks/${network}/tokens/multi/${addresses.join(',')}?include=top_pools`;
}

/** Path for holder and security data of one token. Throws CoingeckoError on a malformed address. */
export function tokenInfoPath(network: Network, address: string): string {
  checkNetwork(network);
  checkAddress(address);
  return `/onchain/networks/${network}/tokens/${address}/info`;
}

/** Path for the pools that trade a token, most active first. Throws CoingeckoError on a malformed address. */
export function poolsPath(network: Network, address: string): string {
  checkNetwork(network);
  checkAddress(address);
  return `/onchain/networks/${network}/tokens/${address}/pools`;
}

/** Path and query for the list of stocks among the real-world assets. */
export const STOCKS_PATH = '/rwas/list?asset_type=stock';

/** Path and query for one real-world asset with its tokens and market data. Throws on a malformed id. */
export function rwaPath(id: string): string {
  if (id.length > MAX_ASSET_ID || !ASSET_ID.test(id))
    throw new CoingeckoError(`not a Coingecko asset id: ${brief(id)}`);
  return `/rwas/${id}?tokens=true&tokenized_market_data=true`;
}

/** Path and query for a coin's entry with its platforms (contract addresses and decimals) and nothing else. */
export function coinPath(id: string): string {
  if (id.length > MAX_ASSET_ID || !ASSET_ID.test(id))
    throw new CoingeckoError(`not a Coingecko id: ${brief(id)}`);
  return `/coins/${id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`;
}

/**
 * GeckoTerminal's public API: Coingecko's onchain data without a key. Keyless live mode sends the onchain
 * requests there, because Coingecko's keyless root refuses its /onchain endpoints (HTTP 401).
 */
export const GECKOTERMINAL_ROOT = 'https://api.geckoterminal.com/api/v2';
const ONCHAIN = '/onchain/';

/** The same onchain request on GeckoTerminal's public API: the path without its /onchain prefix. */
export function geckoterminalPath(path: string): string {
  if (!path.startsWith(ONCHAIN)) throw new CoingeckoError(`not an onchain request: ${brief(path)}`);
  return path.slice(ONCHAIN.length - 1);
}
