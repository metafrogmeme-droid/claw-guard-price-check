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
// - Demo (`pnpm fixtures:record demo`): every answer the demo scenarios (src/fixtures/scenarios.ts) need, live
//   and keyless, recorded together into fixtures/demo: Coingecko's public API (stocks, coin entries), the same
//   onchain data from GeckoTerminal's public API, Pyth Hermes (stock reference) and Jupiter. For each scenario
//   the quote is recorded last, so a fixture check, whose clock is set just after the quote, sees every other
//   answer as already there. A token's pools list is recorded when its top pools show no trade recent enough
//   for the default policy, as a check then reads it. A long list answer that carries words the copy-lint refuses is kept as a live
//   excerpt: those entries are left out, and the note says so.
//
// Every request here is a read. Nothing is signed and nothing is sent to a chain.
//
// Names on the command line pick what to record, so one new fixture does not re-record the others: a provider
// (`pnpm fixtures:record coingecko`), a file (`pnpm fixtures:record coingecko/rwas-list.example.json`), the
// demo set (`pnpm fixtures:record demo`) or one demo scenario (`pnpm fixtures:record demo/large-trade`).
// Without a name, everything is recorded.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { DEFAULT_POLICY } from '../src/check/policy.js';
import { needsPoolList } from '../src/check/rules.js';
import { stockFor, tokensWithSymbol } from '../src/check/stock.js';
import { parseCoin, parseRwa, parseStockList, parseTokensMulti } from '../src/coingecko/parse.js';
import {
  coinPath,
  GECKOTERMINAL_ROOT,
  geckoterminalPath,
  poolsPath,
  rwaPath,
  STOCKS_PATH,
  tokenInfoPath,
  tokensPath,
} from '../src/coingecko/requests.js';
import type { RwaListItem } from '../src/coingecko/types.js';
import type { Fixture, FixtureMeta } from '../src/fixtures/envelope.js';
import { DEMO_SLIPPAGE_BPS, SCENARIOS } from '../src/fixtures/scenarios.js';
import { JUPITER_ROOT, orderPath } from '../src/quote/jupiter.js';
import { HERMES_ROOT, pythFeedsPath, pythLatestPath } from '../src/reference/requests.js';
import { knownToken, rawAmount } from '../src/tokens.js';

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

const COINGECKO_PUBLIC = 'https://api.coingecko.com/api/v3';
/** The copy-lint's words, built from pieces as scripts/copy-lint.mjs builds them. */
const REFUSED = new RegExp([['sa', 'fe'].join(''), ['sc', 'am'].join('')].join('|'), 'i');

