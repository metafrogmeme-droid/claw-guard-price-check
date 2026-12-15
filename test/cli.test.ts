// The CLI: check, anchor and verify, end to end through runCli. Fixture mode runs on the demo set; live mode on
// the test world. The devnet node is in memory and the anchor key is made in the test. Every journal is in a
// temporary folder. No network.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MAINNET_GENESIS_HASH } from '../src/chain/solana/network.js';
import { DEFAULT_POLICY, USDC_MINT } from '../src/check/policy.js';
import { ALLOWED_LINE, BLOCKED_PREFIX, LINE_PATTERN, NEEDS_OK_PREFIX } from '../src/check/wording.js';
import { DEVNET_RPC, EXIT, runCli, USAGE, type CliDeps, type CliIo } from '../src/cli/run.js';
import { SCENARIOS } from '../src/fixtures/scenarios.js';
import { readJournal } from '../src/receipts/journal.js';
import { FIXTURE_DATA, FIXTURE_JOURNAL, LIVE_JOURNAL, type Runtime } from '../src/runtime.js';
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT } from '../src/sourced.js';
import { WSOL_MINT } from '../src/tokens.js';
import { session, TSLAX, world } from './fixtures/check/world.js';
import { fakeDevnet, throwawayKey, type FakeDevnet } from './fixtures/solana/devnet.js';

/** The line each demo scenario gives on its recording, under the default policy (as in runtime.test.ts). */
const LINES: Readonly<Record<string, string>> = {
  'stock-token': 'Needs your OK: HOLDERS_ABOVE_OK, STOCK_REFERENCE_UNAVAILABLE',
  'stock-lookalike': 'Blocked by your rule: STOCK_TOKEN_NOT_LISTED',
  'thin-new-token': 'Blocked by your rule: LIQUIDITY_TOO_THIN',
  'young-token': 'Blocked by your rule: PRICE_GAP_TOO_WIDE',
  'large-trade': 'Needs your OK: HOLDERS_ABOVE_OK, TRADE_SIZE_ABOVE_OK',
};

/** True when any line of the text reads as one of the three check lines or starts like one. */
function checkLinesIn(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(
      (l) =>
        LINE_PATTERN.test(l) ||
        l.startsWith('Allowed:') ||
        l.startsWith(NEEDS_OK_PREFIX.trim()) ||
        l.startsWith(BLOCKED_PREFIX.trim()),
    );
}

interface Run {
  code: number;
  out: string;
  err: string;
}

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'cgpc-cli-'));
}

/** Run the CLI with captured output. */
async function cli(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
  deps: Partial<CliDeps> = {},
): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = { out: (l) => out.push(l), err: (l) => err.push(l), env, deps };
  const code = await runCli(argv, io);
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** A live runtime over the test world, with the notes a keyless run prints. */
async function worldRuntime(): Promise<Runtime> {
  const w = world();
  const s = await session(w);
  return {
    mode: 'live',
    label: undefined,
    coingecko: s.coingecko,
    quotes: s.quotes,
    pyth: s.pyth,
    journalPath: s.journal.path,
    notes: ['Coingecko: no COINGECKO_API_KEY, so the public API with backoff'],
    clockFor: () => new Date(w.now),
  };
}

const devnetDeps = (node: FakeDevnet): Partial<CliDeps> => ({
  rpc: () => node,
  sleep: () => Promise.resolve(),
});

