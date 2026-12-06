// Quotes from recorded fixtures, for tests and for fixture mode, each labelled as a recording.
import { findFixture, fixtureLabel, type Fixture } from '../fixtures/envelope.js';
import { orderPath, parseOrder } from './jupiter.js';
import { QuoteError, type QuoteSource } from './types.js';

/** Answers only the requests a fixture was recorded for; any other request is a QuoteError. */
export function fixtureQuoteSource(fixtures: readonly Fixture[]): QuoteSource {
  const own = fixtures.filter((f) => f._fixture.provider === 'jupiter');
  return {
    // a Promise, so that a malformed request or a missing fixture rejects instead of throwing
    quote: (request) =>
      new Promise((resolve) => {
        const path = orderPath(request);
        const f = findFixture(own, `GET ${path}`);
        if (f === undefined) throw new QuoteError(`no fixture for GET ${path}`);
        const meta = f._fixture;
        resolve({
          value: parseOrder(f.body, request),
          provenance: {
            provider: 'jupiter',
            endpoint: path,
            fetchedAt: meta.recordedAt,
            mode: 'fixture',
            fixture: { origin: meta.origin, source: meta.source, label: fixtureLabel(meta) },
          },
        });
      }),
  };
}
