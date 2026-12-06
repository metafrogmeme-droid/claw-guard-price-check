// The live Coingecko client: read-only GET requests, the key in a header only, a short in-memory cache, a
// sliding one-minute window kept under the plan's limit, and no retry loop on a 429. Every answer carries its
// endpoint, fetch time, mode and the Coingecko credit.
import type { FetchLike } from '../http.js';
import type { CoingeckoSource } from './types.js';

export type CoingeckoPlan = 'demo' | 'pro';

export interface CoingeckoConfig {
  readonly plan: CoingeckoPlan;
  /** The API key, or undefined when none is set. Never logged, never put in a URL. */
  readonly key: string | undefined;
  /** https://api.coingecko.com/api/v3 (demo) or https://pro-api.coingecko.com/api/v3 (pro). */
  readonly root: string;
  /** x-cg-demo-api-key or x-cg-pro-api-key. */
  readonly keyHeader: string;
  /** Calls this client allows itself in any 60 seconds: 90 on demo, 450 on pro (the plans allow 100 and 500). */
  readonly callsPerMinute: number;
}

/** The config from COINGECKO_API_PLAN and COINGECKO_API_KEY. Throws on a plan other than demo, pro or empty. */
export function coingeckoConfig(_env: Readonly<Record<string, string | undefined>>): CoingeckoConfig {
  throw new Error('not implemented');
}

/** Cache lifetimes, ms. */
export const DEFAULT_TTL_MS = { tokens: 30_000, tokenInfo: 600_000, rwa: 60_000 } as const;

export interface CoingeckoClientOptions {
  readonly config: CoingeckoConfig;
  /** Defaults to the global fetch (which tests replace with one that always rejects). */
  readonly fetchFn?: FetchLike;
  /** Clock, ms since the epoch. */
  readonly now?: () => number;
  readonly ttlMs?: Partial<Record<keyof typeof DEFAULT_TTL_MS, number>>;
  readonly timeoutMs?: number;
}

export function coingeckoClient(_o: CoingeckoClientOptions): CoingeckoSource {
  throw new Error('not implemented');
}