describe('CLI basics', () => {
  it('has the exit codes of the plan', () => {
    expect(EXIT).toEqual({ allowed: 0, error: 1, usage: 2, needsOk: 10, blocked: 20 });
  });

  it('--help prints the commands, their options, the env vars and the exit codes, and no check line', async () => {
    for (const argv of [['--help'], ['-h'], ['help']]) {
      const r = await cli(argv);
      expect(r.code).toBe(EXIT.allowed);
      expect(r.out).toBe(USAGE);
      expect(r.err).toBe('');
    }
    for (const word of [
      'check <token> --size N',
      'check --in <mint> --out <mint> --amount <raw>',
      '--with',
      '--sell',
      '--slippage-bps',
      '--quote',
      '--policy',
      '--fixtures',
      '--journal',
      '--json',
      'anchor',
      'verify',
      '--receipt',
      '--offline',
      '--rpc',
      'COINGECKO_DEMO_API_KEY',
      'COINGECKO_PRO_API_KEY',
      'COINGECKO_API_KEY',
      'COINGECKO_API_PLAN',
      'Demo API',
      'PYTH_API_KEY',
      'SOLANA_ANCHOR_SECRET_KEY',
      FIXTURE_DATA,
    ]) {
      expect(USAGE).toContain(word);
    }
    expect(USAGE).toMatch(/0 allowed, 10 needs your OK, 20 blocked/);
    expect(checkLinesIn(USAGE)).toEqual([]);
  });

  it('without a command, or with one it does not know: a usage error on stderr, exit 2', async () => {
    for (const argv of [[], ['buy'], ['--verbose']]) {
      const r = await cli(argv);
      expect(r.code, argv.join(' ')).toBe(EXIT.usage);
      expect(r.err).toMatch(/usage/i);
      expect(r.out).toBe('');
    }
  });

  it('uses the journals and the devnet node of the plan by default', () => {
    expect(LIVE_JOURNAL).toBe(join('runs', 'receipts.jsonl'));
    expect(FIXTURE_JOURNAL).toBe(join('runs', 'fixture-receipts.jsonl'));
    expect(DEVNET_RPC).toBe('https://api.devnet.solana.com');
  });
});

describe('settings from the environment', () => {
  it('reads PRICE_CHECK_FIXTURES, PRICE_CHECK_JOURNAL and SOLANA_RPC_URL; an option given wins', async () => {
    const dir = await tempDir();
    const journal = join(dir, 'from-env.jsonl');
    const env = {
      PRICE_CHECK_FIXTURES: '1',
      PRICE_CHECK_JOURNAL: journal,
      SOLANA_RPC_URL: 'http://127.0.0.1:8899',
    };
    const r = await cli(['check', 'solana', '--size', '500'], env);
    expect(r.out.split('\n')[1]).toBe(`Data: ${FIXTURE_DATA}: recorded answers, not live prices`);
    expect(await readJournal(journal)).toHaveLength(1);

    const urls: string[] = [];
    const node = fakeDevnet();
    const rpc = (url: string): FakeDevnet => {
      urls.push(url);
      return node;
    };
    await cli(['verify'], env, { rpc });
    await cli(['verify', '--rpc', 'http://127.0.0.1:9900'], env, { rpc });
    expect(urls).toEqual(['http://127.0.0.1:8899', 'http://127.0.0.1:9900']);

    const other = join(dir, 'other.jsonl');
    await cli(['check', 'solana', '--size', '500', '--journal', other], env);
    expect(await readJournal(other)).toHaveLength(1);
    // only "1" turns fixture mode on
    const modes: string[] = [];
    await cli(
      ['check', 'solana', '--size', '500', '--journal', other],
      { PRICE_CHECK_FIXTURES: 'yes' },
      {
        runtime: (mode) => {
          modes.push(mode);
          return Promise.reject(new Error('stop here'));
        },
      },
    );
    expect(modes).toEqual(['live']);
  });
});

