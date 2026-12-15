// The credits of an answer. Whenever a figure shows Coingecko data, the answer carries "Powered by Coingecko
// API", first. That holds too when the data was read from GeckoTerminal, which serves Coingecko's onchain
// data: the GeckoTerminal credit stays, after it. Jupiter, Pyth and the gate's own figures bring no Coingecko
// credit.
import { describe, expect, it } from 'vitest';

import { Report } from '../src/check/report.js';
import { PYTH_CREDIT } from '../src/reference/pyth.js';
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT, type Credit, type Sourced } from '../src/sourced.js';

function from(provider: string, credit?: Credit): Sourced<unknown> {
  const provenance = { provider, endpoint: '/x', fetchedAt: '2026-12-15T10:00:00.000Z', mode: 'live' };
  return (
    credit === undefined ? { value: 1, provenance } : { value: 1, provenance, credit }
  ) as Sourced<unknown>;
}

describe("an answer's credits", () => {
  it('GeckoTerminal data is Coingecko onchain data: the Coingecko credit first, the GeckoTerminal credit kept', () => {
    const r = new Report();
    r.sourced('quote', '1', from('jupiter'));
    r.sourced('price of the token bought', '1 USD', from('geckoterminal', GECKOTERMINAL_CREDIT));
    r.computed('price gap', '0.1 %', 'quote against the price', GECKOTERMINAL_CREDIT);
    expect(r.credits).toEqual([COINGECKO_CREDIT, GECKOTERMINAL_CREDIT]);
    expect(r.credits[0]).toEqual({
      text: 'Powered by Coingecko API',
      url: 'https://www.coingecko.com/en/api',
    });
  });

  it('the Coingecko credit comes first whatever the order of the figures, and once', () => {
    const r = new Report();
    r.sourced("Pyth's stock price", '1 USD', from('pyth', PYTH_CREDIT));
    r.sourced('holders', '10', from('geckoterminal', GECKOTERMINAL_CREDIT));
    r.sourced("Coingecko's market price", '1 USD', from('coingecko', COINGECKO_CREDIT));
    r.sourced('price', '1 USD', from('coingecko', COINGECKO_CREDIT));
    expect(r.credits).toEqual([COINGECKO_CREDIT, PYTH_CREDIT, GECKOTERMINAL_CREDIT]);
  });

  it('data from the Coingecko API alone: its credit, and no GeckoTerminal credit', () => {
    const r = new Report();
    r.sourced('price', '1 USD', from('coingecko', COINGECKO_CREDIT));
    expect(r.credits).toEqual([COINGECKO_CREDIT]);
  });

  it('Jupiter, Pyth and the gate itself bring no Coingecko credit', () => {
    const r = new Report();
    r.sourced('quote', '1', from('jupiter'));
    r.own('quote age', '0 s', 'the clock of this check');
    expect(r.credits).toEqual([]);
    r.sourced("Pyth's stock price", '1 USD', from('pyth', PYTH_CREDIT));
    r.computed('trade size', '1 USD', 'amount times price', undefined);
    expect(r.credits).toEqual([PYTH_CREDIT]);
  });

  it('each figure keeps the credit of the service that answered', () => {
    const r = new Report();
    r.sourced('holders', '10', from('geckoterminal', GECKOTERMINAL_CREDIT));
    expect(r.figures[0]?.credit).toEqual(GECKOTERMINAL_CREDIT);
  });
});
