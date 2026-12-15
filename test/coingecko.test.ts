// The Coingecko client: request lines, parsers, the live client against a fake API, and the fixture source.
// No key and no network: answers come from the recorded fixtures, read straight from disk.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { coingeckoClient, coingeckoConfig, DEFAULT_TTL_MS } from '../src/coingecko/client.js';
import { fixtureCoingeckoSource } from '../src/coingecko/fixture-source.js';
import { parsePools, parseRwa, parseTokenInfo, parseTokensMulti } from '../src/coingecko/parse.js';
import {
  MAX_TOKENS_PER_CALL,
  poolsPath,
  rwaPath,
  tokenInfoPath,
  tokensPath,
} from '../src/coingecko/requests.js';
import { CoingeckoError, type Network } from '../src/coingecko/types.js';
import { loadFixtures, parseFixture, type Fixture } from '../src/fixtures/envelope.js';
import { COINGECKO_CREDIT } from '../src/sourced.js';
import { b58, key } from './fixtures/solana/wire.js';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const read = (file: string): { _fixture: { request: string }; body: unknown } =>
  JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as { _fixture: { request: string }; body: unknown };
const MULTI = read('coingecko/tokens-multi.example.json');
const INFO = read('coingecko/token-info.example.json');
const RWA = read('coingecko/rwa.example.json');
const path = (f: { _fixture: { request: string } }): string => f._fixture.request.replace(/^GET /, '');

const WOJAK = '8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump';
const SORACAT = '2g4LS3y2myPe6vj9wTvoBE1wKqxvhnZPoZA9QU9upump';
/** A stand-in key value, made at run time. */
const KEY = ['test', 'value', 'of', 'a', 'key'].join('-');
const T0 = Date.parse('2026-12-06T14:00:00.000Z');

interface Answer {
  readonly status?: number;
  readonly body?: unknown;
  readonly text?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A fake Coingecko API: answers each path from a table (404 otherwise) and records every request. */
function fakeApi(answers: Readonly<Record<string, Answer | Answer[]>>) {
  const requests: { url: string; method: string; headers: Record<string, string> }[] = [];
  const fetchFn = (url: string, init: RequestInit): Promise<Response> => {
    requests.push({
      url,
      method: init.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init.headers).entries()),
    });
    const entry = answers[url.replace(/^https:\/\/[a-z.-]+\/api\/v3/, '')];
    const a = Array.isArray(entry) ? (entry.shift() ?? {}) : entry;
    if (a === undefined) return Promise.resolve(new Response('{"error":"Not Found"}', { status: 404 }));
    const text = a.text ?? JSON.stringify(a.body);
    return Promise.resolve(new Response(text, { status: a.status ?? 200, headers: a.headers ?? {} }));
  };
  return { requests, fetchFn };
}

describe('Coingecko request lines', () => {
  it('ask for both mints with their top pools in one call, for token info, and for an RWA with its tokens', () => {
    expect(tokensPath('solana', [WOJAK, SORACAT])).toBe(
      `/onchain/networks/solana/tokens/multi/${WOJAK},${SORACAT}?include=top_pools`,
    );
    expect(tokensPath('solana', [WOJAK, SORACAT])).toBe(path(MULTI));
    expect(tokenInfoPath('solana', WOJAK)).toBe(path(INFO));
    expect(rwaPath('gold')).toBe(path(RWA));
    expect(rwaPath('tesla-xstock')).toBe('/rwas/tesla-xstock?tokens=true&tokenized_market_data=true');
  });

  it('refuse an address that is not a Solana key, a repeated one, none, or more than 30', () => {
    const many = (n: number): string[] => Array.from({ length: n }, (_, i) => b58(key(`token-${String(i)}`)));
    expect(tokensPath('solana', many(MAX_TOKENS_PER_CALL))).toMatch(
      /^\/onchain\/networks\/solana\/tokens\/multi\//,
    );
    for (const bad of [
      [],
      ['nope'],
      [WOJAK, WOJAK],
      many(MAX_TOKENS_PER_CALL + 1),
      [`${WOJAK}/x`],
      [`${WOJAK}?a=1`],
    ])
      expect(() => tokensPath('solana', bad), bad.join(',')).toThrow(CoingeckoError);
    expect(() => tokensPath('ethereum' as Network, [WOJAK])).toThrow(CoingeckoError);
    expect(() => tokenInfoPath('solana', 'nope')).toThrow(CoingeckoError);
    for (const bad of ['', 'Gold', 'gold/x', 'gold?x=1', '-gold', 'a'.repeat(101)])
      expect(() => rwaPath(bad), bad).toThrow(CoingeckoError);
  });
});

