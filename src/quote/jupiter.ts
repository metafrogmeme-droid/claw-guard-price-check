// Swap quotes from Jupiter's Swap API V2: GET /swap/v2/order without a taker, which answers with a quote and
// no transaction. Keyless works (0.5 requests a second); JUPITER_API_KEY, when set, goes in the x-api-key
// header. A transaction in an answer is dropped unread: the gate never signs a swap. Jupiter's own USD values
// are dropped too: the gate values a trade with Coingecko prices only.
import type { FetchLike } from '../http.js';
import type { QuoteRequest, QuoteSource, SwapQuote } from './types.js';

export const JUPITER_ROOT = 'https://api.jup.ag';

/** The request path and query. Throws QuoteError on a malformed request. */
export function orderPath(_request: QuoteRequest): string {
  throw new Error('not implemented');
}

/** The quote in an answer. Throws QuoteError when it is malformed or answers another swap than `request`. */
export function parseOrder(_body: unknown, _request: QuoteRequest): SwapQuote {
  throw new Error('not implemented');
}

export interface JupiterOptions {
  readonly fetchFn?: FetchLike;
  /** From JUPITER_API_KEY. Empty or undefined: keyless. */
  readonly apiKey?: string | undefined;
  /** Clock, ms since the epoch. */
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

export function jupiterQuoteSource(_o: JupiterOptions): QuoteSource {
  throw new Error('not implemented');
}
