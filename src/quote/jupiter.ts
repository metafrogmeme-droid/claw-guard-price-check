// Swap quotes from Jupiter's Swap API V2: GET /swap/v2/order without a taker, which answers with a quote and
// no transaction. Keyless works (0.5 requests a second); JUPITER_API_KEY, when set, goes in the x-api-key
// header. A transaction in an answer is dropped unread: the gate never signs a swap. Jupiter's own USD values
// are dropped too: the gate values a trade with Coingecko prices only.
import {
  brief,
  errorText,
  getJson,
  record,
  retryAfterSeconds,
  scrub,
  SlidingWindow,
  text,
  type FetchLike,
  type JsonAnswer,
} from '../http.js';
import type { Sourced } from '../sourced.js';
import { isSlippageBps, requestProblem, U64_MAX } from './request.js';
import {
  QuoteError,
  QuoteMismatchError,
  type QuoteRequest,
  type QuoteSource,
  type SwapQuote,
} from './types.js';

export const JUPITER_ROOT = 'https://api.jup.ag';

/** The request path and query. Throws QuoteError on a malformed request. */
export function orderPath(request: QuoteRequest): string {
  const problem = requestProblem(request);
  if (problem !== undefined) throw new QuoteError(problem);
  const query = new URLSearchParams({
    inputMint: request.inputMint,
    outputMint: request.outputMint,
    amount: request.amount.toString(),
  });
  if (request.slippageBps !== undefined) query.set('slippageBps', `${request.slippageBps}`);
  return `/swap/v2/order?${query.toString()}`;
}

/** A raw amount as Jupiter writes it: digits without a sign or leading zeros, at most u64. */
function rawAmount(v: unknown, field: string): bigint {
  if (typeof v !== 'string' || !/^(0|[1-9][0-9]*)$/.test(v)) {
    throw new QuoteError(`Jupiter: ${field} is not a raw amount written in digits`);
  }
  const n = BigInt(v);
  if (n > U64_MAX) throw new QuoteError(`Jupiter: ${field} is above the largest token amount`);
  return n;
}

/**
 * The quote in an answer. Throws QuoteMismatchError when it answers another swap than `request`, and
 * QuoteError when it cannot be read.
 */
export function parseOrder(body: unknown, request: QuoteRequest): SwapQuote {
  const b = record(body);
  if (b === undefined) throw new QuoteError('Jupiter answered something that is not a quote');
  const reason = text(b['error']);
  if (reason !== undefined) throw new QuoteError(`Jupiter: ${brief(reason)}`);
  if (b['inputMint'] !== request.inputMint || b['outputMint'] !== request.outputMint) {
    throw new QuoteMismatchError('Jupiter quoted another pair of mints than the one asked for');
  }
  if (b['swapMode'] !== 'ExactIn')
    throw new QuoteMismatchError('Jupiter quoted another swap mode than ExactIn');
  const inAmount = rawAmount(b['inAmount'], 'inAmount');
  if (inAmount !== request.amount)
    throw new QuoteMismatchError('Jupiter quoted another amount than the one asked for');
  const outAmount = rawAmount(b['outAmount'], 'outAmount');
  const minOutAmount = rawAmount(b['otherAmountThreshold'], 'otherAmountThreshold');
  if (minOutAmount > outAmount) throw new QuoteError('Jupiter: the least amount out is above the amount out');
  const slippageBps = b['slippageBps'];
  if (!isSlippageBps(slippageBps))
    throw new QuoteError('Jupiter: slippageBps is not a whole number from 0 to 10000');
  if (request.slippageBps !== undefined && slippageBps > request.slippageBps) {
    throw new QuoteMismatchError(
      `Jupiter quoted ${slippageBps} bps of slippage, more than the ${request.slippageBps} asked for`,
    );
  }
  const plan = b['routePlan'];
  if (!Array.isArray(plan) || plan.length === 0) throw new QuoteError('Jupiter: the quote has no route');
  const impact = b['priceImpact'];
  // only these fields: a transaction and Jupiter's USD values are never read
  return {
    inputMint: request.inputMint,
    outputMint: request.outputMint,
    inAmount,
    outAmount,
    minOutAmount,
    swapMode: 'ExactIn',
    slippageBps,
    priceImpactPct: typeof impact === 'number' && Number.isFinite(impact) ? impact : undefined,
    routeLabels: (plan as unknown[]).map(
      (step) => text(record(record(step)?.['swapInfo'])?.['label']) ?? 'unknown',
    ),
    router: text(b['router']),
    requestId: text(b['requestId']),
  };
}

export interface JupiterOptions {
  readonly fetchFn?: FetchLike;
  /** From JUPITER_API_KEY. Empty or undefined: keyless. */
  readonly apiKey?: string | undefined;
  /** Clock, ms since the epoch. */
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

/** Keyless access allows 0.5 requests a second: kept here as 30 in any 60 seconds. */
const KEYLESS_PER_MINUTE = 30;

export function jupiterQuoteSource(o: JupiterOptions): QuoteSource {
  const fetchFn: FetchLike = o.fetchFn ?? ((url, init) => fetch(url, init));
  const now = o.now ?? Date.now;
  const trimmed = o.apiKey?.trim();
  const key = trimmed === '' ? undefined : trimmed;
  // with a key the limit depends on the plan, and a 429 says when it is reached
  const window = key === undefined ? new SlidingWindow(KEYLESS_PER_MINUTE, 60_000) : undefined;

  async function quote(request: QuoteRequest): Promise<Sourced<SwapQuote>> {
    const path = orderPath(request);
    const t = now();
    if (window !== undefined) {
      const waitSec = Math.ceil(window.waitMs(t) / 1000);
      if (waitSec > 0) {
        throw new QuoteError(
          `GET ${path} not sent: keyless Jupiter access allows ${KEYLESS_PER_MINUTE} requests a minute; try again in ${waitSec} s`,
          undefined,
          waitSec,
        );
      }
      window.record(t);
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (key !== undefined) headers['x-api-key'] = key;
    let answer: JsonAnswer;
    try {
      answer = await getJson(fetchFn, `${JUPITER_ROOT}${path}`, headers, o.timeoutMs ?? 10_000);
    } catch (e) {
      throw new QuoteError(`Jupiter GET ${path}: ${scrub(errorText(e), key)}`);
    }
    const { status, body } = answer;
    if (status === 429) {
      throw new QuoteError(
        `Jupiter answered HTTP 429 (too many requests) for GET ${path}; not retrying`,
        429,
        retryAfterSeconds(answer.retryAfter, now()),
      );
    }
    if (status < 200 || status > 299) {
      const reason = text(record(body)?.['error']);
      const why = reason === undefined ? '' : `: ${scrub(brief(reason), key)}`;
      throw new QuoteError(`Jupiter answered HTTP ${status} for GET ${path}${why}`, status);
    }
    if (body === undefined)
      throw new QuoteError(`Jupiter answered GET ${path} with a body that is not JSON`, status);
    return {
      value: parseOrder(body, request),
      provenance: { provider: 'jupiter', endpoint: path, fetchedAt: new Date(t).toISOString(), mode: 'live' },
    };
  }

  return { quote };
}
