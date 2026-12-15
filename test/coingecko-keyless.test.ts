// Live mode without a Coingecko key. Coingecko's keyless root refuses its /onchain endpoints (HTTP 401, checked
// 12 Dec 2026), so the onchain requests go to GeckoTerminal's public API, Coingecko's onchain data without a
// key, and are credited to GeckoTerminal as Coingecko's attribution guide asks. The stock list, the stocks and
// the coin entries stay on Coingecko's keyless root. Both keyless services are shared per IP, so the client
// backs off: on a 429 or a full window it waits and tries again a few times, within a bounded wait.
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { coingeckoClient, coingeckoConfig, MAX_BACKOFF_WAIT_MS } from '../src/coingecko/client.js';
import { fixtureCoingeckoSource } from '../src/coingecko/fixture-source.js';
import {
  coinPath,
  GECKOTERMINAL_ROOT,
  geckoterminalPath,
  STOCKS_PATH,
  tokenInfoPath,
  tokensPath,
} from '../src/coingecko/requests.js';
import { loadFixtures } from '../src/fixtures/envelope.js';
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT } from '../src/sourced.js';

const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const PUBLIC_ROOT = 'https://api.coingecko.com/api/v3';
const T0 = Date.parse('2026-12-12T17:00:00.000Z');

const MULTI = {
  data: [
    {
      id: `solana_${TSLAX}`,
      type: 'token',
      attributes: { address: TSLAX, symbol: 'TSLAx', name: 'Tesla xStock', decimals: 8, price_usd: '351.69' },
      relationships: { top_pools: { data: [] } },
    },
  ],
};
const INFO = {
  data: {
    id: `solana_${TSLAX}`,
    type: 'token',
    attributes: { address: TSLAX, symbol: 'TSLAx', name: 'Tesla xStock', mint_authority: 'yes' },
  },
};

interface Answer {
  readonly status?: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A clock that sleeping moves, a fetch that answers by full URL in turn, and what was asked and waited. */
function harness(answers: Readonly<Record<string, Answer[]>>) {
  let t = T0;
  const urls: string[] = [];
  const headers: Record<string, string>[] = [];
  const slept: number[] = [];
  const fetchFn = (url: string, init: RequestInit): Promise<Response> => {
    urls.push(url);
    headers.push(Object.fromEntries(new Headers(init.headers).entries()));
    const a = answers[url]?.shift() ?? { status: 404, body: { error: 'Not Found' } };
    return Promise.resolve(
      new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: a.headers ?? {} }),
    );
  };
  const sleep = (ms: number): Promise<void> => {
    slept.push(ms);
    t += ms;
    return Promise.resolve();
  };
  return { urls, headers, slept, fetchFn, sleep, now: () => t, advance: (ms: number) => (t += ms) };
}

describe('keyless config', () => {
  it('without a key: the public Coingecko root, GeckoTerminal for onchain data, low limits and backoff', () => {
    for (const env of [
      {},
      { COINGECKO_API_KEY: ' ' },
      { COINGECKO_API_PLAN: 'demo' },
      { COINGECKO_DEMO_API_KEY: '', COINGECKO_API_KEY: '' },
    ]) {
      expect(coingeckoConfig(env), JSON.stringify(env)).toEqual({
        plan: 'public',
        key: undefined,
        keyEnv: undefined,
        root: PUBLIC_ROOT,
        keyHeader: undefined,
        callsPerMinute: 5,
        onchain: { provider: 'geckoterminal', root: GECKOTERMINAL_ROOT, callsPerMinute: 10 },
        backoff: true,
      });
    }
  });

  it('with a key: onchain data from the same Coingecko root, no backoff', () => {
    const key = ['a', 'stand', 'in', 'key'].join('-');
    expect(coingeckoConfig({ COINGECKO_API_KEY: key })).toMatchObject({
      plan: 'demo',
      onchain: { provider: 'coingecko', root: PUBLIC_ROOT, callsPerMinute: 90 },
      backoff: false,
    });
    expect(coingeckoConfig({ COINGECKO_API_KEY: key, COINGECKO_API_PLAN: 'pro' })).toMatchObject({
      plan: 'pro',
      onchain: { provider: 'coingecko', root: 'https://pro-api.coingecko.com/api/v3', callsPerMinute: 450 },
    });
  });
});

