// A small world for the check pipeline tests. Every check runs through the real Jupiter and Coingecko clients,
// the real pipeline and a real journal in a temp directory; only fetch is fake.
//
// - Jupiter answers with the live recordings in fixtures/jupiter (or a change of them a test makes).
// - Coingecko answers from the table below. Its figures for SOL, USDC and TSLAx are made up for these tests:
//   round numbers, close to what the recorded quotes imply. Coingecko answers need a key (Q2), so no
//   recording of them exists yet. They are test inputs only, never shown as market data.
//
// The base world is one where the recorded 50 USDC -> TSLAx quote is within every default limit.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runCheck, type CheckRequest, type CheckResult } from '../../../src/check/pipeline.js';
import { parsePolicy } from '../../../src/check/policy.js';
import { coingeckoClient, coingeckoConfig } from '../../../src/coingecko/client.js';
import { STUB_KEYS } from '../../../test-setup/stub-keys.js';
import { JUPITER_ROOT, jupiterQuoteSource, orderPath } from '../../../src/quote/jupiter.js';
import type { QuoteSource } from '../../../src/quote/types.js';
import type { CoingeckoSource } from '../../../src/coingecko/types.js';
import { Journal } from '../../../src/receipts/journal.js';
import { pythSource, type PythSource } from '../../../src/reference/pyth.js';
import { HERMES_ROOT } from '../../../src/reference/requests.js';
import { ZERO_HASH } from '../../../src/receipts/receipt.js';
import { b58 } from '../solana/wire.js';

export const SOL = 'So11111111111111111111111111111111111111112';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';

/** A made-up address for a label: 32 bytes of its sha256, in base58. */
export const address = (label: string): string => b58(createHash('sha256').update(label).digest());

/** A made-up mint of a token that calls itself TSLAx but is not the one Coingecko lists. */
export const LOOKALIKE = address('a look-alike TSLAx mint');
/** A made-up mint of a Tesla token from another issuer. */
export const OTHER_TSLA = address('a Tesla token from another issuer');

const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');
const recorded = (file: string): Record<string, unknown> =>
  (JSON.parse(readFileSync(join(FIXTURES, 'jupiter', file), 'utf8')) as { body: Record<string, unknown> }).body;
/** The live recordings, as Jupiter answered them. */
export const RECORDED = {
  solUsdc: recorded('order.sol-usdc.json'),
  usdcTslax: recorded('order.usdc-tslax.json'),
} as const;

export const SOL_USDC: CheckRequest = { inputMint: SOL, outputMint: USDC, amount: 100_000_000n };
export const USDC_TSLAX: CheckRequest = { inputMint: USDC, outputMint: TSLAX, amount: 50_000_000n, slippageBps: 50 };
export const USDC_LOOKALIKE: CheckRequest = { ...USDC_TSLAX, outputMint: LOOKALIKE };

/** The clock of the base world: 57 s after the TSLAx quote was recorded. */
export const NOW = '2026-12-06T13:40:00.000Z';

export interface TokenInfoSpec {
  top10: string | null;
  mint: 'yes' | 'no' | null;
  freeze: 'yes' | 'no' | null;
  honeypot: 'yes' | 'no' | 'unknown' | null;
}

export interface WorldToken {
  symbol: string;
  name: string;
  decimals: number;
  priceUsd: string | null;
  reserveUsd: string | null;
  /** ISO time, whole seconds. */
  lastTradeAt: string | null;
  /** The top pools, each with its trade counts by window key (m5 ... h24), when it reports any. */
  pools: WorldPool[];
  /** The answer to the token's pools list; its top pools when left out. */
  poolList?: WorldPool[];
  info: TokenInfoSpec;
}

export interface WorldPool {
  address: string;
  createdAt: string | null;
  trades?: Partial<Record<'m5' | 'm15' | 'm30' | 'h1' | 'h6' | 'h24', number>>;
}

export interface WorldAsset {
  symbol: string;
  name: string;
  price: number | null;
  tokens: { id: string; symbol: string; solana?: string }[];
}

/** A Pyth US equity feed of the world, by ticker. */
export interface WorldPyth {
  id: string;
  /** Whether Hermes says the market is open; null: it does not say. */
  open: boolean | null;
  /** The price in USD, up to 5 decimals; null: Hermes has no price for it. */
  price: string | null;
  publishedAt: string;
}

export interface PriorCheck {
  ts: string;
  data: Record<string, unknown>;
}