describe('Coingecko parsers', () => {
  it('read price, decimals, liquidity, last trade and top pools from tokens/multi', () => {
    expect(parseTokensMulti(MULTI.body, 'solana')).toEqual([
      {
        network: 'solana',
        address: WOJAK,
        symbol: 'WOJAK',
        name: 'Wojak',
        decimals: 6,
        priceUsd: '0.002084321639',
        reserveUsd: '327436.129455492952500291981212035111416063520235345591137965837590196823952',
        volume24hUsd: '228371.445386436',
        marketCapUsd: '2084001.07563142',
        lastTradeAt: '2026-09-30T01:22:46.000Z',
        coingeckoCoinId: 'wojak-4',
        topPools: [
          {
            address: 'FDrY5i5kuadZ1ik8gPS26qjj9Rw9mpufXMegGC2HNSP7',
            name: 'WOJAK / SOL',
            dex: 'pumpswap',
            reserveUsd: '376118.441',
            createdAt: '2025-11-03T20:41:29Z',
            trades: [
              { minutes: 5, count: 1 },
              { minutes: 15, count: 2 },
              { minutes: 30, count: 3 },
              { minutes: 60, count: 13 },
              { minutes: 360, count: 186 },
              { minutes: 1440, count: 1466 },
            ],
          },
        ],
      },
      {
        network: 'solana',
        address: SORACAT,
        symbol: 'SORACAT',
        name: 'SORACAT',
        decimals: 6,
        priceUsd: '0.000006746080385',
        reserveUsd: '5234.61248798976042147487629165',
        volume24hUsd: '0.0',
        marketCapUsd: undefined,
        lastTradeAt: '2025-10-03T14:42:42.000Z',
        coingeckoCoinId: undefined,
        topPools: [
          {
            address: '7Dyotb31T3wmXzCkVvTERDDz2jvfTCCPmqQJxHHhCXyf',
            name: 'SORACAT / SOL',
            dex: 'pump-fun',
            reserveUsd: '5361.0996',
            createdAt: '2025-10-03T14:42:39Z',
            trades: [5, 15, 30, 60, 360, 1440].map((minutes) => ({ minutes, count: 0 })),
          },
        ],
      },
    ]);
  });

  it('keep money as decimal strings, and leave a figure they cannot read undefined', () => {
    const token = (attributes: Readonly<Record<string, unknown>>): unknown => ({
      data: [
        {
          id: `solana_${WOJAK}`,
          type: 'token',
          attributes: { address: WOJAK, name: 'W', symbol: 'W', decimals: 6, ...attributes },
        },
      ],
    });
    const [odd] = parseTokensMulti(
      token({
        price_usd: '-1',
        total_reserve_in_usd: 'NaN',
        volume_usd: { h24: 'lots' },
        market_cap_usd: '1e3',
        last_trade_timestamp: 'soon',
      }),
      'solana',
    );
    expect(odd).toMatchObject({
      priceUsd: undefined,
      reserveUsd: undefined,
      volume24hUsd: undefined,
      marketCapUsd: undefined,
      lastTradeAt: undefined,
      topPools: [],
    });
    const [numbers] = parseTokensMulti(
      token({ volume_usd: { h24: 5 }, last_trade_timestamp: 1790731366 }),
      'solana',
    );
    expect(numbers).toMatchObject({
      volume24hUsd: '5',
      lastTradeAt: '2026-09-30T01:22:46.000Z',
      priceUsd: undefined,
    });
  });

  it('count buys and sells per window, and skip a window they cannot read', () => {
    const pool = (transactions: unknown): unknown => ({
      data: [
        {
          id: `solana_${WOJAK}`,
          type: 'token',
          attributes: { address: WOJAK, name: 'W', symbol: 'W', decimals: 6 },
          relationships: { top_pools: { data: [{ id: 'solana_p' }] } },
        },
      ],
      included: [{ id: 'solana_p', type: 'pool', attributes: { address: SORACAT, transactions } }],
    });
    const trades = (transactions: unknown): unknown =>
      parseTokensMulti(pool(transactions), 'solana')[0]?.topPools[0]?.trades;
    expect(
      trades({
        h24: { buys: 2, sells: 3 },
        m5: { buys: 1 },
        m15: { buys: -1, sells: 0 },
        m30: { buys: 1.5, sells: 0 },
        h1: 'many',
        d7: { buys: 9, sells: 9 },
      }),
    ).toEqual([
      { minutes: 5, count: 1 },
      { minutes: 1440, count: 5 },
    ]);
    expect(trades(undefined)).toEqual([]);
  });

  it("read a token's pools list, and refuse one that is not a list of pools", () => {
    const answer = {
      data: [
        {
          id: 'solana_p',
          type: 'pool',
          attributes: {
            address: SORACAT,
            name: 'W / SOL',
            reserve_in_usd: '12.5',
            pool_created_at: '2026-01-01T00:00:00Z',
            transactions: { m5: { buys: 0, sells: 0 }, h1: { buys: 1, sells: 1 } },
          },
          relationships: { dex: { data: { id: 'raydium', type: 'dex' } } },
        },
        { id: 'solana_q', type: 'token', attributes: { address: WOJAK } },
      ],
    };
    expect(parsePools(answer)).toEqual([
      {
        address: SORACAT,
        name: 'W / SOL',
        dex: 'raydium',
        reserveUsd: '12.5',
        createdAt: '2026-01-01T00:00:00Z',
        trades: [
          { minutes: 5, count: 0 },
          { minutes: 60, count: 2 },
        ],
      },
    ]);
    for (const body of [null, {}, { data: {} }]) expect(() => parsePools(body)).toThrow(CoingeckoError);
    expect(poolsPath('solana', WOJAK)).toBe(`/onchain/networks/solana/tokens/${WOJAK}/pools`);
    expect(() => poolsPath('solana', 'nope')).toThrow(CoingeckoError);
  });

  it('refuse a tokens/multi answer without a data list, or with a token they cannot place', () => {
    const item = (id: string, attributes: Readonly<Record<string, unknown>>): unknown => ({
      data: [{ id, type: 'token', attributes }],
    });
    const bad: unknown[] = [
      null,
      {},
      { data: {} },
      { data: [null] },
      item(`solana_${WOJAK}`, { address: WOJAK }),
      item(`solana_${WOJAK}`, { address: WOJAK, decimals: -1 }),
      item(`solana_${WOJAK}`, { address: WOJAK, decimals: 1.5 }),
      item(`solana_${WOJAK}`, { decimals: 6 }),
      item('solana_nope', { address: 'nope', decimals: 6 }),
      item(`eth_${WOJAK}`, { address: WOJAK, decimals: 6 }),
    ];
    for (const body of bad)
      expect(() => parseTokensMulti(body, 'solana'), JSON.stringify(body)).toThrow(CoingeckoError);
    expect(parseTokensMulti({ data: [] }, 'solana')).toEqual([]);
  });

  it('read holders and security flags from token info', () => {
    expect(parseTokenInfo(INFO.body, 'solana')).toEqual({
      network: 'solana',
      address: WOJAK,
      symbol: 'WOJAK',
      name: 'Wojak',
      holders: { count: 19901, top10Pct: '32.9547', updatedAt: '2026-09-29T03:08:40Z' },
      mintAuthority: 'no',
      freezeAuthority: 'no',
      honeypot: 'unknown',
      gtScore: 72.74778837438193,
    });
  });

  it('read a flag they do not know as unknown, and a honeypot boolean as yes or no', () => {
    const info = (attributes: Readonly<Record<string, unknown>>): unknown => ({
      data: {
        id: `solana_${WOJAK}`,
        type: 'token',
        attributes: { address: WOJAK, name: 'W', symbol: 'W', ...attributes },
      },
    });
    expect(
      parseTokenInfo(info({ mint_authority: 'yes', freeze_authority: null, is_honeypot: true }), 'solana'),
    ).toMatchObject({
      mintAuthority: 'yes',
      freezeAuthority: 'unknown',
      honeypot: 'yes',
      holders: { count: undefined, top10Pct: undefined, updatedAt: undefined },
      gtScore: undefined,
    });
    expect(
      parseTokenInfo(info({ mint_authority: 'maybe', freeze_authority: 'no', is_honeypot: false }), 'solana'),
    ).toMatchObject({
      mintAuthority: 'unknown',
      freezeAuthority: 'no',
      honeypot: 'no',
    });
  });

  it('refuse an answer that is not token info for a Solana token', () => {
    const bad: unknown[] = [
      null,
      [],
      { data: [] },
      { data: { attributes: {} } },
      { data: { id: `eth_${WOJAK}`, attributes: { address: WOJAK } } },
      { data: { id: 'solana_nope', attributes: { address: 'nope' } } },
    ];
    for (const body of bad)
      expect(() => parseTokenInfo(body, 'solana'), JSON.stringify(body)).toThrow(CoingeckoError);
  });

  it('read a real-world asset with its tokens and market price', () => {
    expect(parseRwa(RWA.body)).toEqual({
      id: 'gold',
      symbol: 'xau',
      name: 'Gold',
      assetType: 'commodity',
      tokens: [
        {
          id: 'tether-gold',
          symbol: 'xaut',
          name: 'Tether Gold',
          platforms: { ethereum: '0x68749665ff8d2d112fa859aa293f07a622782f38' },
          issuer: 'Tether',
        },
        {
          id: 'pax-gold',
          symbol: 'paxg',
          name: 'PAX Gold',
          platforms: { ethereum: '0x45804880de22913dafe09f4980848ece6ecbaf78' },
          issuer: 'Paxos Global',
        },
      ],
      marketPriceUsd: '4325.388412841455',
      updatedAt: '2026-09-16T06:49:00Z',
    });
    for (const body of [null, {}, { id: '' }, { id: 'gold', tokens: {} }])
      expect(() => parseRwa(body), JSON.stringify(body)).toThrow(CoingeckoError);
  });
});

