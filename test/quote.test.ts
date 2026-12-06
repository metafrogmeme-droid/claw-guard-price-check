// Swap quotes from Jupiter: the request line, the parser, the live client against a fake API, and the fixture
// source. No key and no network: answers come from the recorded quotes, read straight from disk.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadFixtures } from '../src/fixtures/envelope.js';
import { fixtureQuoteSource } from '../src/quote/fixture-source.js';
import { JUPITER_ROOT, jupiterQuoteSource, orderPath, parseOrder } from '../src/quote/jupiter.js';
import { QuoteError, type QuoteRequest } from '../src/quote/types.js';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const read = (file: string): { _fixture: { request: string }; body: Record<string, unknown> } =>
  JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as {
    _fixture: { request: string };
    body: Record<string, unknown>;
  };
const SOL_USDC = read('jupiter/order.sol-usdc.json');
const USDC_TSLAX = read('jupiter/order.usdc-tslax.json');
const path = (f: { _fixture: { request: string } }): string => f._fixture.request.replace(/^GET /, '');

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';
const solUsdc: QuoteRequest = { inputMint: SOL, outputMint: USDC, amount: 100_000_000n };
const usdcTslax: QuoteRequest = { inputMint: USDC, outputMint: TSLAX, amount: 50_000_000n, slippageBps: 50 };
/** A stand-in key value, made at run time. */
const KEY = ['test', 'value', 'of', 'a', 'key'].join('-');
const T0 = Date.parse('2026-12-06T14:00:00.000Z');

interface Answer {
  readonly status?: number;
  readonly body?: unknown;
  readonly text?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A fake Jupiter API: answers each path from a table (404 otherwise) and records every request. */
function fakeApi(answers: Readonly<Record<string, Answer>>) {
  const requests: { url: string; method: string; headers: Record<string, string> }[] = [];
  const fetchFn = (url: string, init: RequestInit): Promise<Response> => {
    requests.push({
      url,
      method: init.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init.headers).entries()),
    });
    const a = answers[url.replace(JUPITER_ROOT, '')];
    if (a === undefined) return Promise.resolve(new Response('{"error":"Not Found"}', { status: 404 }));
    const text = a.text ?? JSON.stringify(a.body);
    return Promise.resolve(new Response(text, { status: a.status ?? 200, headers: a.headers ?? {} }));
  };
  return { requests, fetchFn };
}

