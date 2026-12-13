// Coingecko data from recorded fixtures, for tests and for fixture mode. Each answer is labelled with the
// fixture's own description, so a documented example is never shown as live market data. An onchain request
// with no Coingecko fixture is answered from a GeckoTerminal recording of the same request, when there is one,
// and is labelled and credited as GeckoTerminal data (how keyless live mode gets it).
import { findFixture, fixtureLabel, type Fixture } from '../fixtures/envelope.js';
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT, type Sourced } from '../sourced.js';
import {
  parseCoin,
  parsePools,
  parseRwa,
  parseStockList,
  parseTokenInfo,
  parseTokensAnswer,
} from './parse.js';
import {
  coinPath,
  geckoterminalPath,
  poolsPath,
  rwaPath,
  STOCKS_PATH,
  tokenInfoPath,
  tokensPath,
} from './requests.js';
import { CoingeckoError, type CoingeckoSource } from './types.js';

/** Answers only the requests a fixture was recorded for; any other request is a CoingeckoError. */
export function fixtureCoingeckoSource(fixtures: readonly Fixture[]): CoingeckoSource {
  const own = fixtures.filter((f) => f._fixture.provider === 'coingecko');
  const gecko = fixtures.filter((f) => f._fixture.provider === 'geckoterminal');
  /** The fixture for a request, and the provider and path it was recorded under. */
  const find = (path: string) => {
    const f = findFixture(own, `GET ${path}`);
    if (f !== undefined || !path.startsWith('/onchain/')) return { f, provider: 'coingecko' as const, path };
    const gtPath = geckoterminalPath(path);
    return { f: findFixture(gecko, `GET ${gtPath}`), provider: 'geckoterminal' as const, path: gtPath };
  };
  // a Promise, so that a malformed request or a missing fixture rejects instead of throwing
  const answer = <T>(pathOf: () => string, parse: (body: unknown) => T): Promise<Sourced<T>> =>
    new Promise((resolve) => {
      const asked = pathOf();
      const { f, provider, path } = find(asked);
      if (f === undefined) throw new CoingeckoError(`no fixture for GET ${asked}`);
      const meta = f._fixture;
      resolve({
        value: parse(f.body),
        provenance: {
          provider,
          endpoint: path,
          fetchedAt: meta.recordedAt,
          mode: 'fixture',
          fixture: { origin: meta.origin, source: meta.source, label: fixtureLabel(meta) },
        },
        credit: provider === 'coingecko' ? COINGECKO_CREDIT : GECKOTERMINAL_CREDIT,
      });
    });
  return {
    tokens: (network, addresses) =>
      answer(
        () => tokensPath(network, addresses),
        (b) => parseTokensAnswer(b, network, addresses),
      ),
    tokenInfo: (network, address) =>
      answer(
        () => tokenInfoPath(network, address),
        (b) => parseTokenInfo(b, network),
      ),
    rwa: (id) => answer(() => rwaPath(id), parseRwa),
    stocks: () => answer(() => STOCKS_PATH, parseStockList),
    coin: (id) => answer(() => coinPath(id), parseCoin),
    pools: (network, address) => answer(() => poolsPath(network, address), parsePools),
  };
}