export interface World {
  /** The check's clock. */
  now: string;
  /** Policy fields to set; the rest keep their defaults. */
  policy: Record<string, unknown>;
  /** Coingecko's tokens, by mint. A mint not here is one Coingecko does not know. */
  tokens: Record<string, WorldToken>;
  /** Jupiter's answers, by order path. */
  quotes: Record<string, unknown>;
  stocks: { id: string; symbol: string; name: string }[];
  assets: Record<string, WorldAsset>;
  /** Pyth's US equity feeds, by ticker. */
  pyth: Record<string, WorldPyth>;
  /** Answers that replace the normal one, by API path (Jupiter or Coingecko). */
  fail: Record<string, { status: number; body?: unknown }>;
  /** Checks already in the journal before this one. */
  prior: PriorCheck[];
}

const pool = (label: string, createdAt: string | null): WorldPool => ({ address: address(label), createdAt });

/** A pool of the world as the onchain API sends it. */
function poolItem(t: WorldToken, p: WorldPool): unknown {
  const transactions =
    p.trades === undefined
      ? undefined
      : Object.fromEntries(Object.entries(p.trades).map(([k, n]) => [k, { buys: n, sells: 0 }]));
  return {
    id: `solana_${p.address}`,
    type: 'pool',
    attributes: {
      address: p.address,
      name: `${t.symbol} / USDC`,
      pool_created_at: p.createdAt,
      reserve_in_usd: t.reserveUsd,
      transactions,
    },
    relationships: { dex: { data: { id: 'test-dex', type: 'dex' } } },
  };
}

export function baseWorld(): World {
  return {
    now: NOW,
    policy: {},
    tokens: {
      [USDC]: {
        symbol: 'USDC',
        name: 'USD Coin',
        decimals: 6,
        priceUsd: '1',
        reserveUsd: '100000000',
        lastTradeAt: '2026-12-06T13:39:50Z',
        pools: [pool('a USDC pool', '2021-03-01T00:00:00Z')],
        info: { top10: '30', mint: 'yes', freeze: 'yes', honeypot: 'no' },
      },
      [TSLAX]: {
        symbol: 'TSLAx',
        name: 'Tesla xStock',
        decimals: 8,
        priceUsd: '410',
        reserveUsd: '2000000',
        lastTradeAt: '2026-12-06T13:39:00Z',
        pools: [pool('a TSLAx pool', '2025-06-30T00:00:00Z'), pool('a newer TSLAx pool', '2026-12-06T10:00:00Z')],
        info: { top10: '40', mint: 'yes', freeze: 'yes', honeypot: 'no' },
      },
      [SOL]: {
        symbol: 'SOL',
        name: 'Wrapped SOL',
        decimals: 9,
        priceUsd: '60.29',
        reserveUsd: '500000000',
        lastTradeAt: '2026-12-06T13:39:55Z',
        pools: [pool('a SOL pool', '2021-03-01T00:00:00Z')],
        info: { top10: '20', mint: 'no', freeze: 'no', honeypot: 'no' },
      },
    },
    quotes: {
      [orderPath(SOL_USDC)]: RECORDED.solUsdc,
      [orderPath(USDC_TSLAX)]: RECORDED.usdcTslax,
    },
    stocks: [
      { id: 'at-t', symbol: 'T', name: 'AT&T' },
      { id: 'tesla', symbol: 'TSLA', name: 'Tesla' },
      { id: 'apple', symbol: 'AAPL', name: 'Apple' },
    ],
    assets: {
      tesla: {
        symbol: 'TSLA',
        name: 'Tesla',
        price: 412,
        tokens: [
          { id: 'tesla-xstock', symbol: 'tslax', solana: TSLAX },
          { id: 'tesla-other', symbol: 'tslaon', solana: OTHER_TSLA },
        ],
      },
      'at-t': { symbol: 'T', name: 'AT&T', price: 25, tokens: [{ id: 'at-t-xstock', symbol: 'tx' }] },
      apple: { symbol: 'AAPL', name: 'Apple', price: 230, tokens: [{ id: 'apple-xstock', symbol: 'aaplx' }] },
    },
    pyth: {
      // the base clock is a Sunday: the last price is Friday's close
      TSLA: { id: 'a'.repeat(64), open: false, price: '412', publishedAt: '2026-12-04T21:00:00Z' },
    },
    fail: {},
    prior: [],
  };
}

/** The Pyth feed of a world, which the test knows to be there. */
export function pyth(w: World, ticker: string): WorldPyth {
  const p = w.pyth[ticker];
  if (p === undefined) throw new Error(`no Pyth feed ${ticker} in this world`);
  return p;
}

/** The token of a world, which the test knows to be there. */
export function token(w: World, mint: string): WorldToken {
  const t = w.tokens[mint];
  if (t === undefined) throw new Error(`no token ${mint} in this world`);
  return t;
}