describe('Jupiter request line', () => {
  it('asks for a quote only: no taker, so Jupiter builds no transaction', () => {
    expect(JUPITER_ROOT).toBe('https://api.jup.ag');
    expect(orderPath(solUsdc)).toBe(`/swap/v2/order?inputMint=${SOL}&outputMint=${USDC}&amount=100000000`);
    expect(orderPath(solUsdc)).toBe(path(SOL_USDC));
    expect(orderPath(usdcTslax)).toBe(path(USDC_TSLAX));
    expect(orderPath(usdcTslax)).not.toMatch(/taker/);
  });

  it('refuses a malformed request', () => {
    const bad: QuoteRequest[] = [
      { ...solUsdc, inputMint: 'nope' },
      { ...solUsdc, outputMint: 'nope' },
      { ...solUsdc, outputMint: SOL },
      { ...solUsdc, amount: 0n },
      { ...solUsdc, amount: -1n },
      { ...solUsdc, amount: 2n ** 64n },
      { ...solUsdc, slippageBps: -1 },
      { ...solUsdc, slippageBps: 10_001 },
      { ...solUsdc, slippageBps: 1.5 },
    ];
    for (const request of bad)
      expect(
        () => orderPath(request),
        JSON.stringify(request, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
      ).toThrow(QuoteError);
    expect(orderPath({ ...solUsdc, amount: 2n ** 64n - 1n })).toContain('amount=18446744073709551615');
  });
});

describe('Jupiter quote parser', () => {
  it('reads the amounts, the worst case, the slippage, the impact and the route of a recorded quote', () => {
    expect(parseOrder(USDC_TSLAX.body, usdcTslax)).toEqual({
      inputMint: USDC,
      outputMint: TSLAX,
      inAmount: 50_000_000n,
      outAmount: 12_190_413n,
      minOutAmount: 12_129_460n,
      swapMode: 'ExactIn',
      slippageBps: 50,
      priceImpactPct: -1.144007968539706,
      routeLabels: ['Denali', 'Meteora DLMM', 'Whirlpool'],
      router: 'metis',
      requestId: '01a24b94-56bf-772b-929b-9a95ce5a50ea',
    });
    expect(parseOrder(SOL_USDC.body, solUsdc)).toMatchObject({
      outAmount: 6_029_037n,
      minOutAmount: 6_029_037n,
      slippageBps: 0,
      routeLabels: ['JupiterZ'],
      router: 'jupiterz',
    });
  });

  it('drops a transaction unread, and keeps none of the USD values Jupiter adds', () => {
    const quote = parseOrder({ ...USDC_TSLAX.body, transaction: 'AQABAgMEBQYHCAk=' }, usdcTslax);
    expect(Object.keys(quote).sort()).toEqual([
      'inAmount',
      'inputMint',
      'minOutAmount',
      'outAmount',
      'outputMint',
      'priceImpactPct',
      'requestId',
      'routeLabels',
      'router',
      'slippageBps',
      'swapMode',
    ]);
    const { priceImpact: _impact, ...noImpact } = USDC_TSLAX.body;
    expect(parseOrder(noImpact, usdcTslax).priceImpactPct).toBeUndefined();
  });

  it('refuses a quote for another swap than the one asked for, or with more slippage than asked', () => {
    const changes: [string, Record<string, unknown>][] = [
      ['input mint', { inputMint: SOL }],
      ['output mint', { outputMint: SOL }],
      ['amount', { inAmount: '49999999' }],
      ['mode', { swapMode: 'ExactOut' }],
      ['slippage', { slippageBps: 51 }],
    ];
    for (const [why, change] of changes)
      expect(() => parseOrder({ ...USDC_TSLAX.body, ...change }, usdcTslax), why).toThrow(QuoteError);
  });

  it('refuses a malformed quote, and passes on the reason Jupiter gives', () => {
    const changes: Record<string, unknown>[] = [
      { otherAmountThreshold: '12190414' },
      { otherAmountThreshold: undefined },
      { outAmount: '-1' },
      { outAmount: 12190413 },
      { inAmount: '5e7' },
      { outAmount: '18446744073709551616' },
      { slippageBps: '50' },
      { routePlan: 'Whirlpool' },
      { routePlan: [] },
    ];
    for (const change of changes)
      expect(() => parseOrder({ ...USDC_TSLAX.body, ...change }, usdcTslax), JSON.stringify(change)).toThrow(
        QuoteError,
      );
    expect(() => parseOrder(null, usdcTslax)).toThrow(QuoteError);
    expect(() =>
      parseOrder({ error: 'Could not find any route', errorCode: 'NO_ROUTES_FOUND' }, usdcTslax),
    ).toThrow(/Could not find any route/);
  });
});

describe('Jupiter client', () => {
  it('sends one read-only GET, keyless, and labels the quote live, with no Coingecko credit', async () => {
    const api = fakeApi({ [path(USDC_TSLAX)]: { body: USDC_TSLAX.body } });
    const got = await jupiterQuoteSource({ fetchFn: api.fetchFn, now: () => T0 }).quote(usdcTslax);
    expect(got.value.minOutAmount).toBe(12_129_460n);
    expect(got.provenance).toEqual({
      provider: 'jupiter',
      endpoint: path(USDC_TSLAX),
      fetchedAt: '2026-12-06T14:00:00.000Z',
      mode: 'live',
    });
    expect(got.credit).toBeUndefined();
    expect(api.requests).toEqual([
      {
        url: `https://api.jup.ag${path(USDC_TSLAX)}`,
        method: 'GET',
        headers: { accept: 'application/json' },
      },
    ]);
  });

  it('sends JUPITER_API_KEY in the x-api-key header only', async () => {
    const api = fakeApi({ [path(SOL_USDC)]: { body: SOL_USDC.body } });
    await jupiterQuoteSource({ fetchFn: api.fetchFn, apiKey: KEY }).quote(solUsdc);
    await jupiterQuoteSource({ fetchFn: api.fetchFn, apiKey: '' }).quote(solUsdc);
    expect(api.requests.map((r) => r.headers)).toEqual([
      { accept: 'application/json', 'x-api-key': KEY },
      { accept: 'application/json' },
    ]);
    for (const r of api.requests) expect(r.url).not.toContain(KEY);
  });

  it('keyless, keeps to 30 requests in any 60 seconds and says when to try again', async () => {
    let t = T0;
    const api = fakeApi({ [path(SOL_USDC)]: { body: SOL_USDC.body } });
    const source = jupiterQuoteSource({ fetchFn: api.fetchFn, now: () => t });
    for (let i = 0; i < 30; i++) {
      await source.quote(solUsdc);
      t += 1000;
    }
    await expect(source.quote(solUsdc)).rejects.toMatchObject({ name: 'QuoteError', retryAfterSec: 30 });
    expect(api.requests).toHaveLength(30);
    t += 30_000;
    await source.quote(solUsdc);
    expect(api.requests).toHaveLength(31);
  });

  it('on a 429 reads Retry-After and does not retry', async () => {
    const api = fakeApi({
      [path(SOL_USDC)]: { status: 429, headers: { 'retry-after': '3' }, text: 'slow down' },
    });
    await expect(jupiterQuoteSource({ fetchFn: api.fetchFn }).quote(solUsdc)).rejects.toMatchObject({
      name: 'QuoteError',
      status: 429,
      retryAfterSec: 3,
    });
    expect(api.requests).toHaveLength(1);
  });

  it('turns an HTTP error, a dropped connection, a body that is not JSON and a mismatched quote into errors', async () => {
    const api = fakeApi({
      [path(SOL_USDC)]: { status: 400, body: { error: 'Invalid inputMint', errorCode: 'INVALID_REQUEST' } },
      [path(USDC_TSLAX)]: { text: '<html>' },
    });
    const source = jupiterQuoteSource({ fetchFn: api.fetchFn, apiKey: KEY });
    const failed = await source.quote(solUsdc).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failed).toBeInstanceOf(QuoteError);
    expect(failed).toMatchObject({ status: 400 });
    expect((failed as Error).message).toMatch(/Invalid inputMint/);
    expect((failed as Error).message).not.toContain(KEY);
    await expect(source.quote(usdcTslax)).rejects.toThrow(/not JSON/);
    const mismatched = fakeApi({ [path(USDC_TSLAX)]: { body: { ...USDC_TSLAX.body, outputMint: SOL } } });
    await expect(jupiterQuoteSource({ fetchFn: mismatched.fetchFn }).quote(usdcTslax)).rejects.toThrow(
      QuoteError,
    );
    const dropped = jupiterQuoteSource({ fetchFn: () => Promise.reject(new Error('socket hang up')) });
    await expect(dropped.quote(solUsdc)).rejects.toThrow(/socket hang up/);
    await expect(source.quote({ ...solUsdc, amount: 0n })).rejects.toThrow(QuoteError);
  });

  it('uses the global fetch by default, which tests have disabled', async () => {
    await expect(jupiterQuoteSource({}).quote(solUsdc)).rejects.toThrow(/network is disabled in tests/);
  });
});

