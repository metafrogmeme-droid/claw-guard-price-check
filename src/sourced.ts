// A value with where it came from. Every figure the gate shows carries one of these, so an answer can always be
// traced to the request behind it, and fixture data is never mistaken for live data.
import type { FixtureOrigin } from './fixtures/envelope.js';

export type Provider = 'coingecko' | 'jupiter';
export type Mode = 'live' | 'cache' | 'fixture';

export interface Credit {
  readonly text: string;
  readonly url: string;
}

/** The credit line for Coingecko data, as the Coingecko attribution guide words it. Coingecko data only. */
export const COINGECKO_CREDIT: Credit = {
  text: 'Powered by Coingecko API',
  url: 'https://www.coingecko.com/en/api',
};

export interface Provenance {
  readonly provider: Provider;
  /** Path and query of the request, without the root URL and without any key. */
  readonly endpoint: string;
  /** ISO time of the fetch. For a cached answer the first fetch, for a fixture the recording. */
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
  /** Set for Coingecko data, and only for it. */
  readonly credit?: Credit;
}

/** "Powered by Coingecko API (https://www.coingecko.com/en/api)". */
export function creditLine(credit: Credit): string {
  return `${credit.text} (${credit.url})`;
}

/**
 * One line naming the source of a value, for the CLI, the MCP text and the receipts:
 * "coingecko GET /onchain/... at 2026-12-06T13:39:06.061Z (live)", or with the fixture label for a fixture.
 */
export function sourceLine(p: Provenance): string {
  const request = `${p.provider} GET ${p.endpoint}`;
  if (p.mode === 'fixture') return `${request} (${p.fixture?.label ?? 'fixture'})`;
  return `${request} at ${p.fetchedAt} (${p.mode})`;
}