/** One keyless GET, after a pause that keeps under the provider's limit. Throws on anything but HTTP 200. */
async function getLive(root: string, path: string, pauseMs: number): Promise<unknown> {
  await sleep(pauseMs);
  const res = await fetch(`${root}${path}`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${root} answered HTTP ${String(res.status)} for GET ${path}`);
  return res.json();
}

async function saveDemo(
  file: string,
  provider: FixtureMeta['provider'],
  source: string,
  path: string,
  body: unknown,
  note: string,
  origin: FixtureMeta['origin'] = 'live-recording',
): Promise<void> {
  if (REFUSED.test(JSON.stringify(body)))
    throw new Error(`${file}: the answer carries a word the copy-lint refuses`);
  await save(
    `demo/${file}`,
    { provider, origin, source, request: `GET ${path}`, recordedAt: new Date().toISOString(), note },
    body,
  );
}

/** The demo set: every answer the demo scenarios read, keyless and live. */
async function demo(): Promise<void> {
  const only = picked.filter((p) => p.startsWith('demo/')).map((p) => p.slice('demo/'.length));
  if (!wanted('demo') && only.length === 0) return;
  const scenarios = only.length === 0 ? SCENARIOS : SCENARIOS.filter((s) => only.includes(s.name));
  if (only.length > 0 && scenarios.length !== only.length) {
    throw new Error(`unknown scenario among ${only.join(', ')}`);
  }
  const keyless = 'Keyless.';
  const list = (await getLive(COINGECKO_PUBLIC, STOCKS_PATH, 0)) as unknown[];
  const kept = list.filter((item) => !REFUSED.test(JSON.stringify(item)));
  const left = list.filter((item) => REFUSED.test(JSON.stringify(item)));
  const leftStocks = parseStockList(left);
  if (only.length === 0)
    await saveDemo(
      'coingecko/rwas-list.json',
      'coingecko',
      COINGECKO_PUBLIC,
      STOCKS_PATH,
      kept,
      left.length === 0
        ? `The stocks Coingecko lists as real-world assets. ${keyless} All ${String(list.length)} entries, as Coingecko sent them.`
        : `The stocks Coingecko lists as real-world assets. ${keyless} A live excerpt: ${String(left.length)} of ${String(list.length)} entries are left out because their names carry a word this repository's copy-lint refuses; none of them is a stock any demo token's symbol could belong to. Every entry kept is as Coingecko sent it.`,
      left.length === 0 ? 'live-recording' : 'live-excerpt',
    );
  const stocks = parseStockList(kept);
  const assets = new Set<string>();
  for (const scenario of scenarios) {
    const pay = knownToken('USDC');
    if (pay === undefined) throw new Error('USDC is not a known token');
    let mint = knownToken(scenario.token)?.mint;
    if (mint === undefined && /^[a-z0-9-]+$/.test(scenario.token)) {
      const path = coinPath(scenario.token);
      const body = await getLive(COINGECKO_PUBLIC, path, 4_000);
      mint = parseCoin(body).solana?.mint;
      await saveDemo(
        `coingecko/coin.${scenario.token}.json`,
        'coingecko',
        COINGECKO_PUBLIC,
        path,
        body,
        `The coin entry of ${scenario.token}, for its Solana mint. ${keyless}`,
      );
    }
    mint ??= scenario.token;
    const multiPath = geckoterminalPath(tokensPath('solana', [mint, pay.mint]));
    const multi = await getLive(GECKOTERMINAL_ROOT, multiPath, 7_000);
    await saveDemo(
      `geckoterminal/tokens-multi.${scenario.name}.json`,
      'geckoterminal',
      GECKOTERMINAL_ROOT,
      multiPath,
      multi,
      `Market data of the token bought and USDC (scenario ${scenario.name}). ${keyless}`,
    );
    const multiAt = new Date().toISOString();
    const markets = parseTokensMulti(multi, 'solana');
    const sourced = {
      value: markets,
      provenance: {
        provider: 'geckoterminal' as const,
        endpoint: multiPath,
        fetchedAt: multiAt,
        mode: 'live' as const,
      },
    };
    // a check runs on the clock of the quote, recorded within a minute or so
    const checkAt = new Date(Date.now() + 120_000);
    for (const address of [mint, pay.mint]) {
      const market = markets.find((t) => t.address === address);
      if (!needsPoolList(market, sourced, DEFAULT_POLICY, checkAt)) continue;
      const poolsAt = geckoterminalPath(poolsPath('solana', address));
      const pools = await getLive(GECKOTERMINAL_ROOT, poolsAt, 7_000);
      await saveDemo(
        `geckoterminal/pools.${scenario.name}.${address === mint ? 'bought' : 'sold'}.json`,
        'geckoterminal',
        GECKOTERMINAL_ROOT,
        poolsAt,
        pools,
        `The pools that trade ${address} (scenario ${scenario.name}): its top pools show no recent trade. ${keyless}`,
      );
    }
    const infoPath = geckoterminalPath(tokenInfoPath('solana', mint));
    const info = await getLive(GECKOTERMINAL_ROOT, infoPath, 7_000);
    await saveDemo(
      `geckoterminal/token-info.${scenario.name}.json`,
      'geckoterminal',
      GECKOTERMINAL_ROOT,
      infoPath,
      info,
      `Holders and security flags of the token bought (scenario ${scenario.name}). ${keyless}`,
    );
    const symbol = markets.find((t) => t.address === mint)?.symbol ?? '';
    const stock: RwaListItem | undefined = stockFor(symbol, stocks);
    if (stockFor(symbol, leftStocks) !== undefined && stock === undefined) {
      throw new Error(`${symbol} could belong to a stock the excerpt leaves out`);
    }
    if (stock !== undefined && !assets.has(stock.id)) {
      assets.add(stock.id);
      const path = rwaPath(stock.id);
      const body = await getLive(COINGECKO_PUBLIC, path, 4_000);
      await saveDemo(
        `coingecko/rwa.${stock.id}.json`,
        'coingecko',
        COINGECKO_PUBLIC,
        path,
        body,
        `The real-world asset ${stock.id} with its tokens and their market price. ${keyless}`,
      );
      if (tokensWithSymbol(parseRwa(body), symbol).length > 0) await pyth(stock.symbol);
    }
    const order = orderPath({
      inputMint: pay.mint,
      outputMint: mint,
      amount: rawAmount(scenario.size, pay.decimals),
      slippageBps: DEMO_SLIPPAGE_BPS,
    });
    const quote = await getLive(JUPITER_ROOT, order, 2_500);
    await saveDemo(
      `jupiter/order.${scenario.name}.json`,
      'jupiter',
      'https://api.jup.ag/swap/v2/order',
      order,
      quote,
      `Swap ${scenario.size} USDC for ${scenario.token} (scenario ${scenario.name}). ${keyless} Quote only: no taker, so no transaction.`,
    );
  }
}

/** Pyth's equity feeds for a ticker, and the latest price of its US feed when Hermes answers without a key. */
async function pyth(ticker: string): Promise<void> {
  const feedsPath = pythFeedsPath(ticker);
  const feeds = await getLive(HERMES_ROOT, feedsPath, 1_000);
  const t = ticker.toUpperCase();
  await saveDemo(
    `pyth/feeds.${t.toLowerCase()}.json`,
    'pyth',
    HERMES_ROOT,
    feedsPath,
    feeds,
    `Pyth's equity price feeds for ${t}. Keyless.`,
  );
  const us = (feeds as unknown[]).find((f) => rec(rec(f)['attributes'])['symbol'] === `Equity.US.${t}/USD`);
  const id = rec(us)['id'];
  if (typeof id !== 'string') throw new Error(`Pyth has no Equity.US.${t}/USD feed`);
  const latestPath = pythLatestPath(id);
  try {
    const latest = await getLive(HERMES_ROOT, latestPath, 1_000);
    await saveDemo(
      `pyth/latest.${t.toLowerCase()}.json`,
      'pyth',
      HERMES_ROOT,
      latestPath,
      latest,
      `The latest price of Equity.US.${t}/USD. Keyless.`,
    );
  } catch (e) {
    console.warn(
      `not recorded: the latest Pyth price of ${t} (${e instanceof Error ? e.message : 'unknown'})`,
    );
  }
}

if (picked.length === 0 || !picked.every((p) => p === 'demo' || p.startsWith('demo/'))) {
  await jupiter();
  await solana();
  await coingeckoExamples();
}
await demo();
