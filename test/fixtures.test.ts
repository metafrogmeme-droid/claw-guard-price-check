// The fixture envelope, and the recorded fixtures themselves: each one says how it was made, none holds a key,
// a header or a transaction, and no Solana answer comes from mainnet.
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEVNET_GENESIS_HASH, TESTNET_GENESIS_HASH } from '../src/chain/solana/network.js';
import {
  findFixture,
  FIXTURE_PROVIDERS,
  FixtureError,
  fixtureLabel,
  loadFixtures,
  parseFixture,
  type FixtureMeta,
} from '../src/fixtures/envelope.js';

const ROOT = join(import.meta.dirname, '..', 'fixtures');

const meta: FixtureMeta = {
  provider: 'jupiter',
  origin: 'live-recording',
  source: 'https://api.jup.ag/swap/v2/order',
  request: 'GET /swap/v2/order?inputMint=a&outputMint=b&amount=1',
  recordedAt: '2026-12-06T13:39:02.657Z',
  note: 'a test envelope',
};
const envelope = (m: object = meta, body: unknown = { ok: true }): string =>
  JSON.stringify({ _fixture: m, body });

describe('fixture envelope', () => {
  it('parses an envelope into what it says about itself and the body', () => {
    expect(parseFixture(envelope(), 'a.json')).toEqual({ _fixture: meta, body: { ok: true } });
    expect(parseFixture(envelope(meta, null), 'a.json').body).toBeNull();
  });

  it('refuses anything else, naming the file', () => {
    const cases: [string, string][] = [
      ['not JSON', 'x'],
      ['an array', '[]'],
      ['no envelope', JSON.stringify({ body: {} })],
      ['no body', JSON.stringify({ _fixture: meta })],
      ['a field next to the envelope', JSON.stringify({ _fixture: meta, body: {}, more: 1 })],
      ['a field in the envelope', envelope({ ...meta, headers: { accept: 'application/json' } })],
      ['an unknown provider', envelope({ ...meta, provider: 'elsewhere' })],
      ['an unknown origin', envelope({ ...meta, origin: 'made-up' })],
      ['no source', envelope({ ...meta, source: '' })],
      ['a request line without a method', envelope({ ...meta, request: '/swap/v2/order' })],
      ['a GET without a path', envelope({ ...meta, request: 'GET swap' })],
      ['a key in the request', envelope({ ...meta, request: 'GET /simple/price?ids=x&x_cg_demo_api_key=v' })],
      ['a time that is not ISO', envelope({ ...meta, recordedAt: 'yesterday' })],
      ['a date without a time', envelope({ ...meta, recordedAt: '2026-12-06' })],
      ['a note that is not text', envelope({ ...meta, note: 7 })],
    ];
    for (const [why, text] of cases) {
      expect(() => parseFixture(text, 'bad.json'), why).toThrow(FixtureError);
      expect(() => parseFixture(text, 'bad.json'), why).toThrow(/bad\.json/);
    }
  });

  it('finds a fixture by its exact request line, and only by it', () => {
    const f = parseFixture(envelope(), 'a.json');
    expect(findFixture([f], meta.request)).toBe(f);
    expect(findFixture([f], `${meta.request}&slippageBps=50`)).toBeUndefined();
    expect(findFixture([f], meta.request.slice(0, -1))).toBeUndefined();
    expect(findFixture([], meta.request)).toBeUndefined();
  });

  it('labels fixture data with how it was made, where from and on what day', () => {
    expect(fixtureLabel(meta)).toBe('fixture: live recording from api.jup.ag, 2026-12-06');
    expect(
      fixtureLabel({
        ...meta,
        origin: 'documented-example',
        source: 'https://docs.coingecko.com/openapi-specs/demo-api.json',
      }),
    ).toBe('fixture: documented example from docs.coingecko.com, 2026-12-06');
    expect(fixtureLabel({ ...meta, source: 'a note on paper' })).toBe(
      'fixture: live recording from a note on paper, 2026-12-06',
    );
  });

  it('loads the files of one provider sorted by name, skips other files, and refuses a stray provider', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cgpc-fixtures-'));
    await mkdir(join(dir, 'jupiter'));
    await writeFile(join(dir, 'jupiter', 'README.md'), 'notes');
    await writeFile(join(dir, 'jupiter', 'b.json'), envelope({ ...meta, request: 'GET /b' }));
    await writeFile(join(dir, 'jupiter', 'a.json'), envelope({ ...meta, request: 'GET /a' }));
    expect((await loadFixtures(dir, 'jupiter')).map((f) => f._fixture.request)).toEqual(['GET /a', 'GET /b']);
    expect(await loadFixtures(dir, 'solana')).toEqual([]);
    await writeFile(join(dir, 'jupiter', 'c.json'), envelope({ ...meta, provider: 'coingecko' }));
    await expect(loadFixtures(dir, 'jupiter')).rejects.toThrow(/c\.json/);
  });
});

describe('the recorded fixtures', () => {
  it('all parse, each under its provider, and say how they were made', async () => {
    const [coingecko, jupiter, solana] = await Promise.all(
      FIXTURE_PROVIDERS.map((p) => loadFixtures(ROOT, p)),
    );
    expect(coingecko?.map((f) => f._fixture.request)).toEqual([
      'GET /rwas/gold?tokens=true&tokenized_market_data=true',
      'GET /rwas/list?asset_type=stock',
      'GET /onchain/networks/solana/tokens/8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump/info',
      'GET /onchain/networks/solana/tokens/multi/8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump,2g4LS3y2myPe6vj9wTvoBE1wKqxvhnZPoZA9QU9upump?include=top_pools',
    ]);
    // Coingecko answers need a key (Q2): until M1 records them live, they are the API reference's examples.
    for (const f of coingecko ?? []) expect(f._fixture.origin).toBe('documented-example');
    for (const f of [...(jupiter ?? []), ...(solana ?? [])]) expect(f._fixture.origin).toBe('live-recording');
    expect(jupiter).toHaveLength(2);
    expect(solana).toHaveLength(2);
  });

  it('hold no key, no header and no transaction', async () => {
    const files: string[] = [];
    for (const provider of FIXTURE_PROVIDERS) {
      for (const name of await readdir(join(ROOT, provider))) files.push(join(ROOT, provider, name));
    }
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = await readFile(file, 'utf8');
      expect(text, file).not.toMatch(
        /x-cg-(demo|pro)-api-key|x_cg_(demo|pro)_api_key|x-api-key|authorization/i,
      );
    }
    for (const f of await loadFixtures(ROOT, 'jupiter')) {
      expect((f.body as { transaction?: unknown }).transaction, f._fixture.request).toBeNull();
      expect(f._fixture.request).not.toMatch(/taker=/);
    }
  });

  it('take Solana answers from devnet and testnet only, never from mainnet', async () => {
    const solana = await loadFixtures(ROOT, 'solana');
    expect(solana.map((f) => [f._fixture.source, (f.body as { result?: unknown }).result])).toEqual([
      ['https://api.devnet.solana.com', DEVNET_GENESIS_HASH],
      ['https://api.testnet.solana.com', TESTNET_GENESIS_HASH],
    ]);
  });
});
