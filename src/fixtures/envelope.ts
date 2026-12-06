// Recorded answers for tests and for fixture mode (PRICE_CHECK_FIXTURES=1). Each file in fixtures/ is an
// envelope: `_fixture` says where the body came from, `body` is the answer itself.
//
//   live-recording      the answer a real request got, unchanged
//   documented-example  an example answer from the provider's public API reference; its figures are examples,
//                       not market data from the recording date
//
// Anything built on a fixture says so (fixtureLabel), so fixture data is never shown as live.

export const FIXTURE_ORIGINS = ['live-recording', 'documented-example'] as const;
export type FixtureOrigin = (typeof FIXTURE_ORIGINS)[number];

export const FIXTURE_PROVIDERS = ['coingecko', 'jupiter', 'solana'] as const;
export type FixtureProvider = (typeof FIXTURE_PROVIDERS)[number];

export interface FixtureMeta {
  readonly provider: FixtureProvider;
  readonly origin: FixtureOrigin;
  /** Where the body came from: the service URL, or the document an example was taken from. */
  readonly source: string;
  /** The request this body answers: "GET /path?query", or "POST <method>" for JSON-RPC. */
  readonly request: string;
  /** ISO 8601 time of the recording. */
  readonly recordedAt: string;
  readonly note: string;
}

export interface Fixture {
  readonly _fixture: FixtureMeta;
  readonly body: unknown;
}

export class FixtureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FixtureError';
  }
}

/** Parse and check the text of one fixture file. `name` names the file in errors. */
export function parseFixture(_text: string, _name: string): Fixture {
  throw new Error('not implemented');
}

/** Every fixture of one provider: the files `<dir>/<provider>/*.json`, sorted by name. */
export function loadFixtures(_dir: string, _provider: FixtureProvider): Promise<Fixture[]> {
  return Promise.reject(new Error('not implemented'));
}

/** The fixture that answers `request` (its `_fixture.request` is exactly that line), or undefined. */
export function findFixture(_fixtures: readonly Fixture[], _request: string): Fixture | undefined {
  throw new Error('not implemented');
}

/** How an output says it came from a fixture: "fixture: live recording from api.jup.ag, 2026-12-06". */
export function fixtureLabel(_meta: FixtureMeta): string {
  throw new Error('not implemented');
}
