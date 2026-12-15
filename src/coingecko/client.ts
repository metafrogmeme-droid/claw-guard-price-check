// The live Coingecko client: read-only GET requests, the key in a header only, a short in-memory cache, and a
// sliding one-minute window per service kept under its limit. Every answer carries its endpoint, fetch time,
// mode and credit.
//
// The free Demo API is the default: a Demo key (COINGECKO_DEMO_API_KEY) goes to api.coingecko.com in the
// x-cg-demo-api-key header. The Pro API is used only when COINGECKO_API_PLAN is pro, with the key of
// COINGECKO_PRO_API_KEY, on pro-api.coingecko.com in the x-cg-pro-api-key header. A key of one plan is never
// sent to the root of the other. COINGECKO_API_KEY, the one name of earlier versions, still works for either.
//
// With a key (demo or pro plan), every request goes to that plan's root, and a 429 or a full window fails at
// once (no retry loop). Without a key (the public plan), Coingecko's keyless root answers the stock list, the
// stocks and the coin entries, but refuses its /onchain endpoints (HTTP 401, checked 12 Dec 2026), so the
// onchain requests go to GeckoTerminal's public API, Coingecko's onchain data without a key, credited to
// GeckoTerminal. Both keyless services limit per shared IP, so the public plan backs off: on a 429 or a full
// window it waits (Retry-After, else 2, 4 and 8 s) and tries again, never waiting longer than
// MAX_BACKOFF_WAIT_MS at a time.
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
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT, type Credit, type Sourced } from '../sourced.js';
import {
  parseCoin,
  parsePools,
  parseRwa,
  parseStockList,
  parseTokenInfo,
  parseTokensAnswer,
} from './parse.js';
import {
  coinPath,
  GECKOTERMINAL_ROOT,
  geckoterminalPath,
  poolsPath,
  rwaPath,
  STOCKS_PATH,
  tokenInfoPath,
  tokensPath,
} from './requests.js';
import { CoingeckoError, type CoingeckoSource } from './types.js';

export type CoingeckoPlan = 'demo' | 'pro' | 'public';

export interface OnchainService {
  readonly provider: 'coingecko' | 'geckoterminal';
  readonly root: string;
  /** Calls this client allows itself in any 60 seconds on this service. */
  readonly callsPerMinute: number;
}

export interface CoingeckoConfig {
  /** demo or pro with a key; public without one. */
  readonly plan: CoingeckoPlan;
  /** The API key, or undefined when none is set. Never logged, never put in a URL. */
  readonly key: string | undefined;
  /** The name of the variable the key was read from, for notes and error text; undefined without a key. */
  readonly keyEnv: string | undefined;
  /** https://api.coingecko.com/api/v3 (demo, public) or https://pro-api.coingecko.com/api/v3 (pro). */
  readonly root: string;
  /** x-cg-demo-api-key or x-cg-pro-api-key; undefined without a key. */
  readonly keyHeader: string | undefined;
  /** Calls this client allows itself in any 60 seconds on the root: 90 demo, 450 pro (of 100 and 500), 5 keyless. */
  readonly callsPerMinute: number;
  /** Where onchain requests go: the same root with a key, GeckoTerminal's public API without one. */
  readonly onchain: OnchainService;
  /** Keyless: wait and try again on a 429 or a full window, within a bounded wait. */
  readonly backoff: boolean;
}

const PLANS = {
  demo: { root: 'https://api.coingecko.com/api/v3', keyHeader: 'x-cg-demo-api-key', callsPerMinute: 90 },
  pro: { root: 'https://pro-api.coingecko.com/api/v3', keyHeader: 'x-cg-pro-api-key', callsPerMinute: 450 },
} as const;

/** Keyless limits are per shared IP and not published as a number: kept low, with backoff. */
const PUBLIC_CALLS_PER_MINUTE = 5;
const GECKOTERMINAL_CALLS_PER_MINUTE = 10;

/** The plan a run uses: demo (the default) or pro. */
export const PLAN_ENV = 'COINGECKO_API_PLAN';
/** A free Demo API key: the default plan. */
export const DEMO_KEY_ENV = 'COINGECKO_DEMO_API_KEY';
/** A paid plan's key: read only when COINGECKO_API_PLAN is pro. */
export const PRO_KEY_ENV = 'COINGECKO_PRO_API_KEY';
/** The one name of earlier versions: a key for the plan COINGECKO_API_PLAN names, when that plan's own is empty. */
export const SHARED_KEY_ENV = 'COINGECKO_API_KEY';

/** The first of the named variables that holds a key, with its name. */
function keyFrom(
  env: Readonly<Record<string, string | undefined>>,
  names: readonly string[],
): { readonly key: string; readonly keyEnv: string } | undefined {
  for (const keyEnv of names) {
    const key = env[keyEnv]?.trim();
    if (key !== undefined && key !== '') return { key, keyEnv };
  }
  return undefined;
}

