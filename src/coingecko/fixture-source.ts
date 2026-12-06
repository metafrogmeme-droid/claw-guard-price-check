// Coingecko data from recorded fixtures, for tests and for fixture mode. Each answer is labelled with the
// fixture's own description, so a documented example is never shown as live market data.
import type { Fixture } from '../fixtures/envelope.js';
import type { CoingeckoSource } from './types.js';

/** Answers only the requests a fixture was recorded for; any other request is a CoingeckoError. */
export function fixtureCoingeckoSource(_fixtures: readonly Fixture[]): CoingeckoSource {
  throw new Error('not implemented');
}