describe('Coingecko client', () => {
  const PRO = coingeckoConfig({ COINGECKO_API_PLAN: 'pro', COINGECKO_API_KEY: KEY });
  const DEMO = coingeckoConfig({ COINGECKO_API_KEY: KEY });

  it('picks the root and key header from the plan, and keeps under the plan limit', () => {
    expect(DEMO).toEqual({
      plan: 'demo',
      key: KEY,
      keyEnv: 'COINGECKO_API_KEY',
      root: 'https://api.coingecko.com/api/v3',
      keyHeader: 'x-cg-demo-api-key',
      callsPerMinute: 90,
      onchain: { provider: 'coingecko', root: 'https://api.coingecko.com/api/v3', callsPerMinute: 90 },
      backoff: false,
    });
    expect(PRO).toEqual({
      plan: 'pro',
      key: KEY,
      keyEnv: 'COINGECKO_API_KEY',
      root: 'https://pro-api.coingecko.com/api/v3',
      keyHeader: 'x-cg-pro-api-key',
      callsPerMinute: 450,
      onchain: { provider: 'coingecko', root: 'https://pro-api.coingecko.com/api/v3', callsPerMinute: 450 },
      backoff: false,
    });
    expect(coingeckoConfig({ COINGECKO_API_PLAN: '', COINGECKO_API_KEY: ` ${KEY} ` })).toMatchObject({
      plan: 'demo',
      key: KEY,
    });
    expect(coingeckoConfig({ COINGECKO_API_KEY: '' }).key).toBeUndefined();
    expect(() => coingeckoConfig({ COINGECKO_API_PLAN: 'analyst' })).toThrow(/COINGECKO_API_PLAN/);
  });

  it('sends a read-only GET with the key in its header only, and credits Coingecko', async () => {
    const api = fakeApi({ [path(MULTI)]: { body: MULTI.body } });
    const client = coingeckoClient({ config: PRO, fetchFn: api.fetchFn, now: () => T0 });
    const got = await client.tokens('solana', [WOJAK, SORACAT]);
    expect(got.value.map((t) => t.symbol)).toEqual(['WOJAK', 'SORACAT']);
    expect(got.provenance).toEqual({
      provider: 'coingecko',
      endpoint: path(MULTI),
      fetchedAt: '2026-12-06T14:00:00.000Z',
      mode: 'live',
    });
    expect(got.credit).toEqual(COINGECKO_CREDIT);
    expect(api.requests).toEqual([
      {
        url: `https://pro-api.coingecko.com/api/v3${path(MULTI)}`,
        method: 'GET',
        headers: { accept: 'application/json', 'x-cg-pro-api-key': KEY },
      },
    ]);
  });

  it('sends a demo key in the demo header, to the demo root', async () => {
    const api = fakeApi({ [path(INFO)]: { body: INFO.body } });
    const got = await coingeckoClient({ config: DEMO, fetchFn: api.fetchFn }).tokenInfo('solana', WOJAK);
    expect(got.value.holders.count).toBe(19901);
    expect(api.requests).toEqual([
      {
        url: `https://api.coingecko.com/api/v3${path(INFO)}`,
        method: 'GET',
        headers: { accept: 'application/json', 'x-cg-demo-api-key': KEY },
      },
    ]);
  });

  it('answers from its cache within the lifetime, labelled cache with the first fetch time', async () => {
    let t = T0;
    const api = fakeApi({ [path(INFO)]: { body: INFO.body }, [path(RWA)]: { body: RWA.body } });
    const client = coingeckoClient({ config: DEMO, fetchFn: api.fetchFn, now: () => t });
    await client.tokenInfo('solana', WOJAK);
    t += DEFAULT_TTL_MS.tokenInfo - 1;
    const cached = await client.tokenInfo('solana', WOJAK);
    expect(cached.provenance).toMatchObject({ mode: 'cache', fetchedAt: '2026-12-06T14:00:00.000Z' });
    expect(cached.credit).toEqual(COINGECKO_CREDIT);
    expect(api.requests).toHaveLength(1);
    t += 1;
    expect((await client.tokenInfo('solana', WOJAK)).provenance.mode).toBe('live');
    expect(api.requests).toHaveLength(2);
    await client.rwa('gold');
    t += DEFAULT_TTL_MS.rwa;
    expect((await client.rwa('gold')).provenance.mode).toBe('live');
    expect(DEFAULT_TTL_MS).toEqual({
      tokens: 30_000,
      tokenInfo: 600_000,
      rwa: 60_000,
      coin: 21_600_000,
      pools: 30_000,
    });
  });

  it('takes other lifetimes, and does not keep an error', async () => {
    const api = fakeApi({
      [path(MULTI)]: [{ status: 500, text: 'busy' }, { body: MULTI.body }, { body: MULTI.body }],
    });
    const client = coingeckoClient({
      config: DEMO,
      fetchFn: api.fetchFn,
      now: () => T0,
      ttlMs: { tokens: 0 },
    });
    await expect(client.tokens('solana', [WOJAK, SORACAT])).rejects.toMatchObject({ status: 500 });
    expect((await client.tokens('solana', [WOJAK, SORACAT])).provenance.mode).toBe('live');
    expect((await client.tokens('solana', [WOJAK, SORACAT])).provenance.mode).toBe('live');
    expect(api.requests).toHaveLength(3);
  });

  it('stops itself before the plan limit: with the minute full, it sends nothing and says when to try again', async () => {
    let t = T0;
    const api = fakeApi({ [path(MULTI)]: { status: 404, text: '{}' } });
    const client = coingeckoClient({
      config: { ...DEMO, callsPerMinute: 2 },
      fetchFn: api.fetchFn,
      now: () => t,
    });
    const ask = (): Promise<unknown> => client.tokens('solana', [WOJAK, SORACAT]);
    await expect(ask()).rejects.toMatchObject({ status: 404 });
    t += 20_000;
    await expect(ask()).rejects.toMatchObject({ status: 404 });
    t += 10_000;
    await expect(ask()).rejects.toMatchObject({
      name: 'CoingeckoError',
      status: undefined,
      retryAfterSec: 30,
    });
    expect(api.requests).toHaveLength(2);
    t += 30_000;
    await expect(ask()).rejects.toMatchObject({ status: 404 });
    expect(api.requests).toHaveLength(3);
  });

  it('on a 429 reads Retry-After and does not retry', async () => {
    const api = fakeApi({
      [path(MULTI)]: {
        status: 429,
        headers: { 'retry-after': '17' },
        body: { status: { error_code: 429, error_message: 'Rate limit exceeded' } },
      },
    });
    const client = coingeckoClient({ config: DEMO, fetchFn: api.fetchFn });
    await expect(client.tokens('solana', [WOJAK, SORACAT])).rejects.toMatchObject({
      name: 'CoingeckoError',
      status: 429,
      retryAfterSec: 17,
    });
    expect(api.requests).toHaveLength(1);
  });

  it('explains key and plan errors in plain words, and never quotes the key', async () => {
    const cases: [number, RegExp][] = [
      [10002, /API key/],
      [10005, /paid plan/],
      [10010, /COINGECKO_API_PLAN to pro/],
      [10011, /COINGECKO_API_PLAN to demo/],
    ];
    for (const [code, words] of cases) {
      const api = fakeApi({
        [path(INFO)]: { status: 401, body: { status: { error_code: code, error_message: 'x' } } },
      });
      const error = await coingeckoClient({ config: PRO, fetchFn: api.fetchFn })
        .tokenInfo('solana', WOJAK)
        .then(
          () => undefined,
          (e: unknown) => e,
        );
      expect(error).toBeInstanceOf(CoingeckoError);
      expect((error as Error).message).toMatch(words);
      expect((error as Error).message).not.toContain(KEY);
      expect(error).toMatchObject({ status: 401 });
    }
    const bare = fakeApi({ [path(INFO)]: { status: 401, text: '' } });
    await expect(
      coingeckoClient({ config: DEMO, fetchFn: bare.fetchFn }).tokenInfo('solana', WOJAK),
    ).rejects.toThrow(/401.*COINGECKO_API_KEY/);
  });

  it('turns an HTTP error, a dropped connection, a body that is not JSON and an odd answer into errors', async () => {
    const api = fakeApi({
      [path(MULTI)]: { status: 503, text: 'down' },
      [path(INFO)]: { text: 'not json' },
      [path(RWA)]: { body: { unexpected: true } },
    });
    const client = coingeckoClient({ config: DEMO, fetchFn: api.fetchFn });
    await expect(client.tokens('solana', [WOJAK, SORACAT])).rejects.toMatchObject({ status: 503 });
    await expect(client.tokenInfo('solana', WOJAK)).rejects.toThrow(/not JSON/);
    await expect(client.rwa('gold')).rejects.toThrow(CoingeckoError);
    const dropped = coingeckoClient({
      config: PRO,
      fetchFn: () => Promise.reject(new Error('socket hang up')),
    });
    const error = await dropped.rwa('gold').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(CoingeckoError);
    expect((error as Error).message).toMatch(/socket hang up/);
    expect((error as Error).message).not.toContain(KEY);
  });

  it('refuses an answer about a token it did not ask for', async () => {
    const api = fakeApi({
      [`/onchain/networks/solana/tokens/multi/${WOJAK}?include=top_pools`]: { body: MULTI.body },
    });
    await expect(
      coingeckoClient({ config: DEMO, fetchFn: api.fetchFn }).tokens('solana', [WOJAK]),
    ).rejects.toThrow(/not asked for/);
  });

  it('refuses a malformed request before sending anything', async () => {
    const api = fakeApi({});
    const client = coingeckoClient({ config: DEMO, fetchFn: api.fetchFn });
    await expect(client.tokens('solana', ['nope'])).rejects.toThrow(CoingeckoError);
    await expect(client.rwa('../x')).rejects.toThrow(CoingeckoError);
    expect(api.requests).toEqual([]);
  });

  it('uses the global fetch by default, which tests have disabled', async () => {
    await expect(coingeckoClient({ config: DEMO }).rwa('gold')).rejects.toThrow(
      /network is disabled in tests/,
    );
  });
});

