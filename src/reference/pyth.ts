// The stock reference: Pyth's US equity price feeds, read from Hermes. The feed list (ids, symbols, market
// hours) is public. The price is not any more: Hermes answers its price endpoints with HTTP 401 without a key
// (seen 12 Dec 2026; Pyth now issues free keys through a Pyth Terminal account), so a price is read only with
// PYTH_API_KEY, sent as a Bearer token, never logged and never put in a URL. Prices stay exact decimal strings.
import { errorText, getJson, record, scrub, type FetchLike } from '../http.js';
import { findFixture, fixtureLabel, type Fixture } from '../fixtures/envelope.js';
import type { Credit, Sourced } from '../sourced.js';
import { HERMES_ROOT, PythError, pythFeedsPath, pythLatestPath } from './requests.js';

/** The credit shown next to a Pyth figure. */
export const PYTH_CREDIT: Credit = {
  text: 'Stock reference price from Pyth Network',
  url: 'https://www.pyth.network',
};

/** The env var that holds the Pyth API key. */
export const PYTH_KEY_ENV = 'PYTH_API_KEY';

export interface PythFeed {
  /** 64 lowercase hex characters. */
  readonly id: string;
  /** For example Equity.US.TSLA/USD. */
  readonly symbol: string;
  /** Whether the regular session is open, as Hermes says; undefined when it does not say. */
  readonly marketOpen: boolean | undefined;
  readonly nextOpen: string | undefined;
  readonly nextClose: string | undefined;
}

export interface PythPrice {
  readonly feedId: string;
  /** The price in USD, exact; undefined when Pyth sends a negative one. */
  readonly priceUsd: string | undefined;
  /** Pyth's confidence interval, in USD. */
  readonly confUsd: string | undefined;
  readonly publishedAt: string;
}

export interface PythSource {
  /** The equity feeds of a ticker. */
  feeds(ticker: string): Promise<Sourced<readonly PythFeed[]>>;
  /** The latest price of a feed. */
  latest(feedId: string): Promise<Sourced<PythPrice>>;
}

const FEED_ID = /^[0-9a-f]{64}$/;
/** The largest UNIX second a Date holds. */
const MAX_UNIX_SECONDS = 8_640_000_000_000;

function unixIso(v: unknown): string | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_UNIX_SECONDS
    ? new Date(v * 1000).toISOString()
    : undefined;
}

/** Hermes's equity feed list. Entries without a hex id or a symbol are skipped. */
export function parseFeeds(body: unknown): PythFeed[] {
  if (!Array.isArray(body)) throw new PythError('the Pyth feed list is not a list');
  return (body as unknown[]).flatMap((item): PythFeed[] => {
    const id = record(item)?.['id'];
    const symbol = record(record(item)?.['attributes'])?.['symbol'];
    if (typeof id !== 'string' || !FEED_ID.test(id) || typeof symbol !== 'string') return [];
    const hours = record(record(item)?.['market_hours']);
    const open = hours?.['is_open'];
    return [
      {
        id,
        symbol,
        marketOpen: typeof open === 'boolean' ? open : undefined,
        nextOpen: unixIso(hours?.['next_open']),
        nextClose: unixIso(hours?.['next_close']),
      },
    ];
  });
}

/** The US feed of a ticker against the dollar (Equity.US.<TICKER>/USD), if the list has it. */
export function usFeed(feeds: readonly PythFeed[], ticker: string): PythFeed | undefined {
  return feeds.find((f) => f.symbol === `Equity.US.${ticker.toUpperCase()}/USD`);
}

/** An integer mantissa times 10^expo, written out exactly; undefined for a negative or unreadable one. */
function scaled(mantissa: unknown, expo: number): string | undefined {
  if (typeof mantissa !== 'string' || !/^\d{1,40}$/.test(mantissa)) return undefined;
  const digits = mantissa.replace(/^0+(?=\d)/, '');
  if (expo >= 0) return digits === '0' ? '0' : digits + '0'.repeat(expo);
  const padded = digits.padStart(-expo + 1, '0');
  const whole = padded.slice(0, expo);
  const frac = padded.slice(expo).replace(/0+$/, '');
  return frac === '' ? whole : `${whole}.${frac}`;
}

