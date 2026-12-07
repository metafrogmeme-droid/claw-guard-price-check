// Tokenized stocks: the list of stocks Coingecko tracks, and how the gate tells that a token's symbol is the
// symbol of a stock token Coingecko lists, and which Solana mints Coingecko lists for it. No key and no
// network: the list comes from Coingecko's documented example or from a fake API.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { listedMints, MAX_SYMBOL_SUFFIX, stockFor } from '../src/check/stock.js';
import { coingeckoClient, coingeckoConfig, STOCKS_TTL_MS } from '../src/coingecko/client.js';
import { fixtureCoingeckoSource } from '../src/coingecko/fixture-source.js';
import { parseStockList } from '../src/coingecko/parse.js';
import { STOCKS_PATH } from '../src/coingecko/requests.js';
import { CoingeckoError, type RwaAsset, type RwaListItem } from '../src/coingecko/types.js';
import { loadFixtures } from '../src/fixtures/envelope.js';
import { COINGECKO_CREDIT } from '../src/sourced.js';
import { b58, key } from './fixtures/solana/wire.js';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const LIST = JSON.parse(readFileSync(join(FIXTURES, 'coingecko', 'rwas-list.example.json'), 'utf8')) as {
  _fixture: { request: string; origin: string };
  body: unknown;
};
const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';
/** Made-up mints, for tokens of the same asset from other issuers. */
const OTHER_MINT = b58(key('another issuer of a Tesla token'));
const T0 = Date.parse('2026-12-06T14:00:00.000Z');

/** A fake Coingecko API answering one path, recording every request. */
function fakeApi(path: string, body: unknown) {
  const requests: string[] = [];
  const fetchFn = (url: string): Promise<Response> => {
    requests.push(url);
    return Promise.resolve(
      url.endsWith(path)
        ? new Response(JSON.stringify(body), { status: 200 })
        : new Response('{"error":"Not Found"}', { status: 404 }),
    );
  };
  return { requests, fetchFn };
}

describe('Coingecko stock list', () => {
  it('asks for stocks only', () => {
    expect(STOCKS_PATH).toBe('/rwas/list?asset_type=stock');
    expect(LIST._fixture.request).toBe(`GET ${STOCKS_PATH}`);
    expect(LIST._fixture.origin).toBe('documented-example');
  });

  it('reads the stocks of an answer and leaves out other assets and items it cannot use', () => {
    // the documented example lists gold (a commodity) and IBM
    expect(parseStockList(LIST.body)).toEqual([{ id: 'ibm', symbol: 'IBM', name: 'IBM' }]);
    expect(
      parseStockList([
        { id: 'tesla', symbol: 'TSLA', name: 'Tesla', asset_type: 'stock' },
        { id: 'Not An Id', symbol: 'X', name: 'x', asset_type: 'stock' },
        { id: 'no-symbol', symbol: '', name: 'n', asset_type: 'stock' },
        { id: 'gold', symbol: 'XAU', name: 'Gold', asset_type: 'commodity' },
        { id: 'untyped', symbol: 'U', name: 'u' },
        null,
        'tesla',
      ]),
    ).toEqual([{ id: 'tesla', symbol: 'TSLA', name: 'Tesla' }]);
  });

  it('refuses an answer that is not a list', () => {
    for (const body of [null, {}, { data: [] }, 'tesla'])
      expect(() => parseStockList(body)).toThrow(CoingeckoError);
  });

  it('client: one read-only GET, kept for six hours, with the credit', async () => {
    const api = fakeApi(STOCKS_PATH, [{ id: 'tesla', symbol: 'TSLA', name: 'Tesla', asset_type: 'stock' }]);
    let t = T0;
    const client = coingeckoClient({ config: coingeckoConfig({}), fetchFn: api.fetchFn, now: () => t });
    const first = await client.stocks();
    expect(first.value).toEqual([{ id: 'tesla', symbol: 'TSLA', name: 'Tesla' }]);
    expect(first.provenance).toEqual({
      provider: 'coingecko',
      endpoint: STOCKS_PATH,
      fetchedAt: '2026-12-06T14:00:00.000Z',
      mode: 'live',
    });
    expect(first.credit).toEqual(COINGECKO_CREDIT);
    expect(STOCKS_TTL_MS).toBe(6 * 60 * 60 * 1000);
    t += STOCKS_TTL_MS - 1;
    expect((await client.stocks()).provenance.mode).toBe('cache');
    t += 1;
    expect((await client.stocks()).provenance.mode).toBe('live');
    expect(api.requests).toEqual([
      `https://api.coingecko.com/api/v3${STOCKS_PATH}`,
      `https://api.coingecko.com/api/v3${STOCKS_PATH}`,
    ]);
  });

  it('client: takes another lifetime for the list', async () => {
    const api = fakeApi(STOCKS_PATH, []);
    let t = T0;
    const client = coingeckoClient({
      config: coingeckoConfig({}),
      fetchFn: api.fetchFn,
      now: () => t,
      ttlMs: { stocks: 1000 },
    });
    await client.stocks();
    t += 1000;
    await client.stocks();
    expect(api.requests).toHaveLength(2);
  });

  it('fixture source: answers the documented example, labelled as one, with the credit', async () => {
    const source = fixtureCoingeckoSource(await loadFixtures(FIXTURES, 'coingecko'));
    const got = await source.stocks();
    expect(got.value).toEqual([{ id: 'ibm', symbol: 'IBM', name: 'IBM' }]);
    expect(got.provenance.mode).toBe('fixture');
    expect(got.provenance.fixture?.label).toBe(
      'fixture: documented example from docs.coingecko.com, 2026-12-06',
    );
    expect(got.credit).toEqual(COINGECKO_CREDIT);
    await expect(fixtureCoingeckoSource([]).stocks()).rejects.toThrow(/no fixture for GET \/rwas\/list/);
  });
});