/** The asset of a world, which the test knows to be there. */
export function asset(w: World, id: string): WorldAsset {
  const a = w.assets[id];
  if (a === undefined) throw new Error(`no asset ${id} in this world`);
  return a;
}

/** A copy of a table without one key: a token Coingecko does not know, or a quote Jupiter does not give. */
export function omit<T>(table: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(table).filter(([k]) => k !== key));
}

/** A Jupiter answer of the world changed by `change`, for the same request. */
export function changeQuote(w: World, request: CheckRequest, change: Record<string, unknown>): void {
  const path = orderPath(request);
  w.quotes[path] = { ...(w.quotes[path] as Record<string, unknown>), ...change };
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
const unixSeconds = (iso: string | null): string | null => (iso === null ? null : String(Date.parse(iso) / 1000));

function tokensBody(w: World, addresses: readonly string[]): unknown {
  const known = addresses.flatMap((a) => {
    const t = w.tokens[a];
    return t === undefined ? [] : [[a, t] as const];
  });
  return {
    data: known.map(([a, t]) => ({
      id: `solana_${a}`,
      type: 'token',
      attributes: {
        address: a,
        name: t.name,
        symbol: t.symbol,
        decimals: t.decimals,
        price_usd: t.priceUsd,
        total_reserve_in_usd: t.reserveUsd,
        volume_usd: { h24: '1000' },
        market_cap_usd: null,
        last_trade_timestamp: unixSeconds(t.lastTradeAt),
        coingecko_coin_id: null,
      },
      relationships: { top_pools: { data: t.pools.map((p) => ({ id: `solana_${p.address}`, type: 'pool' })) } },
    })),
    included: known.flatMap(([, t]) => t.pools.map((p) => poolItem(t, p))),
  };
}

function infoBody(w: World, a: string, t: WorldToken): unknown {
  return {
    data: {
      id: `solana_${a}`,
      type: 'token',
      attributes: {
        address: a,
        name: t.name,
        symbol: t.symbol,
        holders: { count: 12_345, distribution_percentage: { top_10: t.info.top10 }, last_updated: w.now },
        mint_authority: t.info.mint,
        freeze_authority: t.info.freeze,
        is_honeypot: t.info.honeypot,
        gt_score: 50,
      },
    },
  };
}

function assetBody(w: World, id: string, a: WorldAsset): unknown {
  return {
    id,
    symbol: a.symbol,
    name: a.name,
    asset_type: 'stock',
    tokens: a.tokens.map((t) => ({
      id: t.id,
      symbol: t.symbol,
      name: t.id,
      platforms: t.solana === undefined ? { ethereum: '0x1111111111111111111111111111111111111111' } : { solana: t.solana },
    })),
    tokenized_market_data: { current_price: a.price, last_updated: w.now },
    last_updated: w.now,
  };
}

/** The world's Coingecko plan: demo with the stub key, so onchain requests go to the Coingecko root. */
const COINGECKO = coingeckoConfig({ COINGECKO_API_KEY: STUB_KEYS.COINGECKO_API_KEY });
const COINGECKO_ROOT = COINGECKO.root;

/** The answer of the fake Coingecko API to a path. */
function coingecko(w: World, path: string): Response {
  const multi = /^\/onchain\/networks\/solana\/tokens\/multi\/([^?/]+)\?include=top_pools$/.exec(path);
  if (multi?.[1] !== undefined) return json(200, tokensBody(w, multi[1].split(',')));
  const info = /^\/onchain\/networks\/solana\/tokens\/([^/?]+)\/info$/.exec(path);
  const infoToken = info?.[1] === undefined ? undefined : w.tokens[info[1]];
  if (info?.[1] !== undefined && infoToken !== undefined) return json(200, infoBody(w, info[1], infoToken));
  const pools = /^\/onchain\/networks\/solana\/tokens\/([^/?]+)\/pools$/.exec(path);
  const poolsToken = pools?.[1] === undefined ? undefined : w.tokens[pools[1]];
  if (poolsToken !== undefined) {
    return json(200, { data: (poolsToken.poolList ?? poolsToken.pools).map((p) => poolItem(poolsToken, p)) });
  }
  if (path === '/rwas/list?asset_type=stock') return json(200, w.stocks.map((s) => ({ ...s, asset_type: 'stock' })));
  const rwa = /^\/rwas\/([a-z0-9-]+)\?tokens=true&tokenized_market_data=true$/.exec(path);
  const rwaAsset = rwa?.[1] === undefined ? undefined : w.assets[rwa[1]];
  if (rwa?.[1] !== undefined && rwaAsset !== undefined) return json(200, assetBody(w, rwa[1], rwaAsset));
  return json(404, { status: { error_code: 404, error_message: 'not found' } });
}

/** A price in USD as a Pyth mantissa with exponent -5. */
const mantissa = (price: string): string => {
  const [whole = '0', frac = ''] = price.split('.');
  return `${whole}${frac.padEnd(5, '0')}`.replace(/^0+(?=\d)/, '');
};

/** The answer of the fake Hermes to a path. */
function hermes(w: World, path: string): Response {
  const feeds = /^\/v2\/price_feeds\?query=([A-Z0-9.]+)&asset_type=equity$/.exec(path);
  if (feeds?.[1] !== undefined) {
    const p = w.pyth[feeds[1]];
    if (p === undefined) return json(200, []);
    const hours = p.open === null ? undefined : { is_open: p.open, next_open: 1797258600, next_close: 1797282000 };
    return json(200, [
      { id: p.id, market_hours: hours, attributes: { asset_type: 'Equity', symbol: `Equity.US.${feeds[1]}/USD` } },
      { id: 'b'.repeat(64), attributes: { asset_type: 'Equity', symbol: `Equity.Index.${feeds[1]}/USD` } },
    ]);
  }
  const latest = /^\/v2\/updates\/price\/latest\?ids\[\]=([0-9a-f]{64})&parsed=true$/.exec(path);
  const p = Object.values(w.pyth).find((x) => x.id === latest?.[1]);
  if (p === undefined) return json(404, { error: 'not found' });
  const price =
    p.price === null
      ? undefined
      : { price: mantissa(p.price), conf: '1000', expo: -5, publish_time: Date.parse(p.publishedAt) / 1000 };
  return json(200, { parsed: [{ id: p.id, price }] });
}

/** A fetch that answers as Jupiter, Coingecko and Pyth would in this world, and notes each call. */
export function worldFetch(w: World, calls: string[]): (url: string) => Promise<Response> {
  return (url) => {
    const [api, root] = url.startsWith(JUPITER_ROOT)
      ? (['jupiter', JUPITER_ROOT] as const)
      : url.startsWith(HERMES_ROOT)
        ? (['pyth', HERMES_ROOT] as const)
        : (['coingecko', COINGECKO_ROOT] as const);
    const path = url.slice(root.length);
    calls.push(`${api} GET ${path}`);
    const failed = w.fail[path];
    if (failed !== undefined) return Promise.resolve(json(failed.status, failed.body ?? { error: 'failed' }));
    if (api === 'coingecko') return Promise.resolve(coingecko(w, path));
    if (api === 'pyth') return Promise.resolve(hermes(w, path));
    const quote = w.quotes[path];
    return Promise.resolve(quote === undefined ? json(404, { error: 'Not Found' }) : json(200, quote));
  };
}

export interface Session {
  readonly calls: string[];
  readonly journal: Journal;
  readonly quotes: QuoteSource;
  readonly coingecko: CoingeckoSource;
  readonly pyth: PythSource;
  /** One check in this world, with the world's policy and clock at the time of the call. */
  check(request?: CheckRequest): Promise<CheckResult>;
}

/** Clients and a journal for a run of checks in one world: the Coingecko cache lasts across the checks. */
export async function session(w: World): Promise<Session> {
  const calls: string[] = [];
  const fetchFn = worldFetch(w, calls);
  const nowMs = (): number => Date.parse(w.now);
  let journalClock: string | undefined;
  const journal = await Journal.open(
    join(await mkdtemp(join(tmpdir(), 'cgpc-check-')), 'receipts.jsonl'),
    () => new Date(journalClock ?? w.now),
  );
  for (const p of w.prior) {
    journalClock = p.ts;
    await journal.append({ kind: 'check', policyHash: ZERO_HASH, data: p.data });
  }
  journalClock = undefined;
  const quotes = jupiterQuoteSource({ fetchFn, now: nowMs });
  const coingecko = coingeckoClient({ config: COINGECKO, fetchFn, now: nowMs });
  const pyth = pythSource({ key: STUB_KEYS.PYTH_API_KEY, fetchFn, now: nowMs });
  return {
    calls,
    journal,
    quotes,
    coingecko,
    pyth,
    check: (request = USDC_TSLAX) =>
      runCheck(request, {
        policy: parsePolicy(w.policy),
        quotes,
        coingecko,
        pyth,
        journal,
        now: () => new Date(w.now),
      }),
  };
}

/** One check in a fresh session of the world. */
export async function check(w: World, request?: CheckRequest): Promise<CheckResult & { calls: string[] }> {
  const s = await session(w);
  const result = await s.check(request);
  return { ...result, calls: s.calls };
}

/** A world changed by `edit`. */
export function world(edit: (w: World) => void = () => undefined): World {
  const w = baseWorld();
  edit(w);
  return w;
}
