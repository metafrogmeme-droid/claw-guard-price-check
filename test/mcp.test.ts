// The MCP server: its two tools, price_check and verify_receipt, through the SDK's own client over an in-memory
// transport, and once over stdio as a separate process. Fixture mode runs on the demo set; the devnet node is in
// memory. No network.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';

import { anchorJournal } from '../src/app/anchor-journal.js';
import { signerFromSecretText } from '../src/chain/solana/key-env.js';
import { DEFAULT_POLICY, USDC_MINT } from '../src/check/policy.js';
import { BLOCKED_PREFIX, LINE_PATTERN, NEEDS_OK_PREFIX } from '../src/check/wording.js';
import { SCENARIOS } from '../src/fixtures/scenarios.js';
import {
  createMcpServer,
  MCP_FIXTURE_JOURNAL,
  MCP_LIVE_JOURNAL,
  mcpOptions,
  type McpContext,
} from '../src/mcp/server.js';
import { PRICE_CHECK_TOOL, priceCheckInput, VERIFY_RECEIPT_TOOL } from '../src/mcp/tool.js';
import { Journal } from '../src/receipts/journal.js';
import { DEMO_FIXTURES, FIXTURE_DATA, fixtureRuntime, loadDemoFixtures } from '../src/runtime.js';
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT } from '../src/sourced.js';
import { WSOL_MINT } from '../src/tokens.js';
import { INPUT_FIELDS } from '../src/app/input.js';
import { fakeDevnet, throwawayKey, type FakeDevnet } from './fixtures/solana/devnet.js';

const tempPath = async (): Promise<string> =>
  join(await mkdtemp(join(tmpdir(), 'cgpc-mcp-')), 'receipts.jsonl');

async function context(node: FakeDevnet = fakeDevnet(), env = {}): Promise<McpContext> {
  return {
    runtime: fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES)),
    policy: DEFAULT_POLICY,
    journal: await Journal.open(await tempPath()),
    node: () => node,
    env,
  };
}

/** A client connected to a server over an in-memory transport. */
async function connect(ctx: McpContext): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(ctx).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  return client;
}

interface Answer {
  isError: boolean;
  text: string;
  structured: Record<string, unknown> | undefined;
}

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<Answer> {
  const r = await client.callTool({ name, arguments: args });
  const content = r.content as { type: string; text: string }[];
  return {
    isError: r.isError === true,
    text: content.map((c) => c.text).join('\n'),
    structured: r.structuredContent as Record<string, unknown> | undefined,
  };
}

const checkLinesIn = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(
      (l) =>
        LINE_PATTERN.test(l) ||
        l.startsWith('Allowed:') ||
        l.startsWith(NEEDS_OK_PREFIX.trim()) ||
        l.startsWith(BLOCKED_PREFIX.trim()),
    );