describe('Coingecko fixture source', () => {
  it('answers the recorded requests, labelled as documented examples, with the credit', async () => {
    const source = fixtureCoingeckoSource(await loadFixtures(FIXTURES, 'coingecko'));
    const got = await source.tokens('solana', [WOJAK, SORACAT]);
    expect(got.value.map((t) => t.priceUsd)).toEqual(['0.002084321639', '0.000006746080385']);
    expect(got.provenance).toEqual({
      provider: 'coingecko',
      endpoint: path(MULTI),
      fetchedAt: '2026-12-06T13:39:06.061Z',
      mode: 'fixture',
      fixture: {
        origin: 'documented-example',
        source: 'https://docs.coingecko.com/openapi-specs/demo-api.json',
        label: 'fixture: documented example from docs.coingecko.com, 2026-12-06',
      },
    });
    expect(got.credit).toEqual(COINGECKO_CREDIT);
    expect((await source.tokenInfo('solana', WOJAK)).value.holders.top10Pct).toBe('32.9547');
    expect((await source.rwa('gold')).value.marketPriceUsd).toBe('4325.388412841455');
  });

  it('answers nothing it has no recording for, and reads Coingecko fixtures only', async () => {
    const source = fixtureCoingeckoSource(await loadFixtures(FIXTURES, 'coingecko'));
    await expect(source.tokens('solana', [SORACAT, WOJAK])).rejects.toThrow(/no fixture for GET \/onchain/);
    await expect(source.rwa('tesla-xstock')).rejects.toThrow(CoingeckoError);
    const stray: Fixture = parseFixture(
      JSON.stringify({
        _fixture: {
          provider: 'jupiter',
          origin: 'live-recording',
          source: 'https://api.jup.ag',
          request: `GET ${path(RWA)}`,
          recordedAt: '2026-12-06T13:39:06.061Z',
          note: 'filed under the wrong provider',
        },
        body: RWA.body,
      }),
      'stray.json',
    );
    await expect(fixtureCoingeckoSource([stray]).rwa('gold')).rejects.toThrow(/no fixture/);
  });
});