describe('keyless client', () => {
  const config = coingeckoConfig({});

  it('asks GeckoTerminal for onchain data with no key header, labelled and credited as GeckoTerminal', async () => {
    const multiUrl = `${GECKOTERMINAL_ROOT}${geckoterminalPath(tokensPath('solana', [TSLAX, USDC]))}`;
    const infoUrl = `${GECKOTERMINAL_ROOT}${geckoterminalPath(tokenInfoPath('solana', TSLAX))}`;
    const h = harness({ [multiUrl]: [{ body: MULTI }], [infoUrl]: [{ body: INFO }] });
    const client = coingeckoClient({ config, fetchFn: h.fetchFn, now: h.now, sleep: h.sleep });
    const tokens = await client.tokens('solana', [TSLAX, USDC]);
    expect(tokens.value.map((t) => t.symbol)).toEqual(['TSLAx']);
    expect(tokens.provenance).toEqual({
      provider: 'geckoterminal',
      endpoint: `/networks/solana/tokens/multi/${TSLAX},${USDC}?include=top_pools`,
      fetchedAt: '2026-12-12T17:00:00.000Z',
      mode: 'live',
    });
    expect(tokens.credit).toEqual(GECKOTERMINAL_CREDIT);
    expect((await client.tokenInfo('solana', TSLAX)).provenance.provider).toBe('geckoterminal');
    expect(h.urls).toEqual([multiUrl, infoUrl]);
    expect(h.headers).toEqual([{ accept: 'application/json' }, { accept: 'application/json' }]);
    expect(GECKOTERMINAL_CREDIT).toEqual({
      text: 'On-chain data provided by GeckoTerminal',
      url: 'https://www.geckoterminal.com',
    });
  });

  it('asks the public Coingecko root for stocks and coins, credited to Coingecko', async () => {
    const coin = `${PUBLIC_ROOT}${coinPath('tesla-xstock')}`;
    const stocks = `${PUBLIC_ROOT}${STOCKS_PATH}`;
    const h = harness({
      [coin]: [
        { body: { id: 'tesla-xstock', symbol: 'tslax', name: 'Tesla xStock', platforms: { solana: TSLAX } } },
      ],
      [stocks]: [{ body: [{ id: 'tesla', symbol: 'tsla', name: 'Tesla', asset_type: 'stock' }] }],
    });
    const client = coingeckoClient({ config, fetchFn: h.fetchFn, now: h.now, sleep: h.sleep });
    const got = await client.coin('tesla-xstock');
    expect(got.value.solana?.mint).toBe(TSLAX);
    expect(got.provenance).toMatchObject({ provider: 'coingecko', endpoint: coinPath('tesla-xstock') });
    expect(got.credit).toEqual(COINGECKO_CREDIT);
    expect((await client.stocks()).value).toEqual([{ id: 'tesla', symbol: 'tsla', name: 'Tesla' }]);
    expect(h.urls).toEqual([coin, stocks]);
  });

  it('on a 429 waits as Retry-After says and tries again', async () => {
    const stocks = `${PUBLIC_ROOT}${STOCKS_PATH}`;
    const h = harness({
      [stocks]: [{ status: 429, headers: { 'retry-after': '7' } }, { body: [] }],
    });
    const client = coingeckoClient({ config, fetchFn: h.fetchFn, now: h.now, sleep: h.sleep });
    const got = await client.stocks();
    expect(got.value).toEqual([]);
    expect(got.provenance.fetchedAt).toBe('2026-12-12T17:00:07.000Z');
    expect(h.slept).toEqual([7_000]);
    expect(h.urls).toEqual([stocks, stocks]);
  });

  it('without Retry-After waits 2, 4 and 8 seconds, then gives up with the 429', async () => {
    const stocks = `${PUBLIC_ROOT}${STOCKS_PATH}`;
    const h = harness({ [stocks]: [{ status: 429 }, { status: 429 }, { status: 429 }, { status: 429 }] });
    const client = coingeckoClient({ config, fetchFn: h.fetchFn, now: h.now, sleep: h.sleep });
    await expect(client.stocks()).rejects.toMatchObject({ name: 'CoingeckoError', status: 429 });
    expect(h.slept).toEqual([2_000, 4_000, 8_000]);
    expect(h.urls).toHaveLength(4);
  });

  it('does not wait longer than the bound: a long Retry-After fails at once', async () => {
    const stocks = `${PUBLIC_ROOT}${STOCKS_PATH}`;
    const h = harness({
      [stocks]: [{ status: 429, headers: { 'retry-after': String(MAX_BACKOFF_WAIT_MS / 1000 + 1) } }],
    });
    const client = coingeckoClient({ config, fetchFn: h.fetchFn, now: h.now, sleep: h.sleep });
    await expect(client.stocks()).rejects.toMatchObject({
      status: 429,
      retryAfterSec: MAX_BACKOFF_WAIT_MS / 1000 + 1,
    });
    expect(h.slept).toEqual([]);
    expect(MAX_BACKOFF_WAIT_MS).toBe(30_000);
  });

  it('with its own window full, waits until a call fits instead of failing, and never sends over the limit', async () => {
    const h = harness({});
    const client = coingeckoClient({
      config: { ...config, callsPerMinute: 1 },
      fetchFn: h.fetchFn,
      now: h.now,
      sleep: h.sleep,
      ttlMs: { coin: 0 },
    });
    await expect(client.coin('tesla-xstock')).rejects.toMatchObject({ status: 404 });
    h.advance(45_000);
    await expect(client.coin('tesla-xstock')).rejects.toMatchObject({ status: 404 });
    expect(h.slept).toEqual([15_000]);
    expect(h.urls).toHaveLength(2);
  });

  it('keeps one window per service: GeckoTerminal calls do not use up the Coingecko minute', async () => {
    const h = harness({});
    const client = coingeckoClient({
      config: { ...config, callsPerMinute: 1, onchain: { ...config.onchain, callsPerMinute: 1 } },
      fetchFn: h.fetchFn,
      now: h.now,
      sleep: h.sleep,
    });
    await expect(client.coin('tesla-xstock')).rejects.toMatchObject({ status: 404 });
    await expect(client.tokenInfo('solana', TSLAX)).rejects.toMatchObject({ status: 404 });
    expect(h.slept).toEqual([]);
  });

  it('with a key, keeps the M1 behaviour: no wait, no second try', async () => {
    const key = ['a', 'stand', 'in', 'key'].join('-');
    const keyed = coingeckoConfig({ COINGECKO_API_KEY: key });
    const stocks = `${PUBLIC_ROOT}${STOCKS_PATH}`;
    const h = harness({ [stocks]: [{ status: 429, headers: { 'retry-after': '3' } }] });
    const client = coingeckoClient({ config: keyed, fetchFn: h.fetchFn, now: h.now, sleep: h.sleep });
    await expect(client.stocks()).rejects.toMatchObject({ status: 429, retryAfterSec: 3 });
    expect(h.slept).toEqual([]);
    expect(h.headers[0]?.['x-cg-demo-api-key']).toBe(key);
  });
});

