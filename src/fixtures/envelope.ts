// Recorded answers for tests and for fixture mode (PRICE_CHECK_FIXTURES=1). Each file in fixtures/ is an
// envelope: `_fixture` says where the body came from, `body` is the answer itself.
//
//   live-recording      the answer a real request got, unchanged
//   live-excerpt        the answer a real request got, with the entries its note names left out (a long list
//                       answer trimmed to what the fixtures need); every entry kept is unchanged
//   documented-example  an example answer from the provider's public API reference; its figures are examples,
//                       not market data from the recording date
//
// Anything built on a fixture says so (fixtureLabel), so fixture data is never shown as live.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { record } from '../http.js';

export const FIXTURE_ORIGINS = ['live-recording', 'live-excerpt', 'documented-example'] as const;
export type FixtureOrigin = (typeof FIXTURE_ORIGINS)[number];

export const FIXTURE_PROVIDERS = ['coingecko', 'geckoterminal', 'jupiter', 'pyth', 'solana'] as const;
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

const META_FIELDS: readonly string[] = ['provider', 'origin', 'source', 'request', 'recordedAt', 'note'];
/** "GET /path?query" or "POST <JSON-RPC method>". */
const REQUEST_LINE = /^(GET \/\S*|POST [A-Za-z]+)$/;
/** A query parameter that could carry a key: a fixture is never recorded with one. */
const KEY_PARAMETER = /[?&][^=&]*key=/i;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

/** Parse and check the text of one fixture file. `name` names the file in errors. */
export function parseFixture(text: string, name: string): Fixture {
  const fail = (why: string): never => {
    throw new FixtureError(`fixture ${name}: ${why}`);
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail('not JSON');
  }
  const envelope = record(parsed) ?? fail('not an envelope object');
  if (Object.keys(envelope).some((k) => k !== '_fixture' && k !== 'body')) fail('fields other than _fixture and body');
  if (!('body' in envelope)) fail('no body');
  const meta = record(envelope['_fixture']) ?? fail('no _fixture');
  if (Object.keys(meta).some((k) => !META_FIELDS.includes(k))) fail(`_fixture holds fields other than ${META_FIELDS.join(', ')}`);
  const { provider, origin, source, request, recordedAt, note } = meta;
  if (!oneOf(FIXTURE_PROVIDERS, provider)) return fail('unknown provider');
  if (!oneOf(FIXTURE_ORIGINS, origin)) return fail('unknown origin');
  if (typeof source !== 'string' || source === '') return fail('no source');
  if (typeof request !== 'string' || !REQUEST_LINE.test(request)) return fail('the request is not "GET /path" or "POST method"');
  if (KEY_PARAMETER.test(request)) return fail('the request line carries a key parameter');
  if (typeof recordedAt !== 'string' || !ISO_TIME.test(recordedAt) || Number.isNaN(Date.parse(recordedAt)))
    return fail('recordedAt is not an ISO 8601 UTC time');
  if (typeof note !== 'string') return fail('the note is not text');
  return { _fixture: { provider, origin, source, request, recordedAt, note }, body: envelope['body'] };
}

const isMissing = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === 'ENOENT';

/** Every fixture of one provider: the files `<dir>/<provider>/*.json`, sorted by name. */
export async function loadFixtures(dir: string, provider: FixtureProvider): Promise<Fixture[]> {
  const folder = join(dir, provider);
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
  const out: Fixture[] = [];
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    const fixture = parseFixture(await readFile(join(folder, name), 'utf8'), `${provider}/${name}`);
    if (fixture._fixture.provider !== provider) {
      throw new FixtureError(`fixture ${provider}/${name}: recorded for ${fixture._fixture.provider}, not ${provider}`);
    }
    out.push(fixture);
  }
  return out;
}

/** The fixture that answers `request` (its `_fixture.request` is exactly that line), or undefined. */
export function findFixture(fixtures: readonly Fixture[], request: string): Fixture | undefined {
  return fixtures.find((f) => f._fixture.request === request);
}

const HOW: Readonly<Record<FixtureOrigin, string>> = {
  'live-recording': 'live recording',
  'live-excerpt': 'live excerpt',
  'documented-example': 'documented example',
};

/** How an output says it came from a fixture: "fixture: live recording from api.jup.ag, 2026-12-06". */
export function fixtureLabel(meta: FixtureMeta): string {
  const how = HOW[meta.origin];
  const host = URL.canParse(meta.source) ? new URL(meta.source).host : '';
  return `fixture: ${how} from ${host === '' ? meta.source : host}, ${meta.recordedAt.slice(0, 10)}`;
}
