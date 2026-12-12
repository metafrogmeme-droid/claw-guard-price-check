// The stock reference: Pyth's equity feeds from Hermes. The feed list is keyless; the price needs a Pyth API
// key (Hermes answers 401 without one since late 2026), sent as a Bearer token and never logged.
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadFixtures } from '../src/fixtures/envelope.js';
import {
  fixturePythSource,
  parseFeeds,
  parseLatest,
  PYTH_CREDIT,
  pythSource,
  usFeed,
} from '../src/reference/pyth.js';
import { HERMES_ROOT, PythError, pythFeedsPath, pythLatestPath } from '../src/reference/requests.js';

const DEMO = join(import.meta.dirname, '..', 'fixtures', 'demo');
const TSLA_US = '16dad506d7db8da01c87581c87ca897a012a153557d4d578c3b9c9e1bc0632f1';
const T0 = Date.parse('2026-12-12T17:00:00.000Z');
const KEY = ['a', 'pyth', 'stand', 'in'].join('-');

const FEEDS = [
  {
    id: TSLA_US,
    market_hours: { is_open: false, next_open: 1797258600, next_close: 1797282000 },
    attributes: { asset_type: 'Equity', symbol: 'Equity.US.TSLA/USD', display_symbol: 'TSLA' },
  },
  {
    id: 'e6da44bff5b8b06897a3739dd331b440d6662595bb862e37046892c568ae3fc0',
    attributes: { asset_type: 'Equity', symbol: 'Equity.Index.TSLA/USD' },
  },
  { id: 'not hex', attributes: { symbol: 'Equity.US.TSLA/USD' } },
];
const LATEST = {
  binary: { encoding: 'hex', data: ['00'] },
  parsed: [
    {
      id: TSLA_US,
      price: { price: '35148000', conf: '12000', expo: -5, publish_time: 1797094800 },
      ema_price: { price: '35100000', conf: '13000', expo: -5, publish_time: 1797094800 },
    },
  ],
};

describe('Pyth answers', () => {
  it('feeds: each equity feed with its symbol and market hours; the US feed of a ticker', () => {
    const feeds = parseFeeds(FEEDS);
    expect(feeds).toEqual([
      {
        id: TSLA_US,
        symbol: 'Equity.US.TSLA/USD',
        marketOpen: false,
        nextOpen: '2026-12-14T14:30:00.000Z',
        nextClose: '2026-12-14T21:00:00.000Z',
      },
      {
        id: 'e6da44bff5b8b06897a3739dd331b440d6662595bb862e37046892c568ae3fc0',
        symbol: 'Equity.Index.TSLA/USD',
        marketOpen: undefined,
        nextOpen: undefined,
        nextClose: undefined,
      },
    ]);
    expect(usFeed(feeds, 'tsla')?.id).toBe(TSLA_US);
    expect(usFeed(feeds, 'NFLX')).toBeUndefined();
    expect(() => parseFeeds({ data: [] })).toThrow(PythError);
  });

  it('latest: the price exactly, as a decimal string, with its confidence and publish time', () => {
    expect(parseLatest(LATEST, TSLA_US)).toEqual({
      feedId: TSLA_US,
      priceUsd: '351.48',
      confUsd: '0.12',
      publishedAt: '2026-12-12T17:00:00.000Z',
    });
    expect(
      parseLatest(
        { parsed: [{ ...LATEST.parsed[0], price: { price: '-5', conf: '1', expo: 0, publish_time: 1 } }] },
        TSLA_US,
      ),
    ).toMatchObject({ priceUsd: undefined });
    expect(
      parseLatest(
        { parsed: [{ ...LATEST.parsed[0], price: { price: '7', conf: '0', expo: 2, publish_time: 1 } }] },
        TSLA_US,
      ),
    ).toMatchObject({ priceUsd: '700', confUsd: '0' });
    for (const body of [null, {}, { parsed: [] }, { parsed: [{ id: 'other', price: {} }] }]) {
      expect(() => parseLatest(body, TSLA_US), JSON.stringify(body)).toThrow(PythError);
    }
    expect(() =>
      parseLatest(
        { parsed: [{ id: TSLA_US, price: { price: '1', conf: '1', expo: 'x', publish_time: 1 } }] },
        TSLA_US,
      ),
    ).toThrow(PythError);
  });
});