/**
 * The config from the environment. COINGECKO_API_PLAN names the plan: demo, pro or empty (empty means demo).
 * Demo: the key of COINGECKO_DEMO_API_KEY, else of COINGECKO_API_KEY; with neither, the keyless public plan.
 * Pro: the key of COINGECKO_PRO_API_KEY, else of COINGECKO_API_KEY; with neither, an error. A Demo key is
 * never read for the pro plan and a pro key never for the demo plan, so neither reaches the other's root.
 * Throws on a plan other than demo, pro or empty. No error text holds a value.
 */
export function coingeckoConfig(env: Readonly<Record<string, string | undefined>>): CoingeckoConfig {
  const named = (env[PLAN_ENV] ?? '').trim().toLowerCase();
  // the value is not quoted: a key pasted into the wrong variable must not end up in a log
  if (named !== '' && named !== 'demo' && named !== 'pro') {
    throw new Error(`${PLAN_ENV} must be demo, pro or empty (empty means demo).`);
  }
  const name = named === 'pro' ? 'pro' : 'demo';
  const found = keyFrom(env, [name === 'pro' ? PRO_KEY_ENV : DEMO_KEY_ENV, SHARED_KEY_ENV]);
  if (found === undefined) {
    if (name === 'pro') {
      throw new Error(
        `${PLAN_ENV} is pro, but no pro key is set: put the key in ${PRO_KEY_ENV}, or leave ${PLAN_ENV} empty to use the Demo API`,
      );
    }
    return {
      plan: 'public',
      key: undefined,
      keyEnv: undefined,
      root: PLANS.demo.root,
      keyHeader: undefined,
      callsPerMinute: PUBLIC_CALLS_PER_MINUTE,
      onchain: {
        provider: 'geckoterminal',
        root: GECKOTERMINAL_ROOT,
        callsPerMinute: GECKOTERMINAL_CALLS_PER_MINUTE,
      },
      backoff: true,
    };
  }
  const plan = PLANS[name];
  return {
    plan: name,
    ...found,
    ...plan,
    onchain: { provider: 'coingecko', root: plan.root, callsPerMinute: plan.callsPerMinute },
    backoff: false,
  };
}

/** The longest a keyless call waits at a time, for a 429 or a full window, before it gives up. */
export const MAX_BACKOFF_WAIT_MS = 30_000;
/** Waits after a 429 without a usable Retry-After, in turn; then the call gives up. */
const BACKOFF_MS = [2_000, 4_000, 8_000] as const;

/** What the Coingecko error codes mean for the person running the tool. No text here holds a key. */
function keyErrors(config: CoingeckoConfig): ReadonlyMap<unknown, string> {
  return new Map([
    [10002, `the API key is missing or not accepted; check ${config.keyEnv ?? DEMO_KEY_ENV}`],
    [10005, 'this endpoint needs a paid plan'],
    [10010, `the key belongs to a paid plan; put it in ${PRO_KEY_ENV} and set ${PLAN_ENV} to pro`],
    [
      10011,
      `the key is a Demo key; put it in ${DEMO_KEY_ENV} and set ${PLAN_ENV} to demo, or leave it empty`,
    ],
  ]);
}

/** Cache lifetimes, ms. A coin's mint and decimals do not change. */
export const DEFAULT_TTL_MS = {
  tokens: 30_000,
  tokenInfo: 600_000,
  rwa: 60_000,
  coin: 6 * 3_600_000,
  pools: 30_000,
} as const;
/** Cache lifetime of the stock list, ms: the stocks Coingecko tracks change rarely. */
export const STOCKS_TTL_MS = 6 * 60 * 60 * 1000;

type CacheKind = keyof typeof DEFAULT_TTL_MS | 'stocks';