describe('tool descriptors', () => {
  it('price_check: says the three lines, takes a token and a size or two mints and a raw amount', () => {
    expect(PRICE_CHECK_TOOL.name).toBe('price_check');
    for (const words of ['Allowed: within your limits', 'Needs your OK:', 'Blocked by your rule:']) {
      expect(PRICE_CHECK_TOOL.description).toContain(words);
    }
    const schema = PRICE_CHECK_TOOL.inputSchema;
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual([
      'amount',
      'inputMint',
      'outputMint',
      'quote',
      'side',
      'size',
      'slippageBps',
      'token',
      'with',
    ]);
    expect(Object.keys(schema.properties).sort()).toEqual([...INPUT_FIELDS].sort());
    expect(schema.properties['inputMint']).toMatchObject({
      type: 'string',
      pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$',
    });
    expect(schema.properties['amount']).toMatchObject({ type: 'string', pattern: '^[1-9][0-9]*$' });
    expect(schema.properties['side']).toMatchObject({ enum: ['buy', 'sell'] });
    expect(schema.properties['slippageBps']).toMatchObject({ type: 'integer', minimum: 0, maximum: 10000 });
    for (const property of Object.values(schema.properties))
      expect(property['description']).toEqual(expect.any(String));
  });

  it('verify_receipt: takes a receipt by sequence number or hash, and offline', () => {
    expect(VERIFY_RECEIPT_TOOL.name).toBe('verify_receipt');
    expect(Object.keys(VERIFY_RECEIPT_TOOL.inputSchema.properties).sort()).toEqual(['offline', 'receipt']);
    expect(VERIFY_RECEIPT_TOOL.inputSchema.additionalProperties).toBe(false);
  });

  it('reads the input of price_check, or says what does not fit', () => {
    expect(priceCheckInput({ token: 'tesla-xstock', size: '50' })).toEqual({
      token: 'tesla-xstock',
      size: '50',
    });
    expect(
      priceCheckInput({
        token: 'SOL',
        size: '1.5',
        side: 'sell',
        with: 'USDT',
        slippageBps: 30,
        quote: { a: 1 },
      }),
    ).toEqual({ token: 'SOL', size: '1.5', side: 'sell', with: 'USDT', slippageBps: 30, quote: { a: 1 } });
    expect(priceCheckInput({ inputMint: USDC_MINT, outputMint: WSOL_MINT, amount: '500000000' })).toEqual({
      inputMint: USDC_MINT,
      outputMint: WSOL_MINT,
      amount: 500_000_000n,
    });
    const bad: unknown[] = [
      null,
      'price_check',
      {},
      { token: 'SOL' },
      { size: '5' },
      { token: 'SOL', size: 5 },
      { token: 'SOL', size: 'ten' },
      { token: 'SOL', size: '5', side: 'hold' },
      { token: 'SOL', size: '5', inputMint: USDC_MINT },
      { inputMint: USDC_MINT, outputMint: WSOL_MINT },
      { inputMint: USDC_MINT, outputMint: WSOL_MINT, amount: 100 },
      { inputMint: USDC_MINT, outputMint: WSOL_MINT, amount: '0' },
      { inputMint: USDC_MINT, outputMint: WSOL_MINT, amount: '1', side: 'sell' },
      { inputMint: 'nope', outputMint: WSOL_MINT, amount: '1' },
      { token: 'SOL', size: '5', slippageBps: 10_001 },
      { token: 'SOL', size: '5', slippageBps: 1.5 },
      { token: 'SOL', size: '5', quote: 'trust me' },
      { token: 'SOL', size: '5', extra: true },
    ];
    for (const args of bad) expect(typeof priceCheckInput(args), JSON.stringify(args)).toBe('string');
  });
});