/** A fetch that answers by URL, noting each request's URL and headers. */
function fakeHermes(answers: Readonly<Record<string, { status?: number; body: unknown }>>) {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const fetchFn = (url: string, init: RequestInit): Promise<Response> => {
    requests.push({ url, headers: Object.fromEntries(new Headers(init.headers).entries()) });
    const a = answers[url] ?? { status: 404, body: { error: 'not found' } };
    return Promise.resolve(new Response(JSON.stringify(a.body), { status: a.status ?? 200 }));
  };
  return { requests, fetchFn };
}

describe('Pyth live source', () => {
  const feedsUrl = `${HERMES_ROOT}${pythFeedsPath('TSLA')}`;
  const latestUrl = `${HERMES_ROOT}${pythLatestPath(TSLA_US)}`;

  it('reads the feed list without a key, and the price with the key as a Bearer token', async () => {
    const h = fakeHermes({ [feedsUrl]: { body: FEEDS }, [latestUrl]: { body: LATEST } });
    const source = pythSource({ key: KEY, fetchFn: h.fetchFn, now: () => T0 });
    const feeds = await source.feeds('TSLA');
    expect(feeds.provenance).toEqual({
      provider: 'pyth',
      endpoint: pythFeedsPath('TSLA'),
      fetchedAt: '2026-12-12T17:00:00.000Z',
      mode: 'live',
    });
    expect(feeds.credit).toEqual(PYTH_CREDIT);
    expect((await source.latest(TSLA_US)).value.priceUsd).toBe('351.48');
    expect(h.requests).toEqual([
      { url: feedsUrl, headers: { accept: 'application/json' } },
      { url: latestUrl, headers: { accept: 'application/json', authorization: `Bearer ${KEY}` } },
    ]);
    // the feed list is kept an hour
    await source.feeds('TSLA');
    expect(h.requests).toHaveLength(2);
  });

  it('without a key, says the price needs one and sends nothing', async () => {
    const h = fakeHermes({});
    const source = pythSource({ key: undefined, fetchFn: h.fetchFn, now: () => T0 });
    await expect(source.latest(TSLA_US)).rejects.toThrow(
      /Pyth's price endpoints need an API key: set PYTH_API_KEY/,
    );
    expect(h.requests).toEqual([]);
  });

  it('turns a refusal, an error and a dropped connection into PythErrors, never quoting the key', async () => {
    const h = fakeHermes({
      [latestUrl]: { status: 401, body: 'unauthorized' },
      [feedsUrl]: { status: 503, body: {} },
    });
    const source = pythSource({ key: KEY, fetchFn: h.fetchFn, now: () => T0 });
    const refused = await source.latest(TSLA_US).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(PythError);
    expect((refused as Error).message).toMatch(/HTTP 401.*PYTH_API_KEY/);
    expect((refused as Error).message).not.toContain(KEY);
    await expect(source.feeds('TSLA')).rejects.toMatchObject({ status: 503 });
    const dropped = pythSource({ key: KEY, fetchFn: () => Promise.reject(new Error(`reset ${KEY}`)) });
    const e = await dropped.latest(TSLA_US).then(
      () => undefined,
      (x: unknown) => x as Error,
    );
    expect(e?.message).toMatch(/reset/);
    expect(e?.message).not.toContain(KEY);
    await expect(pythSource({ key: undefined }).feeds('TSLA')).rejects.toThrow(
      /network is disabled in tests/,
    );
  });
});

describe('Pyth fixture source', () => {
  it('answers the recorded feed list, labelled, and has no recorded price', async () => {
    const source = fixturePythSource(await loadFixtures(DEMO, 'pyth'));
    const feeds = await source.feeds('TSLA');
    expect(usFeed(feeds.value, 'TSLA')?.id).toBe(TSLA_US);
    expect(feeds.provenance.fixture?.label).toMatch(/^fixture: live recording from hermes\.pyth\.network/);
    expect(feeds.credit).toEqual(PYTH_CREDIT);
    await expect(source.latest(TSLA_US)).rejects.toThrow(
      /no Pyth price was recorded for this feed: Hermes needs an API key \(PYTH_API_KEY\)/,
    );
    await expect(source.latest('nothex')).rejects.toThrow(/not a Pyth price feed id/);
  });
});
