// The owner's limits. A policy file is JSON and may set any of the fields below; the others keep the
// confirmed defaults of docs/PLAN.md section 6 (Q3, decided 7 Dec). A field the file does not know is
// refused, so a misspelt limit never falls back to its default unnoticed. Every receipt carries the hash of
// the whole policy the check ran under, defaults included.
import { readFile } from 'node:fs/promises';

import { isKey } from '../chain/solana/base58.js';
import { brief, record } from '../http.js';
import { canonicalJson, sha256Hex } from '../receipts/canonical.js';
import { cmp, fromLimit } from './decimal.js';

/** USDC on Solana: keeps a live mint and freeze authority by design. */
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** USDT on Solana: keeps a live mint and freeze authority by design. */
export const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

export interface Policy {
  readonly version: 1;
  /** PAUSED: when on, every check is blocked before any data call. */
  readonly paused: boolean;
  /** QUOTE_STALE: a quote older than this many seconds. */
  readonly quoteMaxAgeSeconds: number;
  /** PRICE_STALE: a last trade older than this many minutes. */
  readonly priceMaxAgeMinutes: number;
  /** PRICE_GAP_ABOVE_OK and PRICE_GAP_TOO_WIDE: a worst-case gap above these percentages. */
  readonly priceGapNeedsOkPct: number;
  readonly priceGapBlockPct: number;
  /** LIQUIDITY_BELOW_OK and LIQUIDITY_TOO_THIN: liquidity of the token bought below these USD amounts. */
  readonly liquidityNeedsOkBelowUsd: number;
  readonly liquidityBlockBelowUsd: number;
  /** HOLDERS_ABOVE_OK and HOLDERS_TOO_CONCENTRATED: a top-10 holder share above these percentages. */
  readonly holdersTop10NeedsOkPct: number;
  readonly holdersTop10BlockPct: number;
  /** NEW_TOKEN: the oldest top pool of the token bought is younger than this many hours. 0 turns it off. */
  readonly newTokenHours: number;
  /** STOCK_PRICE_GAP_TOO_WIDE: paying more than this percentage above the stock token's market price. */
  readonly stockPriceGapBlockPct: number;
  /**
   * STOCK_REFERENCE_UNAVAILABLE: the Pyth price of the stock is older than this many seconds while its market
   * is open, or this many hours while it is closed (the last close stands until the next open).
   */
  readonly stockReferenceMaxAgeSeconds: number;
  readonly stockReferenceClosedMaxAgeHours: number;
  /** STOCK_REFERENCE_DISAGREES: Coingecko's price of the stock token and Pyth's stock price differ by more. */
  readonly stockReferenceDisagreePct: number;
  /** TRADE_SIZE_ABOVE_OK and TRADE_SIZE_CAP: a trade worth more than these USD amounts. */
  readonly tradeSizeNeedsOkUsd: number;
  readonly tradeSizeBlockUsd: number;
  /** DAILY_SIZE_CAP: allowed trades of the UTC day, this one included, worth more than this USD amount. */
  readonly dailySizeBlockUsd: number;
  /** Mints on which a live mint or freeze authority is expected (MINT_AUTHORITY_LIVE, FREEZE_AUTHORITY_LIVE). */
  readonly expectedAuthorityMints: readonly string[];
  /** Whether a live authority is also expected on the Solana mints Coingecko lists for stock tokens (Q4). */
  readonly listedStockTokensExpectAuthority: boolean;
  /** TOKEN_NOT_ALLOWED: when set, both mints of a swap must be on this list. null: no list. */
  readonly allowlist: readonly string[] | null;
}

export const DEFAULT_POLICY: Policy = {
  version: 1,
  paused: false,
  quoteMaxAgeSeconds: 30,
  priceMaxAgeMinutes: 60,
  priceGapNeedsOkPct: 1,
  priceGapBlockPct: 3,
  liquidityNeedsOkBelowUsd: 100_000,
  liquidityBlockBelowUsd: 10_000,
  holdersTop10NeedsOkPct: 50,
  holdersTop10BlockPct: 80,
  newTokenHours: 24,
  stockPriceGapBlockPct: 2,
  stockReferenceMaxAgeSeconds: 300,
  stockReferenceClosedMaxAgeHours: 96,
  stockReferenceDisagreePct: 2,
  tradeSizeNeedsOkUsd: 250,
  tradeSizeBlockUsd: 1000,
  dailySizeBlockUsd: 5000,
  expectedAuthorityMints: [USDC_MINT, USDT_MINT],
  listedStockTokensExpectAuthority: true,
  allowlist: null,
};

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyError';
  }
}

type Field = keyof Policy;
const FIELDS = Object.keys(DEFAULT_POLICY) as readonly Field[];

const fail = (why: string): never => {
  throw new PolicyError(`policy: ${why}`);
};

function wholeNumber(field: Field, v: unknown, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    return fail(`${field} must be a whole number from ${min} to ${max}`);
  }
  return v;
}

/** The largest whole number a JSON number holds exactly (2^53 - 1). */
const LARGEST_EXACT = 2 ** 53 - 1;

/** A finite number from 0 (up to `max`, when given), written as a plain decimal, so rules read it exactly. */
function limit(field: Field, v: unknown, max?: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > (max ?? LARGEST_EXACT)) {
    return fail(`${field} must be a number from 0${max === undefined ? ' up' : ` to ${max}`}`);
  }
  try {
    fromLimit(v);
  } catch {
    return fail(`${field} must be written as a plain decimal, without an exponent`);
  }
  return v;
}