describe('Jupiter fixture source', () => {
  it('answers the recorded quotes, labelled as live recordings, with no Coingecko credit', async () => {
    const source = fixtureQuoteSource(await loadFixtures(FIXTURES, 'jupiter'));
    const got = await source.quote(usdcTslax);
    expect(got.value.outAmount).toBe(12_190_413n);
    expect(got.provenance).toEqual({
      provider: 'jupiter',
      endpoint: path(USDC_TSLAX),
      fetchedAt: '2026-12-06T13:39:02.657Z',
      mode: 'fixture',
      fixture: {
        origin: 'live-recording',
        source: 'https://api.jup.ag/swap/v2/order',
        label: 'fixture: live recording from api.jup.ag, 2026-12-06',
      },
    });
    expect(got.credit).toBeUndefined();
  });

  it('answers nothing it has no recording for', async () => {
    const source = fixtureQuoteSource(await loadFixtures(FIXTURES, 'jupiter'));
    await expect(source.quote({ ...solUsdc, amount: 1n })).rejects.toThrow(
      /no fixture for GET \/swap\/v2\/order/,
    );
    await expect(
      fixtureQuoteSource(await loadFixtures(FIXTURES, 'coingecko')).quote(solUsdc),
    ).rejects.toThrow(QuoteError);
  });
});
