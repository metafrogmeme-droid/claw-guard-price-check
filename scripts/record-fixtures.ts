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
//
// Names on the command line pick what to record, so one new fixture does not re-record the others: a provider
// (`pnpm fixtures:record coingecko`) or a file (`pnpm fixtures:record coingecko/rwas-list.example.json`).
// Without a name, everything is recorded.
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

const picked = process.argv.slice(2);
/** Whether the fixture file (as "provider/name.json") is one to record in this run. */
const wanted = (file: string): boolean =>
  picked.length === 0 || picked.some((p) => file === p || file.startsWith(`${p}/`));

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
  for (const q of quotes.filter((x) => wanted(x.file))) {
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
  for (const [cluster, url] of nodes.filter(([c]) => wanted(`solana/genesis.${c}.json`))) {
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

/** A documented example to record: its file, the spec path it comes from, and its request line and note. */
interface ExampleFixture {
  readonly file: string;
  readonly path: string;
  readonly request: (body: unknown) => string;
  readonly note: string;
}

const EXAMPLES: readonly ExampleFixture[] = [
  {
    file: 'coingecko/tokens-multi.example.json',
    path: '/onchain/networks/{network}/tokens/multi/{addresses}',
    request: (body) => {
      const addresses = (rec(body)['data'] as unknown[]).map((t) =>
        String(rec(rec(t)['attributes'])['address']),
      );
      return `GET /onchain/networks/solana/tokens/multi/${addresses.join(',')}?include=top_pools`;
    },
    note: 'Response example of GET /onchain/networks/{network}/tokens/multi/{addresses} in the Coingecko API reference. The request line is the one this client sends for the tokens in the example.',
  },
  {
    file: 'coingecko/token-info.example.json',
    path: '/onchain/networks/{network}/tokens/{address}/info',
    request: (body) =>
      `GET /onchain/networks/solana/tokens/${String(rec(rec(rec(body)['data'])['attributes'])['address'])}/info`,
    note: 'Response example of GET /onchain/networks/{network}/tokens/{address}/info in the Coingecko API reference. The request line is the one this client sends for the token in the example.',
  },
  {
    file: 'coingecko/rwa.example.json',
    path: '/rwas/{id}',
    request: (body) => `GET /rwas/${String(rec(body)['id'])}?tokens=true&tokenized_market_data=true`,
    note: 'Response example of GET /rwas/{id} in the Coingecko API reference. The request line is the one this client sends for that asset; the example also carries perps market data, which this client does not ask for.',
  },
  {
    file: 'coingecko/rwas-list.example.json',
    path: '/rwas/list',
    request: () => 'GET /rwas/list?asset_type=stock',
    note: 'Response example of GET /rwas/list in the Coingecko API reference. The request line is the one this client sends, for stocks only; the example also lists a commodity, which this client leaves out.',
  },
];

async function coingeckoExamples(): Promise<void> {
  const examples = EXAMPLES.filter((e) => wanted(e.file));
  if (examples.length === 0) return;
  const res = await fetch(COINGECKO_SPEC);
  if (!res.ok) throw new Error(`the Coingecko spec answered HTTP ${String(res.status)}`);
  const spec = rec(await res.json());
  const recordedAt = new Date().toISOString();
  const why =
    'The figures are the reference examples, not market data from the recording date. To be re-recorded live with a key in M1.';
  for (const e of examples) {
    const body = example(spec, e.path);
    await save(
      e.file,
      {
        provider: 'coingecko',
        origin: 'documented-example',
        source: COINGECKO_SPEC,
        request: e.request(body),
        recordedAt,
        note: `${e.note} ${why}`,
      },
      body,
    );
  }
}

await jupiter();
await solana();
await coingeckoExamples();
