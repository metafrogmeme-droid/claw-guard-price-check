// The request lines of the stock reference: Pyth Hermes's equity price feeds. Fixtures are matched on exactly
// these lines, and every part of a line is checked before it is built.
import { brief } from '../http.js';

/** Pyth's public Hermes service. */
export const HERMES_ROOT = 'https://hermes.pyth.network';

/** A stock ticker as Pyth writes it: capitals and digits, with an optional class after a dot (BRK.B). */
const TICKER = /^[A-Z0-9]{1,10}(\.[A-Z0-9]{1,2})?$/;
/** A Pyth price feed id: 32 bytes as 64 lowercase hex characters, no 0x. */
const FEED_ID = /^[0-9a-f]{64}$/;

export class PythError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'PythError';
  }
}

/** Path and query to search the equity feeds of one ticker. Letter case is ignored. */
export function pythFeedsPath(ticker: string): string {
  const t = ticker.toUpperCase();
  if (!TICKER.test(t)) throw new PythError(`not a stock ticker: ${brief(ticker, 40)}`);
  return `/v2/price_feeds?query=${t}&asset_type=equity`;
}

/** Path and query for the latest price of one feed, parsed. */
export function pythLatestPath(feedId: string): string {
  if (!FEED_ID.test(feedId)) throw new PythError(`not a Pyth price feed id: ${brief(feedId, 70)}`);
  return `/v2/updates/price/latest?ids[]=${feedId}&parsed=true`;
}