describe('the server', () => {
  it('lists its two tools', async () => {
    const client = await connect(await context());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['price_check', 'verify_receipt']);
    expect(tools[0]?.inputSchema).toEqual(PRICE_CHECK_TOOL.inputSchema);
    await client.close();
  });

  it('price_check answers each demo swap with its line first, says fixture data, and writes a receipt', async () => {
    const ctx = await context();
    const client = await connect(ctx);
    for (const s of SCENARIOS) {
      const a = await call(client, 'price_check', { token: s.token, size: s.size });
      expect(a.isError, s.name).toBe(false);
      const line = a.text.split('\n')[0] ?? '';
      expect(line).toMatch(LINE_PATTERN);
      expect(checkLinesIn(a.text)).toEqual([line]);
      expect(a.text).toContain(`Data: ${FIXTURE_DATA}`);
      // the Coingecko credit in the text and in the structured content, first; GeckoTerminal's where it answered
      const lines = a.text.split('\n');
      expect(lines[lines.indexOf('Data from:') + 1], s.name).toBe(
        '  Powered by Coingecko API: https://www.coingecko.com/en/api',
      );
      expect(a.text).toMatch(/On-chain data provided by GeckoTerminal/);
      expect(a.structured).toMatchObject({
        line,
        data: FIXTURE_DATA,
        receipt: { journal: ctx.journal.path },
      });
      const credits = a.structured?.['credits'] as unknown[];
      expect(credits[0], s.name).toEqual(COINGECKO_CREDIT);
      expect(credits, s.name).toContainEqual(GECKOTERMINAL_CREDIT);
    }
    expect(ctx.journal.receipts).toHaveLength(SCENARIOS.length);
    await client.close();
  });

  it('price_check: input that does not fit, or a swap with no recording, is an error result with no line', async () => {
    const client = await connect(await context());
    const bad = await call(client, 'price_check', { token: 'SOL' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/^invalid input: /);
    const none = await call(client, 'price_check', { token: 'solana', size: '499' });
    expect(none.isError).toBe(true);
    for (const s of SCENARIOS) expect(none.text).toContain(`${s.token} --size ${s.size}`);
    for (const a of [bad, none]) expect(checkLinesIn(a.text)).toEqual([]);
    await client.close();
  });

  it('verify_receipt: offline, then with the devnet anchor that covers the receipt', async () => {
    const node = fakeDevnet();
    const ctx = await context(node);
    const client = await connect(ctx);
    await call(client, 'price_check', { token: 'tesla-xstock', size: '50' });
    const offline = await call(client, 'verify_receipt', { offline: true });
    expect(offline.isError).toBe(false);
    expect(offline.text.split('\n')[0]).toBe(
      `Verified offline: receipt 0 of ${ctx.journal.path}, its hash chain and line only; its devnet anchor was not looked at`,
    );
    expect(offline.structured).toMatchObject({ ok: true, data: FIXTURE_DATA, anchor: { status: 'skipped' } });

    const unanchored = await call(client, 'verify_receipt', {});
    expect(unanchored.structured).toMatchObject({ ok: false, anchor: { status: 'unanchored' } });

    const signer = signerFromSecretText(throwawayKey().text);
    const a = await anchorJournal(ctx.journal, { rpc: node, signer, sleep: () => Promise.resolve() });
    expect(a.kind).toBe('anchored');
    const verified = await call(client, 'verify_receipt', { receipt: '0' });
    expect(verified.text.split('\n')[0]).toBe(
      `Verified: receipt 0 of ${ctx.journal.path}, with its anchor on Solana devnet`,
    );
    expect(verified.structured).toMatchObject({ ok: true, anchor: { status: 'verified', anchoredSeq: 0 } });
    expect(checkLinesIn(verified.text)).toEqual([]);

    for (const args of [{ receipt: '9' }, { receipt: 7 }, { offline: 'yes' }, { extra: 1 }]) {
      const r = await call(client, 'verify_receipt', args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
    }
    await client.close();
  });

  it('an unknown tool, or an error inside a tool, is an error result with any key scrubbed', async () => {
    const secret = ['a', 'stub', 'key', 'value'].join('-');
    const ctx = await context(fakeDevnet(), { COINGECKO_API_KEY: secret });
    const broken: McpContext = {
      ...ctx,
      runtime: {
        ...ctx.runtime,
        clockFor: () => {
          throw new Error(`clock broke near ${secret}`);
        },
      },
    };
    const client = await connect(broken);
    const r = await call(client, 'price_check', { token: 'tesla-xstock', size: '50' });
    expect(r.isError).toBe(true);
    expect(r.text).toBe('the check could not run: clock broke near [key]');
    await expect(client.callTool({ name: 'sign_swap', arguments: {} })).resolves.toMatchObject({
      isError: true,
    });
    await client.close();
  });
});

describe('server options', () => {
  it('reads --fixtures, --journal, --policy and --rpc, and refuses anything else', () => {
    expect(mcpOptions([])).toEqual({
      fixtures: false,
      journal: MCP_LIVE_JOURNAL,
      policy: undefined,
      rpc: 'https://api.devnet.solana.com',
    });
    expect(mcpOptions(['--fixtures'])).toMatchObject({ fixtures: true, journal: MCP_FIXTURE_JOURNAL });
    expect(
      mcpOptions(['--journal', 'j.jsonl', '--policy', 'p.json', '--rpc', 'http://localhost:8899']),
    ).toEqual({
      fixtures: false,
      journal: 'j.jsonl',
      policy: 'p.json',
      rpc: 'http://localhost:8899',
    });
    expect(MCP_LIVE_JOURNAL).toBe(join('runs', 'mcp-receipts.jsonl'));
    expect(MCP_FIXTURE_JOURNAL).toBe(join('runs', 'mcp-fixture-receipts.jsonl'));
    for (const argv of [['--json'], ['check'], ['--journal']]) expect(typeof mcpOptions(argv)).toBe('string');
    // and from the environment, where an option given wins
    const env = { PRICE_CHECK_FIXTURES: '1', SOLANA_RPC_URL: 'http://127.0.0.1:8899' };
    expect(mcpOptions([], env)).toMatchObject({
      fixtures: true,
      journal: MCP_FIXTURE_JOURNAL,
      rpc: 'http://127.0.0.1:8899',
    });
    expect(mcpOptions(['--rpc', 'http://127.0.0.1:9900'], env)).toMatchObject({
      rpc: 'http://127.0.0.1:9900',
    });
  });
});

describe('over stdio', () => {
  it('runs as its own process: initialize, list the tools, and answer a demo swap in fixture mode', async () => {
    const journal = await tempPath();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', join('src', 'mcp', 'main.ts'), '--fixtures', '--journal', journal],
      stderr: 'pipe',
    });
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(transport);
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['price_check', 'verify_receipt']);
    const a = await call(client, 'price_check', { token: 'solana', size: '500' });
    expect(a.text.split('\n')[0]).toBe('Needs your OK: HOLDERS_ABOVE_OK, TRADE_SIZE_ABOVE_OK');
    expect(a.structured).toMatchObject({ data: FIXTURE_DATA, receipt: { seq: 0, journal } });
    await client.close();
  }, 30_000);
});