describe('stock token symbols', () => {
  const stocks: readonly RwaListItem[] = [
    { id: 'at-t', symbol: 'T', name: 'AT&T' },
    { id: 'tsl-holdings', symbol: 'TSL', name: 'TSL Holdings' },
    { id: 'tesla', symbol: 'TSLA', name: 'Tesla' },
    { id: 'apple', symbol: 'AAPL', name: 'Apple' },
  ];

  it('find the stock a token symbol starts with, leaving at most two more characters; the longest wins', () => {
    expect(MAX_SYMBOL_SUFFIX).toBe(2);
    expect(stockFor('TSLAx', stocks)?.id).toBe('tesla');
    expect(stockFor('tslaon', stocks)?.id).toBe('tesla');
    expect(stockFor('TSLA', stocks)?.id).toBe('tesla');
    expect(stockFor('TSLx', stocks)?.id).toBe('tsl-holdings');
    expect(stockFor('Tx', stocks)?.id).toBe('at-t');
    expect(stockFor('AAPLx', stocks)?.id).toBe('apple');
  });

  it('find no stock for a symbol that only shares a few letters with one', () => {
    for (const symbol of ['TSLAxyz', 'USDC', 'SOL', 'BONK', 'xTSLA', ''])
      expect(stockFor(symbol, stocks), symbol).toBeUndefined();
    expect(stockFor('AAPLx', [])).toBeUndefined();
    // a stock without a symbol is the start of every symbol, so it is no match for any
    expect(stockFor('Tx', [{ id: 'blank', symbol: '', name: 'blank' }])).toBeUndefined();
  });

  it('list the Solana mints Coingecko gives for tokens of the asset with exactly that symbol', () => {
    const asset: RwaAsset = {
      id: 'tesla',
      symbol: 'TSLA',
      name: 'Tesla',
      assetType: 'stock',
      tokens: [
        {
          id: 'tesla-xstock',
          symbol: 'tslax',
          name: 'Tesla xStock',
          platforms: { solana: TSLAX, ethereum: '0x1111111111111111111111111111111111111111' },
          issuer: 'xStocks',
        },
        {
          id: 'tesla-other',
          symbol: 'tslaon',
          name: 'Tesla (another issuer)',
          platforms: { solana: OTHER_MINT },
          issuer: undefined,
        },
        {
          id: 'tesla-elsewhere',
          symbol: 'tslax',
          name: 'Tesla xStock on another chain only',
          platforms: { ethereum: '0x2222222222222222222222222222222222222222' },
          issuer: undefined,
        },
        {
          id: 'tesla-odd',
          symbol: 'tslax',
          name: 'odd',
          platforms: { solana: 'not a mint' },
          issuer: undefined,
        },
      ],
      marketPriceUsd: '412',
      updatedAt: undefined,
    };
    expect(listedMints(asset, 'TSLAx')).toEqual([TSLAX]);
    expect(listedMints(asset, 'TSLAON')).toEqual([OTHER_MINT]);
    expect(listedMints(asset, 'TSLAMOON')).toEqual([]);
    expect(listedMints(asset, '')).toEqual([]);
  });
});
