// Coingecko data from recorded fixtures, for tests and for fixture mode. Each answer is labelled with the
// fixture's own description, so a documented example is never shown as live market data.
import { findFixture, fixtureLabel, type Fixture } from '../fixtures/envelope.js';
import { COINGECKO_CREDIT, type Sourced } from '../sourced.js';
import { parseCoin, parseRwa, parseStockList, parseTokenInfo, parseTokensAnswer } from './parse.js';
import { coinPath, rwaPath, STOCKS_PATH, tokenInfoPath, tokensPath } from './requests.js';
import { CoingeckoError, type CoingeckoSource } from './types.js';

/** Answers only the requests a fixture was recorded for; any other request is a CoingeckoError. */
export function fixtureCoingeckoSource(fixtures: readonly Fixture[]): CoingeckoSource {
  const own = fixtures.filter((f) => f._fixture.provider === 'coingecko');
  // a Promise, so that a malformed request or a missing fixture rejects instead of throwing
  const answer = <T>(pathOf: () => string, parse: (body: unknown) => T): Promise<Sourced<T>> =>
    new Promise((resolve) => {
      const path = pathOf();
      const f = findFixture(own, `GET ${path}`);
      if (f === undefined) throw new CoingeckoError(`no fixture for GET ${path}`);
      const meta = f._fixture;
      resolve({
        value: parse(f.body),
        provenance: {
          provider: 'coingecko',
          endpoint: path,
          fetchedAt: meta.recordedAt,
          mode: 'fixture',
          fixture: { origin: meta.origin, source: meta.source, label: fixtureLabel(meta) },
        },
        credit: COINGECKO_CREDIT,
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
  };
}