/** The price of one feed in a Hermes latest-price answer (parsed=true). */
export function parseLatest(body: unknown, feedId: string): PythPrice {
  const parsed = record(body)?.['parsed'];
  if (!Array.isArray(parsed)) throw new PythError('the Pyth price answer has no parsed list');
  const entry = (parsed as unknown[]).find((p) => record(p)?.['id'] === feedId);
  const price = record(record(entry)?.['price']);
  const expo = price?.['expo'];
  const publishedAt = unixIso(price?.['publish_time']);
  if (price === undefined || publishedAt === undefined) {
    throw new PythError(`the Pyth price answer has no price for feed ${feedId}`);
  }
  if (typeof expo !== 'number' || !Number.isInteger(expo) || expo < -30 || expo > 30) {
    throw new PythError(`the Pyth price of feed ${feedId} has no readable exponent`);
  }
  return {
    feedId,
    priceUsd: scaled(price['price'], expo),
    confUsd: scaled(price['conf'], expo),
    publishedAt,
  };
}

export interface PythSourceOptions {
  /** The Pyth API key, or undefined: the feed list is read either way, the price only with a key. */
  readonly key: string | undefined;
  readonly fetchFn?: FetchLike;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

/** How long the feed list is kept: feed ids and market hours change rarely. */
const FEEDS_TTL_MS = 3_600_000;

export function pythSource(o: PythSourceOptions): PythSource {
  const fetchFn: FetchLike = o.fetchFn ?? ((url, init) => fetch(url, init));
  const now = o.now ?? Date.now;
  const feedCache = new Map<string, { at: number; value: Sourced<readonly PythFeed[]> }>();

  async function get<T>(path: string, keyed: boolean, parse: (b: unknown) => T): Promise<Sourced<T>> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (keyed && o.key !== undefined) headers['authorization'] = `Bearer ${o.key}`;
    const at = now();
    let answer;
    try {
      answer = await getJson(fetchFn, `${HERMES_ROOT}${path}`, headers, o.timeoutMs ?? 10_000);
    } catch (e) {
      throw new PythError(`Pyth GET ${path}: ${scrub(errorText(e), o.key)}`);
    }
    if (answer.status < 200 || answer.status > 299) {
      const hint =
        answer.status === 401 || answer.status === 403 ? `: the key in ${PYTH_KEY_ENV} was not accepted` : '';
      throw new PythError(`Pyth answered HTTP ${answer.status} for GET ${path}${hint}`, answer.status);
    }
    return {
      value: parse(answer.body),
      provenance: { provider: 'pyth', endpoint: path, fetchedAt: new Date(at).toISOString(), mode: 'live' },
      credit: PYTH_CREDIT,
    };
  }

  return {
    feeds: async (ticker) => {
      const path = pythFeedsPath(ticker);
      const hit = feedCache.get(path);
      if (hit !== undefined && now() - hit.at < FEEDS_TTL_MS) return hit.value;
      const value = await get(path, false, parseFeeds);
      feedCache.set(path, { at: now(), value });
      return value;
    },
    latest: (feedId) => {
      const path = pythLatestPath(feedId);
      if (o.key === undefined) {
        return Promise.reject(
          new PythError(
            `Pyth's price endpoints need an API key: set ${PYTH_KEY_ENV} (a free Pyth Terminal key)`,
          ),
        );
      }
      return get(path, true, (b) => parseLatest(b, feedId));
    },
  };
}

/** Pyth answers from recorded fixtures, labelled as such. */
export function fixturePythSource(fixtures: readonly Fixture[]): PythSource {
  const own = fixtures.filter((f) => f._fixture.provider === 'pyth');
  const answer = <T>(pathOf: () => string, parse: (b: unknown) => T): Promise<Sourced<T>> =>
    new Promise((resolve) => {
      const path = pathOf();
      const f = findFixture(own, `GET ${path}`);
      if (f === undefined) throw new PythError(`no fixture for GET ${path}`);
      const meta = f._fixture;
      resolve({
        value: parse(f.body),
        provenance: {
          provider: 'pyth',
          endpoint: path,
          fetchedAt: meta.recordedAt,
          mode: 'fixture',
          fixture: { origin: meta.origin, source: meta.source, label: fixtureLabel(meta) },
        },
        credit: PYTH_CREDIT,
      });
    });
  return {
    feeds: (ticker) => answer(() => pythFeedsPath(ticker), parseFeeds),
    latest: (feedId) =>
      answer(
        () => pythLatestPath(feedId),
        (b) => parseLatest(b, feedId),
      ).catch((e: unknown) => {
        throw e instanceof PythError && e.message.startsWith('no fixture')
          ? new PythError(
              `no Pyth price was recorded for this feed: Hermes needs an API key (${PYTH_KEY_ENV}) for prices, and the demo set was recorded without one`,
            )
          : e;
      }),
  };
}
