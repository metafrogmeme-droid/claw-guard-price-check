// The caller's own quote: the Jupiter /swap/v2/order answer an agent is about to sign, passed to the check with
// `quotedAt`, the time the agent fetched it. The gate reads it exactly as it reads a quote it fetched itself,
// and labels it as the caller's, never as one the gate fetched.
import { record } from '../http.js';
import type { Sourced } from '../sourced.js';
import { orderPath, parseOrder } from './jupiter.js';
import { QuoteError, type QuoteRequest, type SwapQuote } from './types.js';

/** An ISO 8601 time in UTC, to the second or the millisecond. */
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** The time in `quotedAt` as Date.prototype.toISOString writes it, or undefined when it is not a real UTC time. */
function quoteTime(v: unknown): string | undefined {
  if (typeof v !== 'string' || !ISO_UTC.test(v)) return undefined;
  const ms = Date.parse(v);
  if (Number.isNaN(ms)) return undefined;
  const iso = new Date(ms).toISOString();
  // a day that does not exist, such as 31 November, must not roll over into the next month
  return iso.slice(0, 19) === v.slice(0, 19) ? iso : undefined;
}

/**
 * The caller's quote for `request`. Throws QuoteMismatchError when it answers another swap, and QuoteError when
 * it cannot be read or has no `quotedAt`.
 */
export function callerQuote(body: unknown, request: QuoteRequest): Sourced<SwapQuote> {
  const b = record(body);
  if (b === undefined) {
    throw new QuoteError(
      "the caller's quote is not a JSON object (Jupiter's /swap/v2/order answer with quotedAt)",
    );
  }
  const fetchedAt = quoteTime(b['quotedAt']);
  if (fetchedAt === undefined) {
    throw new QuoteError(
      "the caller's quote needs quotedAt: the ISO 8601 UTC time it was fetched, such as 2026-12-06T13:39:02.657Z",
    );
  }
  return {
    value: parseOrder(b, request),
    provenance: { provider: 'jupiter', endpoint: orderPath(request), fetchedAt, mode: 'caller' },
  };
}
