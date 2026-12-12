// Turns Coingecko answers into plain data. Strict about the shape it relies on (a missing data array is an
// error, not an empty answer) and lenient about fields it only passes on (missing ones become undefined).
import { isKey } from '../chain/solana/base58.js';
import { record, text } from '../http.js';
import { ASSET_ID, MAX_ASSET_ID } from './requests.js';
import {
  CoingeckoError,
  type CoinEntry,
  type Flag,
  type Network,
  type RwaAsset,
  type RwaListItem,
  type RwaToken,
  type TokenInfo,
  type TokenMarket,
  type TopPool,
  type TradeCount,
} from './types.js';

/** A non-negative decimal written out in full: no sign, no exponent. */
const DECIMAL = /^\d+(\.\d+)?$/;
/** The last second a Date can hold. */
const MAX_UNIX_SECONDS = 8_640_000_000_000;

/** The value at a path of object keys, or undefined where the path ends early. */
function at(v: unknown, ...keys: readonly string[]): unknown {
  return keys.reduce<unknown>((cur, k) => record(cur)?.[k], v);
}

const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? (v as unknown[]) : []);

/**
 * Money as Coingecko sends it: a decimal string, kept as text. A finite non-negative number is accepted when it
 * prints as a plain decimal. Anything else (a sign, an exponent, NaN, a word) is undefined: unread, not zero.
 */
function decimal(v: unknown): string | undefined {
  const t = typeof v === 'number' && Number.isFinite(v) ? String(v) : v;
  return typeof t === 'string' && DECIMAL.test(t) ? t : undefined;
}

/** An ISO time from UNIX seconds, sent as digits or as a whole number. */
function unixSecondsIso(v: unknown): string | undefined {
  const n = typeof v === 'string' && /^\d{1,13}$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_UNIX_SECONDS
    ? new Date(n * 1000).toISOString()
    : undefined;
}

function flag(v: unknown): Flag {
  if (v === 'yes' || v === true) return 'yes';
  if (v === 'no' || v === false) return 'no';
  return 'unknown';
}

/** The address and attributes of a token item, which must be the Solana token its id names. */
function placeToken(
  item: unknown,
  network: Network,
): { address: string; attributes: Record<string, unknown> } {
  const attributes = record(at(item, 'attributes')) ?? {};
  const address = attributes['address'];
  if (!isKey(address)) throw new CoingeckoError('a token in the answer has no Solana address');
  if (at(item, 'id') !== `${network}_${address}`) {
    throw new CoingeckoError(`the token ${address} in the answer is not a ${network} token`);
  }
  return { address, attributes };
}

/** The windows of a pool's `transactions`, by their key, in minutes. */
const WINDOWS: readonly (readonly [string, number])[] = [
  ['m5', 5],
  ['m15', 15],
  ['m30', 30],
  ['h1', 60],
  ['h6', 360],
  ['h24', 1440],
];

/** Far more trades than any pool makes in a day, and well inside exact integer range. */
const MAX_COUNT = 1_000_000_000_000;

/** A whole count of zero or more, or undefined. */
function count(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_COUNT ? v : undefined;
}

/** Buys and sells per window; a window missing either, or with an odd count, is left out. */
function tradeCounts(transactions: unknown): TradeCount[] {
  return WINDOWS.flatMap(([keyName, minutes]) => {
    const w = record(at(transactions, keyName));
    const buys = count(w?.['buys'] ?? 0);
    const sells = count(w?.['sells'] ?? 0);
    return w === undefined || buys === undefined || sells === undefined
      ? []
      : [{ minutes, count: buys + sells }];
  });
}

/** A pool item, or undefined when it is not a pool with a Solana address. */
function poolItem(p: unknown): { id: string; pool: TopPool } | undefined {
  const a = record(at(p, 'attributes')) ?? {};
  const id = at(p, 'id');
  const address = a['address'];
  if (at(p, 'type') !== 'pool' || typeof id !== 'string' || !isKey(address)) return undefined;
  return {
    id,
    pool: {
      address,
      name: text(a['name']) ?? '',
      dex: text(at(p, 'relationships', 'dex', 'data', 'id')),
      reserveUsd: decimal(a['reserve_in_usd']),
      createdAt: text(a['pool_created_at']),
      trades: tradeCounts(a['transactions']),
    },
  };
}

/** The pools of an `included` list, by their id. */
function poolsById(included: unknown): ReadonlyMap<string, TopPool> {
  const pools = new Map<string, TopPool>();
  for (const p of list(included)) {
    const item = poolItem(p);
    if (item !== undefined) pools.set(item.id, item.pool);
  }
  return pools;
}

/** A token's pools list. Items that are not pools are skipped. Throws CoingeckoError without a data list. */
export function parsePools(body: unknown): TopPool[] {
  const data = at(body, 'data');
  if (!Array.isArray(data)) throw new CoingeckoError('the pools answer has no data list');
  return (data as unknown[]).flatMap((p) => {
    const item = poolItem(p);
    return item === undefined ? [] : [item.pool];
  });
}

