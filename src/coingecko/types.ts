// What the gate reads from the Coingecko API, as plain data. Prices, reserves and volumes stay decimal strings,
// as Coingecko sends them; nothing here turns money into floating point.
import type { Sourced } from '../sourced.js';

/** Solana's network id in the Coingecko onchain API. */
export type Network = 'solana';

export interface TopPool {
  readonly address: string;
  readonly name: string;
  /** The DEX id, for example "pumpswap". */
  readonly dex: string | undefined;
  readonly reserveUsd: string | undefined;
  /** ISO time the pool was created. */
  readonly createdAt: string | undefined;
  /** Trades (buys and sells) in the windows the answer reports, shortest first; empty when it reports none. */
  readonly trades: readonly TradeCount[];
}

/** The trades of a pool in the last `minutes` before the answer was fetched. */
export interface TradeCount {
  readonly minutes: number;
  readonly count: number;
}

/** From /onchain/networks/{network}/tokens/multi/{addresses}?include=top_pools. */
export interface TokenMarket {
  readonly network: Network;
  readonly address: string;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly priceUsd: string | undefined;
  /** total_reserve_in_usd: liquidity across the token's pools. */
  readonly reserveUsd: string | undefined;
  readonly volume24hUsd: string | undefined;
  readonly marketCapUsd: string | undefined;
  /** ISO time of the last trade (from last_trade_timestamp, in UNIX seconds). */
  readonly lastTradeAt: string | undefined;
  readonly coingeckoCoinId: string | undefined;
  readonly topPools: readonly TopPool[];
}

/** yes, no, or unknown when Coingecko has no answer (or one this client does not know). */
export type Flag = 'yes' | 'no' | 'unknown';

/** From /onchain/networks/{network}/tokens/{address}/info. */
export interface TokenInfo {
  readonly network: Network;
  readonly address: string;
  readonly symbol: string;
  readonly name: string;
  readonly holders: {
    readonly count: number | undefined;
    /** Percent of supply held by the top 10 wallets, as a decimal string ("32.9547"). */
    readonly top10Pct: string | undefined;
    /** ISO time Coingecko last updated the holder data. */
    readonly updatedAt: string | undefined;
  };
  readonly mintAuthority: Flag;
  readonly freezeAuthority: Flag;
  readonly honeypot: Flag;
  readonly gtScore: number | undefined;
}

export interface RwaToken {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  /** Platform id to contract address, for example { solana: "<mint>" }. */
  readonly platforms: Readonly<Record<string, string>>;
  readonly issuer: string | undefined;
}

/** From /rwas/{id}?tokens=true&tokenized_market_data=true. */
export interface RwaAsset {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  /** "stock", "commodity", ... */
  readonly assetType: string;
  readonly tokens: readonly RwaToken[];
  /** tokenized_market_data.current_price: the market price of the asset's tokens, in USD. */
  readonly marketPriceUsd: string | undefined;
  readonly updatedAt: string | undefined;
}

/** From /rwas/list?asset_type=stock: a stock Coingecko tracks tokens of. */
export interface RwaListItem {
  readonly id: string;
  /** The stock's own symbol, for example "TSLA". */
  readonly symbol: string;
  readonly name: string;
}

/** From /coins/{id}: what a check needs to ask about a coin by its Coingecko id. */
export interface CoinEntry {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  /** The coin's Solana mint, when Coingecko lists one, with its decimals when the entry gives them. */
  readonly solana: { readonly mint: string; readonly decimals: number | undefined } | undefined;
}

export interface CoingeckoSource {
  /** Market data for up to 30 tokens in one call. Tokens Coingecko does not know are left out. */
  tokens(network: Network, addresses: readonly string[]): Promise<Sourced<readonly TokenMarket[]>>;
  tokenInfo(network: Network, address: string): Promise<Sourced<TokenInfo>>;
  rwa(id: string): Promise<Sourced<RwaAsset>>;
  /** The stocks Coingecko lists as real-world assets. */
  stocks(): Promise<Sourced<readonly RwaListItem[]>>;
  /** A coin's entry, for its Solana mint. */
  coin(id: string): Promise<Sourced<CoinEntry>>;
  /** The pools that trade a token, most active first: for its trade counts when no last trade time is given. */
  pools(network: Network, address: string): Promise<Sourced<readonly TopPool[]>>;
}

export class CoingeckoError extends Error {
  constructor(
    message: string,
    /** The HTTP status, when the API answered. */
    readonly status?: number,
    /** Seconds to wait before the next call, after a 429. */
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'CoingeckoError';
  }
}
