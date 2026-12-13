// The two modes every entry point runs in. Live: the real clients, keys from the environment (each optional:
// Coingecko and Jupiter run keyless; Pyth's price needs a key). Fixture: the demo set recorded in
// fixtures/demo, with no key and no network, on a clock set just after the recorded quote, so a recording
// reads as it did when it was made; every output says "fixture data", and receipts go to their own journal.
import { join } from 'node:path';

import type { CheckRequest } from './check/pipeline.js';
import { coingeckoClient, coingeckoConfig } from './coingecko/client.js';
import { fixtureCoingeckoSource } from './coingecko/fixture-source.js';
import type { CoingeckoSource } from './coingecko/types.js';
import { findFixture, FIXTURE_PROVIDERS, loadFixtures, type Fixture } from './fixtures/envelope.js';
import { record } from './http.js';
import { fixtureQuoteSource } from './quote/fixture-source.js';
import { jupiterQuoteSource, orderPath } from './quote/jupiter.js';
import type { QuoteSource } from './quote/types.js';
import { fixturePythSource, PYTH_KEY_ENV, pythSource, type PythSource } from './reference/pyth.js';

/** What every output of fixture mode says. */
export const FIXTURE_DATA = 'fixture data';
/** The demo set. */
export const DEMO_FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'demo');
/** The receipt journals used when none is named: live checks and fixture checks are kept apart. */
export const LIVE_JOURNAL = join('runs', 'receipts.jsonl');
export const FIXTURE_JOURNAL = join('runs', 'fixture-receipts.jsonl');
/** How long after its quote a fixture check runs: inside the default 30 s quote limit. */
export const FIXTURE_CLOCK_MS = 5_000;

export interface Runtime {
  readonly mode: 'live' | 'fixture';
  /** "fixture data" in fixture mode, for every output; undefined live. */
  readonly label: string | undefined;
  readonly coingecko: CoingeckoSource;
  readonly quotes: QuoteSource;
  readonly pyth: PythSource;
  /** The journal used when none is named. */
  readonly journalPath: string;
  /** What runs keyless, to say once before the answer. */
  readonly notes: readonly string[];
  /** The check's clock for a request; in fixture mode undefined when nothing was recorded for it. */
  clockFor(request: CheckRequest): Date | undefined;
}

export function liveRuntime(env: Readonly<Record<string, string | undefined>>): Runtime {
  const config = coingeckoConfig(env);
  const pythKey = env[PYTH_KEY_ENV]?.trim();
  const notes: string[] = [];
  if (config.plan === 'public') {
    notes.push(
      'Coingecko: no COINGECKO_API_KEY, so the public API with backoff, and onchain data from GeckoTerminal',
    );
  }
  if (pythKey === undefined || pythKey === '') {
    notes.push(`Pyth: no ${PYTH_KEY_ENV}, so no stock price from Pyth: a stock token check needs your OK`);
  }
  return {
    mode: 'live',
    label: undefined,
    coingecko: coingeckoClient({ config }),
    quotes: jupiterQuoteSource({ apiKey: env['JUPITER_API_KEY'] }),
    pyth: pythSource({ key: pythKey === '' ? undefined : pythKey }),
    journalPath: LIVE_JOURNAL,
    notes,
    clockFor: () => new Date(),
  };
}

/** Every fixture of a folder laid out like fixtures/demo. */
export async function loadDemoFixtures(dir: string): Promise<Fixture[]> {
  return (await Promise.all(FIXTURE_PROVIDERS.map((p) => loadFixtures(dir, p)))).flat();
}

/** The fixture runtime over a set of fixtures (read from disk, or bundled for the web page). */
export function fixtureRuntime(fixtures: readonly Fixture[]): Runtime {
  const quotes = fixtures.filter((f) => f._fixture.provider === 'jupiter');
  return {
    mode: 'fixture',
    label: FIXTURE_DATA,
    coingecko: fixtureCoingeckoSource(fixtures),
    quotes: fixtureQuoteSource(fixtures),
    pyth: fixturePythSource(fixtures),
    journalPath: FIXTURE_JOURNAL,
    notes: [],
    clockFor: (request) => {
      let at: number;
      if (request.quote === undefined) {
        const f = findFixture(quotes, `GET ${orderPath(request)}`);
        if (f === undefined) return undefined;
        at = Date.parse(f._fixture.recordedAt);
      } else {
        const quotedAt = record(request.quote)?.['quotedAt'];
        at = typeof quotedAt === 'string' ? Date.parse(quotedAt) : Number.NaN;
        if (Number.isNaN(at)) return undefined;
      }
      return new Date(at + FIXTURE_CLOCK_MS);
    },
  };
}