/** Throws CoingeckoError when the answer is not a tokens/multi answer. */
export function parseTokensMulti(body: unknown, network: Network): TokenMarket[] {
  const data = at(body, 'data');
  if (!Array.isArray(data)) throw new CoingeckoError('the tokens answer has no data list');
  const pools = poolsById(at(body, 'included'));
  return (data as unknown[]).map((item): TokenMarket => {
    const { address, attributes: a } = placeToken(item, network);
    const decimals = a['decimals'];
    if (typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
      throw new CoingeckoError(`the token ${address} has no decimals from 0 to 255`);
    }
    const topPools = list(at(item, 'relationships', 'top_pools', 'data')).flatMap((ref) => {
      const pool = pools.get(String(at(ref, 'id')));
      return pool === undefined ? [] : [pool];
    });
    return {
      network,
      address,
      symbol: text(a['symbol']) ?? '',
      name: text(a['name']) ?? '',
      decimals,
      priceUsd: decimal(a['price_usd']),
      reserveUsd: decimal(a['total_reserve_in_usd']),
      volume24hUsd: decimal(at(a, 'volume_usd', 'h24')),
      marketCapUsd: decimal(a['market_cap_usd']),
      lastTradeAt: unixSecondsIso(a['last_trade_timestamp']),
      coingeckoCoinId: text(a['coingecko_coin_id']),
      topPools,
    };
  });
}

/** parseTokensMulti, refusing an answer that holds a token the request did not ask about. */
export function parseTokensAnswer(body: unknown, network: Network, asked: readonly string[]): TokenMarket[] {
  const tokens = parseTokensMulti(body, network);
  const stray = tokens.find((t) => !asked.includes(t.address));
  if (stray !== undefined)
    throw new CoingeckoError(`the answer holds a token that was not asked for: ${stray.address}`);
  return tokens;
}

/** Throws CoingeckoError when the answer is not a token info answer. */
export function parseTokenInfo(body: unknown, network: Network): TokenInfo {
  const data = at(body, 'data');
  if (record(data) === undefined) throw new CoingeckoError('the token info answer has no data object');
  const { address, attributes: a } = placeToken(data, network);
  const count = at(a, 'holders', 'count');
  const gtScore = a['gt_score'];
  return {
    network,
    address,
    symbol: text(a['symbol']) ?? '',
    name: text(a['name']) ?? '',
    holders: {
      count: typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : undefined,
      top10Pct: decimal(at(a, 'holders', 'distribution_percentage', 'top_10')),
      updatedAt: text(at(a, 'holders', 'last_updated')),
    },
    mintAuthority: flag(a['mint_authority']),
    freezeAuthority: flag(a['freeze_authority']),
    honeypot: flag(a['is_honeypot']),
    gtScore: typeof gtScore === 'number' && Number.isFinite(gtScore) ? gtScore : undefined,
  };
}

/** A token of an asset; undefined when it has no id. */
function rwaToken(t: unknown): RwaToken | undefined {
  const id = text(at(t, 'id'));
  if (id === undefined || id === '') return undefined;
  const platforms = Object.entries(record(at(t, 'platforms')) ?? {}).filter(
    (e): e is [string, string] => typeof e[1] === 'string',
  );
  return {
    id,
    symbol: text(at(t, 'symbol')) ?? '',
    name: text(at(t, 'name')) ?? '',
    platforms: Object.fromEntries(platforms),
    issuer: text(at(t, 'issuer_details', 'name')),
  };
}

/** Throws CoingeckoError when the answer is not an RWA answer. */
export function parseRwa(body: unknown): RwaAsset {
  const id = text(at(body, 'id'));
  if (id === undefined || id === '') throw new CoingeckoError('the asset answer has no asset id');
  const tokens = at(body, 'tokens');
  if (tokens !== undefined && !Array.isArray(tokens)) {
    throw new CoingeckoError(`the asset answer for ${id} has a token list that is not a list`);
  }
  return {
    id,
    symbol: text(at(body, 'symbol')) ?? '',
    name: text(at(body, 'name')) ?? '',
    assetType: text(at(body, 'asset_type')) ?? '',
    tokens: list(tokens).flatMap((t) => rwaToken(t) ?? []),
    marketPriceUsd: decimal(at(body, 'tokenized_market_data', 'current_price')),
    updatedAt: text(at(body, 'tokenized_market_data', 'last_updated')) ?? text(at(body, 'last_updated')),
  };
}

/**
 * The stocks of a /rwas/list answer. Items of another asset type, and items without a usable id or symbol, are
 * left out; an answer that is not a list is refused.
 */
export function parseStockList(body: unknown): RwaListItem[] {
  if (!Array.isArray(body)) throw new CoingeckoError('the asset list answer is not a list');
  return (body as unknown[]).flatMap((item): RwaListItem[] => {
    const id = text(at(item, 'id'));
    const symbol = text(at(item, 'symbol'));
    if (at(item, 'asset_type') !== 'stock' || id === undefined || symbol === undefined || symbol === '')
      return [];
    if (id.length > MAX_ASSET_ID || !ASSET_ID.test(id)) return [];
    return [{ id, symbol, name: text(at(item, 'name')) ?? '' }];
  });
}

/** Throws CoingeckoError when the answer is not a coin entry. */
export function parseCoin(body: unknown): CoinEntry {
  const id = text(at(body, 'id'));
  if (id === undefined || id === '') throw new CoingeckoError('the coin answer has no coin id');
  const mint = at(body, 'platforms', 'solana');
  const detail = record(at(body, 'detail_platforms', 'solana'));
  const places = detail?.['decimal_place'];
  const decimals =
    detail?.['contract_address'] === mint &&
    typeof places === 'number' &&
    Number.isInteger(places) &&
    places >= 0 &&
    places <= 255
      ? places
      : undefined;
  return {
    id,
    symbol: text(at(body, 'symbol')) ?? '',
    name: text(at(body, 'name')) ?? '',
    solana: isKey(mint) ? { mint, decimals } : undefined,
  };
}