function flag(field: Field, v: unknown): boolean {
  return typeof v === 'boolean' ? v : fail(`${field} must be true or false`);
}

/** A list of distinct mints, sorted, so the same list always hashes the same. */
function mints(field: Field, v: unknown): readonly string[] {
  if (!Array.isArray(v)) return fail(`${field} must be a list of mint addresses`);
  const list = v as unknown[];
  const bad = list.findIndex((m) => !isKey(m));
  if (bad >= 0)
    return fail(`${field} holds something that is not a mint address: ${brief(String(list[bad]), 60)}`);
  const sorted = (list as string[]).slice().sort();
  if (new Set(sorted).size !== sorted.length) return fail(`${field} lists a mint twice`);
  return sorted;
}

function ordered(low: Field, lowValue: number, high: Field, highValue: number, words: string): void {
  if (cmp(fromLimit(lowValue), fromLimit(highValue)) > 0) {
    fail(`${low} (${lowValue}) is ${words} ${high} (${highValue})`);
  }
}

/** The policy a parsed policy file describes. Throws PolicyError naming the first field that is wrong. */
export function parsePolicy(value: unknown): Policy {
  const v = record(value) ?? fail('the policy is not a JSON object');
  const unknown = Object.keys(v).find((k) => !(FIELDS as readonly string[]).includes(k));
  if (unknown !== undefined)
    fail(`unknown field ${brief(unknown, 60)} (the fields are ${FIELDS.join(', ')})`);
  const get = (field: Field): unknown => (field in v ? v[field] : DEFAULT_POLICY[field]);
  if (get('version') !== 1) fail('version must be 1');
  const allowlist = get('allowlist');
  const p: Policy = {
    version: 1,
    paused: flag('paused', get('paused')),
    quoteMaxAgeSeconds: wholeNumber('quoteMaxAgeSeconds', get('quoteMaxAgeSeconds'), 1, 3600),
    priceMaxAgeMinutes: wholeNumber('priceMaxAgeMinutes', get('priceMaxAgeMinutes'), 1, 10_080),
    priceGapNeedsOkPct: limit('priceGapNeedsOkPct', get('priceGapNeedsOkPct'), 100),
    priceGapBlockPct: limit('priceGapBlockPct', get('priceGapBlockPct'), 100),
    liquidityNeedsOkBelowUsd: limit('liquidityNeedsOkBelowUsd', get('liquidityNeedsOkBelowUsd')),
    liquidityBlockBelowUsd: limit('liquidityBlockBelowUsd', get('liquidityBlockBelowUsd')),
    holdersTop10NeedsOkPct: limit('holdersTop10NeedsOkPct', get('holdersTop10NeedsOkPct'), 100),
    holdersTop10BlockPct: limit('holdersTop10BlockPct', get('holdersTop10BlockPct'), 100),
    newTokenHours: wholeNumber('newTokenHours', get('newTokenHours'), 0, 8760),
    stockPriceGapBlockPct: limit('stockPriceGapBlockPct', get('stockPriceGapBlockPct'), 100),
    stockReferenceMaxAgeSeconds: wholeNumber(
      'stockReferenceMaxAgeSeconds',
      get('stockReferenceMaxAgeSeconds'),
      1,
      86_400,
    ),
    stockReferenceClosedMaxAgeHours: wholeNumber(
      'stockReferenceClosedMaxAgeHours',
      get('stockReferenceClosedMaxAgeHours'),
      1,
      720,
    ),
    stockReferenceDisagreePct: limit('stockReferenceDisagreePct', get('stockReferenceDisagreePct'), 100),
    tradeSizeNeedsOkUsd: limit('tradeSizeNeedsOkUsd', get('tradeSizeNeedsOkUsd')),
    tradeSizeBlockUsd: limit('tradeSizeBlockUsd', get('tradeSizeBlockUsd')),
    dailySizeBlockUsd: limit('dailySizeBlockUsd', get('dailySizeBlockUsd')),
    expectedAuthorityMints: mints('expectedAuthorityMints', get('expectedAuthorityMints')),
    listedStockTokensExpectAuthority: flag(
      'listedStockTokensExpectAuthority',
      get('listedStockTokensExpectAuthority'),
    ),
    allowlist: allowlist === null ? null : mints('allowlist', allowlist),
  };
  ordered('priceGapNeedsOkPct', p.priceGapNeedsOkPct, 'priceGapBlockPct', p.priceGapBlockPct, 'above');
  ordered(
    'liquidityBlockBelowUsd',
    p.liquidityBlockBelowUsd,
    'liquidityNeedsOkBelowUsd',
    p.liquidityNeedsOkBelowUsd,
    'above',
  );
  ordered(
    'holdersTop10NeedsOkPct',
    p.holdersTop10NeedsOkPct,
    'holdersTop10BlockPct',
    p.holdersTop10BlockPct,
    'above',
  );
  ordered('tradeSizeNeedsOkUsd', p.tradeSizeNeedsOkUsd, 'tradeSizeBlockUsd', p.tradeSizeBlockUsd, 'above');
  return p;
}

/** The policy in a JSON file. Errors name the file. */
export async function readPolicy(path: string): Promise<Policy> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    throw new PolicyError(`${path}: cannot be read (${e instanceof Error ? e.message : String(e)})`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new PolicyError(`${path}: not JSON`);
  }
  try {
    return parsePolicy(parsed);
  } catch (e) {
    throw new PolicyError(`${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** sha256 hex of the canonical JSON of the whole policy. */
export function policyHash(policy: Policy): string {
  return sha256Hex(canonicalJson(policy));
}
