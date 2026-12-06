// Quotes from recorded fixtures, for tests and for fixture mode, each labelled as a recording.
import type { Fixture } from '../fixtures/envelope.js';
import type { QuoteSource } from './types.js';

/** Answers only the requests a fixture was recorded for; any other request is a QuoteError. */
export function fixtureQuoteSource(_fixtures: readonly Fixture[]): QuoteSource {
  throw new Error('not implemented');
}