export interface CoingeckoClientOptions {
  readonly config: CoingeckoConfig;
  /** Defaults to the global fetch (which tests replace with one that always rejects). */
  readonly fetchFn?: FetchLike;
  /** Clock, ms since the epoch. */
  readonly now?: () => number;
  /** How a keyless call waits before trying again. Defaults to a timer. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly ttlMs?: Partial<Record<CacheKind, number>>;
  readonly timeoutMs?: number;
}

/** One service the client talks to: where, under which name and credit, and its own window. */
interface Service {
  readonly provider: 'coingecko' | 'geckoterminal';
  readonly root: string;
  readonly credit: Credit;
  readonly limit: number;
  readonly window: SlidingWindow;
  /** The path this service answers for a Coingecko request path. */
  readonly path: (coingeckoPath: string) => string;
}

const timer = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export function coingeckoClient(o: CoingeckoClientOptions): CoingeckoSource {
  const { config } = o;
  const fetchFn: FetchLike = o.fetchFn ?? ((url, init) => fetch(url, init));
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? timer;
  const ttl: Record<CacheKind, number> = { ...DEFAULT_TTL_MS, stocks: STOCKS_TTL_MS, ...o.ttlMs };
  const main: Service = {
    provider: 'coingecko',
    root: config.root,
    credit: COINGECKO_CREDIT,
    limit: config.callsPerMinute,
    window: new SlidingWindow(config.callsPerMinute, 60_000),
    path: (p) => p,
  };
  const onchain: Service =
    config.onchain.provider === 'coingecko'
      ? main
      : {
          provider: 'geckoterminal',
          root: config.onchain.root,
          credit: GECKOTERMINAL_CREDIT,
          limit: config.onchain.callsPerMinute,
          window: new SlidingWindow(config.onchain.callsPerMinute, 60_000),
          path: geckoterminalPath,
        };
  const cache = new Map<
    string,
    { readonly at: number; readonly fetchedAt: string; readonly value: unknown }
  >();

  /** A request that fits the service's window: waits for room when backing off, else fails at once. */
  async function room(service: Service, path: string): Promise<void> {
    let waitMs = service.window.waitMs(now());
    if (waitMs > 0 && config.backoff && waitMs <= MAX_BACKOFF_WAIT_MS) {
      await sleep(waitMs);
      waitMs = service.window.waitMs(now());
    }
    if (waitMs > 0) {
      const waitSec = Math.ceil(waitMs / 1000);
      throw new CoingeckoError(
        `GET ${path} not sent: this client keeps under ${service.limit} calls a minute to ${service.provider}; try again in ${waitSec} s`,
        undefined,
        waitSec,
      );
    }
    service.window.record(now());
  }

  /** One request, with the keyless backoff on a 429. Resolves with the answer and its fetch time. */
  async function send(service: Service, path: string): Promise<{ answer: JsonAnswer; at: number }> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (config.key !== undefined && config.keyHeader !== undefined) headers[config.keyHeader] = config.key;
    for (let attempt = 0; ; attempt++) {
      await room(service, path);
      const at = now();
      let answer: JsonAnswer;
      try {
        answer = await getJson(fetchFn, `${service.root}${path}`, headers, o.timeoutMs ?? 10_000);
      } catch (e) {
        throw new CoingeckoError(`${service.provider} GET ${path}: ${scrub(errorText(e), config.key)}`);
      }
      if (answer.status !== 429) return { answer, at };
      const retryAfterSec = retryAfterSeconds(answer.retryAfter, now());
      const waitMs = retryAfterSec === undefined ? BACKOFF_MS[attempt] : retryAfterSec * 1000;
      if (
        !config.backoff ||
        waitMs === undefined ||
        waitMs > MAX_BACKOFF_WAIT_MS ||
        attempt >= BACKOFF_MS.length
      ) {
        throw new CoingeckoError(
          `${service.provider} answered HTTP 429 (too many requests) for GET ${path}; ${config.backoff ? 'gave up after waiting' : 'not retrying'}`,
          429,
          retryAfterSec,
        );
      }
      await sleep(waitMs);
    }
  }

  async function get<T>(
    kind: CacheKind,
    pathOf: () => string,
    parse: (body: unknown) => T,
    service: Service = main,
  ): Promise<Sourced<T>> {
    const path = service.path(pathOf());
    const hit = cache.get(path);
    if (hit !== undefined && now() - hit.at < ttl[kind]) {
      return {
        value: hit.value as T,
        provenance: { provider: service.provider, endpoint: path, fetchedAt: hit.fetchedAt, mode: 'cache' },
        credit: service.credit,
      };
    }
    const { answer, at } = await send(service, path);
    const { status, body } = answer;
    if (status < 200 || status > 299) {
      const why = keyErrors(config).get(record(record(body)?.['status'])?.['error_code']);
      const hint = why ?? (status === 401 ? (keyErrors(config).get(10002) ?? '') : '');
      throw new CoingeckoError(
        `${service.provider === 'coingecko' ? 'Coingecko' : 'GeckoTerminal'} answered HTTP ${status} for GET ${path}${hint === '' ? '' : `: ${hint}`}`,
        status,
      );
    }
    if (body === undefined)
      throw new CoingeckoError(
        `${service.provider} answered GET ${path} with a body that is not JSON`,
        status,
      );
    const value = parse(body);
    const fetchedAt = new Date(at).toISOString();
    cache.set(path, { at, fetchedAt, value });
    return {
      value,
      provenance: { provider: service.provider, endpoint: path, fetchedAt, mode: 'live' },
      credit: service.credit,
    };
  }

  return {
    tokens: (network, addresses) =>
      get(
        'tokens',
        () => tokensPath(network, addresses),
        (b) => parseTokensAnswer(b, network, addresses),
        onchain,
      ),
    tokenInfo: (network, address) =>
      get(
        'tokenInfo',
        () => tokenInfoPath(network, address),
        (b) => parseTokenInfo(b, network),
        onchain,
      ),
    rwa: (id) => get('rwa', () => rwaPath(id), parseRwa),
    stocks: () => get('stocks', () => STOCKS_PATH, parseStockList),
    coin: (id) => get('coin', () => coinPath(id), parseCoin),
    pools: (network, address) => get('pools', () => poolsPath(network, address), parsePools, onchain),
  };
}
