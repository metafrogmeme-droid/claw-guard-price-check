// Records the fixtures in fixtures/. Run by hand (`pnpm fixtures:record`), never in CI or in tests.
//
// - Jupiter: live quotes from the Swap API, quote only (no taker, so no transaction). Keyless unless
//   JUPITER_API_KEY is set; the key goes in the x-api-key header and is never written anywhere.
// - Solana: live getGenesisHash answers from the public devnet and testnet RPC nodes. No mainnet RPC is
//   called: the mainnet genesis hash is a pinned constant (src/chain/solana/network.ts).
// - Coingecko: until a key is available, the response examples of Coingecko's public OpenAPI spec, labelled
//   "documented-example". Their figures are the reference's examples, not market data. M1 records live
//   answers with a key instead.
//
// Every request here is a read. Nothing is signed and nothing is sent to a chain.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { Fixture, FixtureMeta } from '../src/fixtures/envelope.js';

const ROOT = join(import.meta.dirname, '..', 'fixtures');

const MINT = {
  SOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  /** TSLAx (Tesla xStock), checked against Jupiter's token search on 6 Dec 2026. */
  TSLAX: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB',
} as const;

const JUPITER_ORDER = 'https://api.jup.ag/swap/v2/order';
const COINGECKO_SPEC = 'https://docs.coingecko.com/openapi-specs/demo-api.json';

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const rec = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

async function save(file: string, meta: FixtureMeta, body: unknown): Promise<void> {
  const path = join(ROOT, file);
  await mkdir(dirname(path), { recursive: true });
  const fixture: Fixture = { _fixture: meta, body };
  await writeFile(path, `${JSON.stringify(fixture, null, 2)}\n`, 'utf8');
  console.log(`wrote fixtures/${file}`);
}

async function jupiter(): Promise<void> {
  const key = process.env['JUPITER_API_KEY'] ?? '';
  const quotes = [
    {
      file: 'jupiter/order.sol-usdc.json',
      query: [
        ['inputMint', MINT.SOL],
        ['outputMint', MINT.USDC],
        ['amount', '100000000'],
      ],
      note: 'Swap 0.1 SOL for USDC, slippage left to Jupiter.',
    },
    {
      file: 'jupiter/order.usdc-tslax.json',
      query: [
        ['inputMint', MINT.USDC],
        ['outputMint', MINT.TSLAX],
        ['amount', '50000000'],
        ['slippageBps', '50'],
      ],
      note: 'Swap 50 USDC for TSLAx (Tesla xStock), slippage 0.5 %.',
    },
  ] as const;
  for (const q of quotes) {
    const path = `/swap/v2/order?${new URLSearchParams(q.query.map(([k, v]): [string, string] => [k, v])).toString()}`;
    const res = await fetch(`https://api.jup.ag${path}`, { headers: key === '' ? {} : { 'x-api-key': key } });
    if (!res.ok) throw new Error(`Jupiter answered HTTP ${String(res.status)} for ${path}`);
    const recordedAt = new Date().toISOString();
    await save(
      q.file,
      {
        provider: 'jupiter',
        origin: 'live-recording',
        source: JUPITER_ORDER,
        request: `GET ${path}`,
        recordedAt,
        note: `${q.note} ${key === '' ? 'Keyless.' : 'With an API key, which is not recorded.'} Quote only: no taker, so no transaction.`,
      },
      await res.json(),
    );
    await sleep(2_500); // the keyless limit is 0.5 requests a second
  }
}

async function solana(): Promise<void> {
  const nodes = [
    ['devnet', 'https://api.devnet.solana.com'],
    ['testnet', 'https://api.testnet.solana.com'],
  ] as const;
  for (const [cluster, url] of nodes) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash' }),
    });
    if (!res.ok) throw new Error(`${cluster} answered HTTP ${String(res.status)}`);
    await save(
      `solana/genesis.${cluster}.json`,
      {
        provider: 'solana',
        origin: 'live-recording',
        source: url,
        request: 'POST getGenesisHash',
        recordedAt: new Date().toISOString(),
        note: `The ${cluster} public RPC node's answer to getGenesisHash.`,
      },
      await res.json(),
    );
  }
}

/** The 200 example of a GET path in an OpenAPI document, following $ref pointers. */
function example(spec: Record<string, unknown>, path: string): unknown {
  const deref = (v: unknown): Record<string, unknown> => {
    let node = rec(v);
    for (let hops = 0; typeof node['$ref'] === 'string' && hops < 10; hops++) {
      const ref = node['$ref'];
      node = ref
        .replace(/^#\//, '')
        .split('/')
        .reduce<Record<string, unknown>>((at, part) => rec(at[part]), spec);
    }
    return node;
  };
  const op = rec(rec(rec(spec['paths'])[path])['get']);
  const ok = deref(rec(op['responses'])['200']);
  const json = rec(rec(ok['content'])['application/json']);
  const found = json['example'] ?? deref(json['schema'])['example'];
  if (found === undefined) throw new Error(`no example for GET ${path}`);
  return found;
}

async function coingeckoExamples(): Promise<void> {
  const res = await fetch(COINGECKO_SPEC);
  if (!res.ok) throw new Error(`the Coingecko spec answered HTTP ${String(res.status)}`);
  const spec = rec(await res.json());
  const recordedAt = new Date().toISOString();
  const why =
    'The figures are the reference examples, not market data from the recording date. To be re-recorded live with a key in M1.';

  const multi = example(spec, '/onchain/networks/{network}/tokens/multi/{addresses}');
  const addresses = (rec(multi)['data'] as unknown[]).map((t) =>
    String(rec(rec(t)['attributes'])['address']),
  );
  await save(
    'coingecko/tokens-multi.example.json',
    {
      provider: 'coingecko',
      origin: 'documented-example',
      source: COINGECKO_SPEC,
      request: `GET /onchain/networks/solana/tokens/multi/${addresses.join(',')}?include=top_pools`,
      recordedAt,
      note: `Response example of GET /onchain/networks/{network}/tokens/multi/{addresses} in the Coingecko API reference. The request line is the one this client sends for the tokens in the example. ${why}`,
    },
    multi,
  );

  const info = example(spec, '/onchain/networks/{network}/tokens/{address}/info');
  const infoAddress = String(rec(rec(rec(info)['data'])['attributes'])['address']);
  await save(
    'coingecko/token-info.example.json',
    {
      provider: 'coingecko',
      origin: 'documented-example',
      source: COINGECKO_SPEC,
      request: `GET /onchain/networks/solana/tokens/${infoAddress}/info`,
      recordedAt,
      note: `Response example of GET /onchain/networks/{network}/tokens/{address}/info in the Coingecko API reference. The request line is the one this client sends for the token in the example. ${why}`,
    },
    info,
  );

  const rwa = example(spec, '/rwas/{id}');
  const rwaId = String(rec(rwa)['id']);
  await save(
    'coingecko/rwa.example.json',
    {
      provider: 'coingecko',
      origin: 'documented-example',
      source: COINGECKO_SPEC,
      request: `GET /rwas/${rwaId}?tokens=true&tokenized_market_data=true`,
      recordedAt,
      note: `Response example of GET /rwas/{id} in the Coingecko API reference. The request line is the one this client sends for that asset; the example also carries perps market data, which this client does not ask for. ${why}`,
    },
    rwa,
  );
}

await jupiter();
await solana();
await coingeckoExamples();