describe('check', () => {
  it('fixture mode: each demo swap gives its line first, says fixture data, and exits by its outcome', async () => {
    const dir = await tempDir();
    const journal = join(dir, 'receipts.jsonl');
    for (const s of SCENARIOS) {
      const r = await cli(['check', s.token, '--size', s.size, '--fixtures', '--journal', journal]);
      const line = LINES[s.name] ?? '';
      expect(r.out.split('\n')[0], s.name).toBe(line);
      expect(r.code, s.name).toBe(line.startsWith('Blocked') ? EXIT.blocked : EXIT.needsOk);
      expect(r.out.split('\n')[1]).toBe(`Data: ${FIXTURE_DATA}: recorded answers, not live prices`);
      // Coingecko's data, from its own API or from GeckoTerminal (Coingecko's onchain service): every answer
      // carries the Coingecko credit, first, and the GeckoTerminal credit where GeckoTerminal answered
      const lines = r.out.split('\n');
      expect(lines[lines.indexOf('Data from:') + 1], s.name).toBe(
        '  Powered by Coingecko API: https://www.coingecko.com/en/api',
      );
      expect(r.out).toContain(`${GECKOTERMINAL_CREDIT.text}: ${GECKOTERMINAL_CREDIT.url}`);
      expect(r.out).toMatch(new RegExp(`Receipt \\d+: [0-9a-f]{64} in ${journal} \\(fixture data\\)$`));
      expect(checkLinesIn(r.out), s.name).toEqual([line]);
      expect(r.err).toBe('');
    }
    const receipts = await readJournal(journal);
    expect(receipts.map((x) => x.data['line'])).toEqual(SCENARIOS.map((s) => LINES[s.name]));
    expect(receipts.every((x) => x.data['data'] === FIXTURE_DATA)).toBe(true);
  });

  it('fixture mode: the same swap given as two mints and a raw amount, and as JSON', async () => {
    const journal = join(await tempDir(), 'receipts.jsonl');
    const mints = ['--in', USDC_MINT, '--out', WSOL_MINT, '--amount', '500000000', '--slippage-bps', '50'];
    const r = await cli(['check', ...mints, '--fixtures', '--journal', journal]);
    expect(r.out.split('\n')[0]).toBe(LINES['large-trade']);
    expect(r.out).toContain('Swap: swap 500000000 raw units of USDC for SOL');

    const j = await cli(['check', 'SOL', '--size', '500', '--fixtures', '--json', '--journal', journal]);
    expect(j.code).toBe(EXIT.needsOk);
    const json = JSON.parse(j.out) as Record<string, unknown>;
    expect(json).toMatchObject({
      line: LINES['large-trade'],
      outcome: 'needs_ok',
      data: FIXTURE_DATA,
      swap: `buy SOL (${WSOL_MINT}) with 500 USDC`,
      receipt: { seq: 1, journal },
    });
    expect(json['credits']).toEqual([COINGECKO_CREDIT, GECKOTERMINAL_CREDIT]);
  });

  it('fixture mode, --json: every demo swap carries the Coingecko credit, first', async () => {
    const journal = join(await tempDir(), 'receipts.jsonl');
    for (const s of SCENARIOS) {
      const j = await cli(['check', s.token, '--size', s.size, '--fixtures', '--json', '--journal', journal]);
      const credits = (JSON.parse(j.out) as { credits: unknown[] }).credits;
      expect(credits[0], s.name).toEqual({
        text: 'Powered by Coingecko API',
        url: 'https://www.coingecko.com/en/api',
      });
      expect(credits, s.name).toContainEqual(GECKOTERMINAL_CREDIT);
    }
  });

  it('fixture mode: a swap with no recording is a usage error that lists the demo swaps', async () => {
    const r = await cli([
      'check',
      'solana',
      '--size',
      '499',
      '--fixtures',
      '--journal',
      join(await tempDir(), 'r'),
    ]);
    expect(r.code).toBe(EXIT.usage);
    expect(r.out).toBe('');
    expect(r.err).toContain(FIXTURE_DATA);
    for (const s of SCENARIOS) expect(r.err).toContain(`${s.token} --size ${s.size}`);
  });

  it('runs under the policy file it is given', async () => {
    const dir = await tempDir();
    const policy = join(dir, 'policy.json');
    await writeFile(policy, JSON.stringify({ ...DEFAULT_POLICY, tradeSizeNeedsOkUsd: 900 }));
    const r = await cli([
      'check',
      'solana',
      '--size',
      '500',
      '--fixtures',
      '--policy',
      policy,
      '--journal',
      join(dir, 'r'),
    ]);
    expect(r.out.split('\n')[0]).toBe('Needs your OK: HOLDERS_ABOVE_OK');
    await writeFile(policy, JSON.stringify({ ...DEFAULT_POLICY, paused: 'no' }));
    const bad = await cli(['check', 'solana', '--size', '500', '--fixtures', '--policy', policy]);
    expect(bad.code).toBe(EXIT.usage);
    expect(bad.err).toMatch(/--policy/);
    const missing = await cli([
      'check',
      'solana',
      '--size',
      '500',
      '--fixtures',
      '--policy',
      join(dir, 'none.json'),
    ]);
    expect(missing.code).toBe(EXIT.usage);
  });

  it('checks the quote it is given instead of fetching one', async () => {
    const dir = await tempDir();
    const quote = join(dir, 'quote.json');
    await writeFile(quote, JSON.stringify({ quotedAt: '2026-12-12T17:00:00.000Z', inAmount: 'many' }));
    const r = await cli([
      'check',
      'solana',
      '--size',
      '500',
      '--quote',
      quote,
      '--fixtures',
      '--journal',
      join(dir, 'r'),
    ]);
    expect(r.code).toBe(EXIT.blocked);
    expect(r.out.split('\n')[0]).toMatch(/^Blocked by your rule: /);
    await writeFile(quote, 'not json');
    const bad = await cli(['check', 'solana', '--size', '500', '--quote', quote, '--fixtures']);
    expect(bad.code).toBe(EXIT.usage);
    expect(bad.err).toMatch(/--quote .* JSON/);
  });

  it('live: the line first and no fixture label; what runs keyless is said on stderr', async () => {
    const rt = await worldRuntime();
    const journal = join(await tempDir(), 'receipts.jsonl');
    const modes: string[] = [];
    const r = await cli(
      ['check', TSLAX, '--size', '50', '--journal', journal],
      {},
      {
        runtime: (mode) => {
          modes.push(mode);
          return Promise.resolve(rt);
        },
      },
    );
    expect(modes).toEqual(['live']);
    expect(r.code).toBe(EXIT.allowed);
    expect(r.out.split('\n')[0]).toBe(ALLOWED_LINE);
    expect(r.out).not.toContain(FIXTURE_DATA);
    expect(r.err).toBe('note: Coingecko: no COINGECKO_API_KEY, so the public API with backoff');
  });

  it('refuses a missing, repeated, unknown or malformed option with exit 2, and prints no line', async () => {
    const base = ['--in', USDC_MINT, '--out', WSOL_MINT, '--amount', '1'];
    const argvs = [
      ['check'],
      ['check', 'solana'],
      ['check', '--size', '5'],
      ['check', 'solana', 'bitcoin', '--size', '5'],
      ['check', 'solana', '--size', '5', ...base],
      ['check', '--in', USDC_MINT, '--out', WSOL_MINT],
      ['check', ...base, '--sell'],
      ['check', ...base, '--with', 'USDT'],
      ['check', ...base, '--in', USDC_MINT],
      ['check', ...base, '--nope'],
      ['check', '--in', 'nope', '--out', WSOL_MINT, '--amount', '1'],
      ['check', '--in', USDC_MINT, '--out', USDC_MINT, '--amount', '1'],
      ['check', ...base.slice(0, 4), '--amount', '0'],
      ['check', ...base.slice(0, 4), '--amount', '1.5'],
      ['check', ...base.slice(0, 4), '--amount', '18446744073709551616'],
      ['check', ...base, '--slippage-bps', '10001'],
      ['check', ...base, '--slippage-bps', 'x'],
      ['check', ...base, '--slippage-bps'],
      ['check', ...base, '--policy'],
      ['check', 'solana', '--size', '1.0000000001', '--fixtures'],
      ['check', 'not a token!', '--size', '1', '--fixtures'],
    ];
    for (const argv of argvs) {
      const r = await cli(argv);
      expect(r.code, argv.join(' ')).toBe(EXIT.usage);
      expect(r.err.length, argv.join(' ')).toBeGreaterThan(0);
      expect(r.out, argv.join(' ')).toBe('');
      expect(checkLinesIn(r.err), argv.join(' ')).toEqual([]);
    }
  });

  it('a journal that does not verify is not extended: exit 1, and no line', async () => {
    const journal = join(await tempDir(), 'receipts.jsonl');
    await cli(['check', 'solana', '--size', '500', '--fixtures', '--journal', journal]);
    await writeFile(
      journal,
      (await readFile(journal, 'utf8')).replace('"outcome":"needs_ok"', '"outcome":"allowed"'),
    );
    const r = await cli(['check', 'solana', '--size', '500', '--fixtures', '--journal', journal]);
    expect(r.code).toBe(EXIT.error);
    expect(r.out).toBe('');
    expect(r.err).toMatch(/does not verify/);
  });
});

