// A value with where it came from. Every figure the gate shows carries one of these, so an answer can always be
// traced to the request behind it, and fixture data is never mistaken for live data.
import type { FixtureOrigin } from './fixtures/envelope.js';

export type Provider = 'coingecko' | 'geckoterminal' | 'jupiter' | 'pyth';
/** live: fetched for this check; cache: an earlier fetch; fixture: a recording; caller: passed in by the caller. */
export type Mode = 'live' | 'cache' | 'fixture' | 'caller';

export interface Credit {
  readonly text: string;
  readonly url: string;
}

/** The credit line for Coingecko API data, as the Coingecko attribution guide words it. Coingecko data only. */
export const COINGECKO_CREDIT: Credit = {
  text: 'Powered by Coingecko API',
  url: 'https://www.coingecko.com/en/api',
};

/**
 * The credit line for Coingecko's onchain data read from GeckoTerminal's public API (keyless live mode), in the
 * words the Coingecko attribution guide gives for onchain data via GeckoTerminal.
 */
export const GECKOTERMINAL_CREDIT: Credit = {
  text: 'On-chain data provided by GeckoTerminal',
  url: 'https://www.geckoterminal.com',
};

export interface Provenance {
  readonly provider: Provider;
  /** Path and query of the request, without the root URL and without any key. */
  readonly endpoint: string;
  /**
   * ISO time of the fetch. For a cached answer the first fetch, for a fixture the recording, for a caller's
   * quote the time the caller says it fetched it.
   */
  readonly fetchedAt: string;
  readonly mode: Mode;
  /** Set for mode "fixture": what the fixture says about itself. */
  readonly fixture?: {
    readonly origin: FixtureOrigin;
    readonly source: string;
    readonly label: string;
  };
}

export interface Sourced<T> {
  readonly value: T;
  readonly provenance: Provenance;
  /** Set for Coingecko data (from its API or from GeckoTerminal) and Pyth data, each with its own credit. */
  readonly credit?: Credit;
}

/** "Powered by Coingecko API (https://www.coingecko.com/en/api)". */
export function creditLine(credit: Credit): string {
  return `${credit.text} (${credit.url})`;
}

/**
 * One line naming the source of a value, for the CLI, the MCP text and the receipts:
 * "coingecko GET /onchain/... at 2026-12-06T13:39:06.061Z (live)", with the fixture label for a fixture, and
 * "jupiter quote from the caller for GET /swap/v2/order?..., quoted at <time>" for a caller's quote.
 */
export function sourceLine(p: Provenance): string {
  if (p.mode === 'caller')
    return `${p.provider} quote from the caller for GET ${p.endpoint}, quoted at ${p.fetchedAt}`;
  const request = `${p.provider} GET ${p.endpoint}`;
  if (p.mode === 'fixture') return `${request} (${p.fixture?.label ?? 'fixture'})`;
  return `${request} at ${p.fetchedAt} (${p.mode})`;
}
