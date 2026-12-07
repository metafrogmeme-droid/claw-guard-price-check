// The live Coingecko client: read-only GET requests, the key in a header only, a short in-memory cache, a
// sliding one-minute window kept under the plan's limit, and no retry loop on a 429. Every answer carries its
// endpoint, fetch time, mode and the Coingecko credit.
import {
  errorText,
  getJson,
  record,
  retryAfterSeconds,
  scrub,
  SlidingWindow,
  type FetchLike,
  type JsonAnswer,
} from '../http.js';
import { COINGECKO_CREDIT, type Sourced } from '../sourced.js';
import { parseRwa, parseStockList, parseTokenInfo, parseTokensAnswer } from './parse.js';
import { rwaPath, STOCKS_PATH, tokenInfoPath, tokensPath } from './requests.js';
import { CoingeckoError, type CoingeckoSource } from './types.js';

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

const PLANS = {
  demo: { root: 'https://api.coingecko.com/api/v3', keyHeader: 'x-cg-demo-api-key', callsPerMinute: 90 },
  pro: { root: 'https://pro-api.coingecko.com/api/v3', keyHeader: 'x-cg-pro-api-key', callsPerMinute: 450 },
} as const;

/** The config from COINGECKO_API_PLAN and COINGECKO_API_KEY. Throws on a plan other than demo, pro or empty. */
export function coingeckoConfig(env: Readonly<Record<string, string | undefined>>): CoingeckoConfig {
  const named = (env['COINGECKO_API_PLAN'] ?? '').trim().toLowerCase();
  // the value is not quoted: a key pasted into the wrong variable must not end up in a log
  if (named !== '' && named !== 'demo' && named !== 'pro') {
    throw new Error('COINGECKO_API_PLAN must be demo, pro or empty (empty means demo).');
  }
  const plan: CoingeckoPlan = named === 'pro' ? 'pro' : 'demo';
  const key = env['COINGECKO_API_KEY']?.trim();
  return { plan, key: key === '' ? undefined : key, ...PLANS[plan] };
}

/** What the Coingecko error codes mean for the person running the tool. */
const KEY_ERRORS: ReadonlyMap<unknown, string> = new Map([
  [10002, 'the API key is missing or not accepted; check COINGECKO_API_KEY'],
  [10005, 'this endpoint needs a paid plan'],
  [10010, 'the key belongs to a paid plan; set COINGECKO_API_PLAN to pro'],
  [10011, 'the key is a Demo key; set COINGECKO_API_PLAN to demo'],
]);

/** Cache lifetimes, ms. */
export const DEFAULT_TTL_MS = { tokens: 30_000, tokenInfo: 600_000, rwa: 60_000 } as const;
/** Cache lifetime of the stock list, ms: the stocks Coingecko tracks change rarely. */
export const STOCKS_TTL_MS = 6 * 60 * 60 * 1000;

type CacheKind = keyof typeof DEFAULT_TTL_MS | 'stocks';

export interface CoingeckoClientOptions {
  readonly config: CoingeckoConfig;
  /** Defaults to the global fetch (which tests replace with one that always rejects). */
  readonly fetchFn?: FetchLike;
  /** Clock, ms since the epoch. */
  readonly now?: () => number;
  readonly ttlMs?: Partial<Record<CacheKind, number>>;
  readonly timeoutMs?: number;
}

export function coingeckoClient(o: CoingeckoClientOptions): CoingeckoSource {
  const { config } = o;
  const fetchFn: FetchLike = o.fetchFn ?? ((url, init) => fetch(url, init));
  const now = o.now ?? Date.now;
  const ttl: Record<CacheKind, number> = { ...DEFAULT_TTL_MS, stocks: STOCKS_TTL_MS, ...o.ttlMs };
  const window = new SlidingWindow(config.callsPerMinute, 60_000);
  const cache = new Map<
    string,
    { readonly at: number; readonly fetchedAt: string; readonly value: unknown }
  >();

  async function get<T>(
    kind: CacheKind,
    pathOf: () => string,
    parse: (body: unknown) => T,
  ): Promise<Sourced<T>> {
    const path = pathOf();
    const t = now();
    const hit = cache.get(path);
    if (hit !== undefined && t - hit.at < ttl[kind]) {
      return {
        value: hit.value as T,
        provenance: { provider: 'coingecko', endpoint: path, fetchedAt: hit.fetchedAt, mode: 'cache' },
        credit: COINGECKO_CREDIT,
      };
    }
    const waitSec = Math.ceil(window.waitMs(t) / 1000);
    if (waitSec > 0) {
      throw new CoingeckoError(
        `GET ${path} not sent: this client keeps under ${config.callsPerMinute} Coingecko calls a minute; try again in ${waitSec} s`,
        undefined,
        waitSec,
      );
    }
    window.record(t);
    const headers: Record<string, string> = { accept: 'application/json' };
    if (config.key !== undefined) headers[config.keyHeader] = config.key;
    let answer: JsonAnswer;
    try {
      answer = await getJson(fetchFn, `${config.root}${path}`, headers, o.timeoutMs ?? 10_000);
    } catch (e) {
      throw new CoingeckoError(`Coingecko GET ${path}: ${scrub(errorText(e), config.key)}`);
    }
    const { status, body } = answer;
    if (status === 429) {
      throw new CoingeckoError(
        `Coingecko answered HTTP 429 (too many requests) for GET ${path}; not retrying`,
        429,
        retryAfterSeconds(answer.retryAfter, now()),
      );
    }
    if (status < 200 || status > 299) {
      const why = KEY_ERRORS.get(record(record(body)?.['status'])?.['error_code']);
      const hint =
        why ?? (status === 401 ? 'the API key is missing or not accepted; check COINGECKO_API_KEY' : '');
      throw new CoingeckoError(
        `Coingecko answered HTTP ${status} for GET ${path}${hint === '' ? '' : `: ${hint}`}`,
        status,
      );
    }
    if (body === undefined)
      throw new CoingeckoError(`Coingecko answered GET ${path} with a body that is not JSON`, status);
    const value = parse(body);
    const fetchedAt = new Date(t).toISOString();
    cache.set(path, { at: t, fetchedAt, value });
    return {
      value,
      provenance: { provider: 'coingecko', endpoint: path, fetchedAt, mode: 'live' },
      credit: COINGECKO_CREDIT,
    };
  }

  return {
    tokens: (network, addresses) =>
      get(
        'tokens',
        () => tokensPath(network, addresses),
        (b) => parseTokensAnswer(b, network, addresses),
      ),
    tokenInfo: (network, address) =>
      get(
        'tokenInfo',
        () => tokenInfoPath(network, address),
        (b) => parseTokenInfo(b, network),
      ),
    rwa: (id) => get('rwa', () => rwaPath(id), parseRwa),
    stocks: () => get('stocks', () => STOCKS_PATH, parseStockList),
  };
}