describe('anchor and verify', () => {
  async function journalWithChecks(): Promise<string> {
    const journal = join(await tempDir(), 'receipts.jsonl');
    for (const s of SCENARIOS.slice(0, 2))
      await cli(['check', s.token, '--size', s.size, '--fixtures', '--journal', journal]);
    return journal;
  }

  it('anchor fails clearly without SOLANA_ANCHOR_SECRET_KEY, or with a value that is not a key, and sends nothing', async () => {
    const node = fakeDevnet();
    const journal = await journalWithChecks();
    const missing = await cli(['anchor', '--journal', journal], {}, devnetDeps(node));
    expect(missing.code).toBe(EXIT.error);
    expect(missing.err).toMatch(/SOLANA_ANCHOR_SECRET_KEY is not set\. Put a throwaway devnet key in it/);
    const secret = ['not', 'a', 'key', 'at', 'all'].join('-');
    const bad = await cli(
      ['anchor', '--journal', journal],
      { SOLANA_ANCHOR_SECRET_KEY: secret },
      devnetDeps(node),
    );
    expect(bad.code).toBe(EXIT.error);
    expect(bad.err).toMatch(/SOLANA_ANCHOR_SECRET_KEY is not a Solana secret key/);
    expect(`${bad.out}${bad.err}`).not.toContain(secret);
    expect(node.calls).toEqual([]);
  });

  it('anchors the head on devnet, prints the explorer link, and verify then finds that anchor', async () => {
    const node = fakeDevnet();
    const key = throwawayKey();
    const env = { SOLANA_ANCHOR_SECRET_KEY: key.text };
    const journal = await journalWithChecks();
    const a = await cli(['anchor', '--journal', journal], env, devnetDeps(node));
    expect(a.code).toBe(EXIT.allowed);
    const sig = /explorer: https:\/\/explorer\.solana\.com\/tx\/(\w+)\?cluster=devnet/.exec(a.out)?.[1];
    expect(sig).toBeDefined();
    expect(a.out.split('\n')[0]).toBe(`Anchored on Solana devnet: receipt 1 of ${journal}`);
    expect(a.out).toContain(
      `signed by: ${key.address} (the throwaway devnet key in SOLANA_ANCHOR_SECRET_KEY)`,
    );
    expect(a.out).toMatch(/memo: cgpc1 seq=1 root=[0-9a-f]{64}/);
    expect(a.out).toMatch(/anchor receipt: 2, [0-9a-f]{64}/);
    expect(`${a.out}${a.err}`).not.toContain(key.text);
    expect(checkLinesIn(a.out)).toEqual([]);

    const again = await cli(['anchor', '--journal', journal], env, devnetDeps(node));
    expect(again.code).toBe(EXIT.allowed);
    expect(again.out).toBe(`Nothing new to anchor: receipt 2 of ${journal} is the anchor of receipt 1`);

    const v = await cli(['verify', '--journal', journal], {}, devnetDeps(node));
    expect(v.code).toBe(EXIT.allowed);
    expect(v.out.split('\n')[0]).toBe(`Verified: receipt 1 of ${journal}, with its anchor on Solana devnet`);
    expect(v.out).toContain(`line: "${LINES['stock-lookalike'] ?? ''}" follows from its codes`);
    expect(v.out).toContain('data: fixture data');
    expect(v.out).toContain('hash chain: 3 receipts, every hash and link verifies');
    expect(v.out).toContain(
      `anchor: receipt 2 put the hash of receipt 1 on devnet in transaction ${sig ?? ''}`,
    );
    expect(checkLinesIn(v.out)).toEqual([]);

    const first = await cli(
      ['verify', '--journal', journal, '--receipt', '0', '--json'],
      {},
      devnetDeps(node),
    );
    expect(first.code).toBe(EXIT.allowed);
    expect(JSON.parse(first.out)).toMatchObject({
      ok: true,
      journal,
      receipt: { seq: 0, kind: 'check' },
      data: FIXTURE_DATA,
      anchor: { status: 'verified', anchoredSeq: 1, signature: sig },
    });

    node.calls.length = 0;
    const offline = await cli(['verify', '--journal', journal, '--offline'], {}, devnetDeps(node));
    expect(offline.code).toBe(EXIT.allowed);
    expect(offline.out.split('\n')[0]).toBe(
      `Verified offline: receipt 1 of ${journal}, its hash chain and line only; its devnet anchor was not looked at`,
    );
    expect(node.calls).toEqual([]);
  });

  it('anchor --json, and a refusal on another cluster', async () => {
    const env = { SOLANA_ANCHOR_SECRET_KEY: throwawayKey().text };
    const node = fakeDevnet();
    const j = await cli(['anchor', '--journal', await journalWithChecks(), '--json'], env, devnetDeps(node));
    expect(j.code).toBe(EXIT.allowed);
    expect(JSON.parse(j.out)).toMatchObject({ kind: 'anchored', confirmed: true, anchoredSeq: 1 });

    const mainnet = fakeDevnet();
    mainnet.genesis = MAINNET_GENESIS_HASH;
    const m = await cli(['anchor', '--journal', await journalWithChecks()], env, devnetDeps(mainnet));
    expect(m.code).toBe(EXIT.error);
    expect(m.err).toMatch(/mainnet.*Nothing was signed or sent/s);
    expect(mainnet.sent).toEqual([]);
  });

  it('anchor: a transaction devnet has not confirmed in time is written as unconfirmed, exit 1', async () => {
    const env = { SOLANA_ANCHOR_SECRET_KEY: throwawayKey().text };
    const node = fakeDevnet();
    node.status = undefined;
    const journal = await journalWithChecks();
    const r = await cli(['anchor', '--journal', journal], env, devnetDeps(node));
    expect(r.code).toBe(EXIT.error);
    expect(r.out.split('\n')[0]).toBe(`Sent to Solana devnet, not confirmed yet: receipt 1 of ${journal}`);
    expect(r.out).toContain('Run verify later to check that it landed.');
    expect((await readJournal(journal)).at(-1)?.data['status']).toBe('unconfirmed');

    const failed = fakeDevnet();
    failed.status = { confirmed: false, error: 'InstructionError' };
    const f = await cli(['anchor', '--journal', await journalWithChecks()], env, devnetDeps(failed));
    expect(f.code).toBe(EXIT.error);
    expect(f.err).toMatch(/failed on devnet: InstructionError/);
    expect(f.err).toMatch(/explorer\.solana\.com/);
  });

  it('verify: a receipt with no anchor yet, a changed journal, and a receipt it cannot find', async () => {
    const node = fakeDevnet();
    const journal = await journalWithChecks();
    const unanchored = await cli(['verify', '--journal', journal], {}, devnetDeps(node));
    expect(unanchored.code).toBe(EXIT.error);
    expect(unanchored.out.split('\n')[0]).toBe(`Not verified: receipt 1 of ${journal}`);
    expect(unanchored.out).toContain('anchor: none yet; run anchor to put the head of the journal on devnet');

    await writeFile(
      journal,
      (await readFile(journal, 'utf8')).replace('"outcome":"blocked"', '"outcome":"allowed"'),
    );
    const changed = await cli(['verify', '--journal', journal, '--offline'], {}, devnetDeps(node));
    expect(changed.code).toBe(EXIT.error);
    expect(changed.out).toMatch(/hash chain: does not verify/);
    expect(changed.out).toMatch(/receipt \d: body hash does not match/);
    expect(changed.out).toMatch(/follow from its codes|its codes give/);

    const missing = await cli(['verify', '--journal', journal, '--receipt', '99'], {}, devnetDeps(node));
    expect(missing.code).toBe(EXIT.usage);
    expect(missing.err).toMatch(/no receipt 99/);

    const empty = await cli(['verify', '--journal', join(await tempDir(), 'none.jsonl'), '--offline']);
    expect(empty.code).toBe(EXIT.usage);
    expect(empty.err).toMatch(/the journal is empty/);
  });

  it('verify: an anchor devnet does not hold is not verified, and each problem is printed', async () => {
    const node = fakeDevnet();
    const env = { SOLANA_ANCHOR_SECRET_KEY: throwawayKey().text };
    const journal = await journalWithChecks();
    await cli(['anchor', '--journal', journal], env, devnetDeps(node));
    node.txs.clear();
    const r = await cli(['verify', '--journal', journal], {}, devnetDeps(node));
    expect(r.code).toBe(EXIT.error);
    expect(r.out).toContain('anchor: not verified');
    expect(r.out).toMatch(/anchor receipt 2 \(\w+\): devnet holds no transaction/);
  });

  it('anchor and verify refuse options they do not take', async () => {
    for (const argv of [
      ['anchor', '--receipt', '1'],
      ['anchor', 'now'],
      ['verify', '--size', '5'],
      ['verify', '--rpc'],
    ]) {
      const r = await cli(argv);
      expect(r.code, argv.join(' ')).toBe(EXIT.usage);
    }
  });
});