describe("a token's pools", () => {
  const POOLS = {
    data: [
      {
        id: 'solana_p',
        type: 'pool',
        attributes: { address: USDC, name: 'TSLAx / USDC', transactions: { h1: { buys: 1, sells: 0 } } },
      },
    ],
  };

  it('keyless: from GeckoTerminal, kept 30 s, credited to GeckoTerminal', async () => {
    const url = `${GECKOTERMINAL_ROOT}/networks/solana/tokens/${TSLAX}/pools`;
    const h = harness({ [url]: [{ body: POOLS }, { body: POOLS }] });
    const client = coingeckoClient({
      config: coingeckoConfig({}),
      fetchFn: h.fetchFn,
      now: h.now,
      sleep: h.sleep,
    });
    const got = await client.pools('solana', TSLAX);
    expect(got.value[0]?.trades).toEqual([{ minutes: 60, count: 1 }]);
    expect(got.provenance).toMatchObject({
      provider: 'geckoterminal',
      endpoint: `/networks/solana/tokens/${TSLAX}/pools`,
    });
    expect(got.credit).toEqual(GECKOTERMINAL_CREDIT);
    h.advance(29_999);
    expect((await client.pools('solana', TSLAX)).provenance.mode).toBe('cache');
    h.advance(1);
    expect((await client.pools('solana', TSLAX)).provenance.mode).toBe('live');
    expect(h.urls).toEqual([url, url]);
  });

  it('with a key: from the Coingecko onchain API', async () => {
    const keyed = coingeckoConfig({ COINGECKO_API_KEY: ['a', 'stand', 'in', 'key'].join('-') });
    const url = `${PUBLIC_ROOT}/onchain/networks/solana/tokens/${TSLAX}/pools`;
    const h = harness({ [url]: [{ body: POOLS }] });
    const got = await coingeckoClient({ config: keyed, fetchFn: h.fetchFn, now: h.now }).pools(
      'solana',
      TSLAX,
    );
    expect(got.credit).toEqual(COINGECKO_CREDIT);
  });
});

describe('fixture source with GeckoTerminal recordings', () => {
  it('answers an onchain request from a GeckoTerminal fixture, labelled and credited as GeckoTerminal', async () => {
    const demo = join(import.meta.dirname, '..', 'fixtures', 'demo');
    const fixtures = [
      ...(await loadFixtures(demo, 'coingecko')),
      ...(await loadFixtures(demo, 'geckoterminal')),
    ];
    const source = fixtureCoingeckoSource(fixtures);
    const got = await source.tokens('solana', [TSLAX, USDC]);
    expect(got.value.map((t) => t.symbol)).toEqual(['TSLAx', 'USDC']);
    expect(got.provenance).toMatchObject({
      provider: 'geckoterminal',
      endpoint: geckoterminalPath(tokensPath('solana', [TSLAX, USDC])),
      mode: 'fixture',
      fixture: { origin: 'live-recording', source: GECKOTERMINAL_ROOT },
    });
    expect(got.provenance.fixture?.label).toMatch(
      /^fixture: live recording from api\.geckoterminal\.com, 2026-12-1\d$/,
    );
    expect(got.credit).toEqual(GECKOTERMINAL_CREDIT);
    expect((await source.coin('tesla-xstock')).credit).toEqual(COINGECKO_CREDIT);
    await expect(source.pools('solana', TSLAX)).rejects.toThrow(
      /no fixture for GET \/onchain\/networks\/solana\/tokens\/.+\/pools/,
    );
  });
});