describe('keys', () => {
  it('never prints a key, even when every key is set and a command fails', async () => {
    const secret = ['do', 'not', 'print', 'me'].join('-');
    const env = {
      SOLANA_ANCHOR_SECRET_KEY: secret,
      COINGECKO_API_KEY: secret,
      JUPITER_API_KEY: secret,
      PYTH_API_KEY: secret,
    };
    const node = fakeDevnet();
    const journal = join(await tempDir(), 'receipts.jsonl');
    for (const argv of [
      ['--help'],
      ['check', 'solana', '--size', '500', '--fixtures', '--journal', journal],
      ['check', 'solana', '--size', '499', '--fixtures', '--journal', journal],
      ['anchor', '--journal', journal],
      ['verify', '--journal', journal],
      ['nope'],
    ]) {
      const r = await cli(argv, env, devnetDeps(node));
      expect(`${r.out}${r.err}`, argv.join(' ')).not.toContain(secret);
    }
  });

  it('an unexpected error is exit 1, with any key scrubbed from its message', async () => {
    const secret = ['a', 'stub', 'key', 'value'].join('-');
    const r = await cli(
      ['check', 'solana', '--size', '500'],
      { COINGECKO_API_KEY: secret },
      {
        runtime: () => Promise.reject(new Error(`could not start with ${secret}`)),
      },
    );
    expect(r.code).toBe(EXIT.error);
    expect(r.err).toBe('claw-guard-price-check: check: could not start with [key]');
  });
});
