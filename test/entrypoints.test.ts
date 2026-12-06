// The entry points' contracts in M0: the CLI's commands and exit codes, the MCP tool's descriptor, and the web
// page's routes. The check behind them comes in M1 and the MVP, so none of them prints a check line yet: each
// says that it is not built.
import { describe, expect, it } from 'vitest';

import { BLOCKED_PREFIX, LINE_PATTERN, NEEDS_OK_PREFIX } from '../src/check/wording.js';
import { EXIT, runCli, USAGE, type CliIo } from '../src/cli/run.js';
import { handlePriceCheck, PRICE_CHECK_TOOL } from '../src/mcp/tool.js';
import { COINGECKO_CREDIT } from '../src/sourced.js';
import { handleRequest, renderPage } from '../src/web/page.js';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** True when any line of the text reads as one of the three check lines or starts like one. */
function looksLikeACheckLine(text: string): boolean {
  return text
    .split('\n')
    .map((l) => l.trim())
    .some(
      (l) =>
        LINE_PATTERN.test(l) ||
        l.startsWith('Allowed:') ||
        l.startsWith(NEEDS_OK_PREFIX.trim()) ||
        l.startsWith(BLOCKED_PREFIX.trim()),
    );
}

function capture(env: Readonly<Record<string, string | undefined>> = {}): {
  out: string[];
  err: string[];
  io: CliIo;
} {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l) => out.push(l), err: (l) => err.push(l), env } };
}

describe('CLI', () => {
  it('has the exit codes of the plan', () => {
    expect(EXIT).toEqual({ allowed: 0, error: 1, usage: 2, needsOk: 10, blocked: 20, notBuilt: 69 });
  });

  it('--help prints the commands, the options of check and the exit codes, and no check line', async () => {
    for (const argv of [['--help'], ['-h'], ['help']]) {
      const c = capture();
      expect(await runCli(argv, c.io)).toBe(EXIT.allowed);
      expect(c.out.join('\n')).toBe(USAGE);
      expect(c.err).toEqual([]);
    }
    expect(USAGE).toContain('check --in <mint> --out <mint> --amount <raw>');
    for (const word of ['--slippage-bps', '--policy', '--fixtures', '--json', 'anchor', 'verify']) {
      expect(USAGE).toContain(word);
    }
    expect(USAGE).toMatch(/0 allowed, 10 needs your OK, 20 blocked/);
    expect(looksLikeACheckLine(USAGE)).toBe(false);
  });

  it('without a command, or with one it does not know: a usage error on stderr, exit 2', async () => {
    for (const argv of [[], ['buy'], ['--verbose']]) {
      const c = capture();
      expect(await runCli(argv, c.io), argv.join(' ')).toBe(EXIT.usage);
      expect(c.err.join('\n')).toMatch(/usage/i);
      expect(c.out).toEqual([]);
    }
  });

  it('check: reads its options, then says it is not built yet (exit 69) and prints no check line', async () => {
    const argvs = [
      ['check', '--in', SOL, '--out', USDC, '--amount', '100000000'],
      ['check', '--amount', '1', '--out', USDC, '--in', SOL, '--slippage-bps', '50', '--fixtures', '--json'],
      ['check', '--in', SOL, '--out', USDC, '--amount', '18446744073709551615', '--policy', 'policy.json'],
    ];
    for (const argv of argvs) {
      const c = capture();
      expect(await runCli(argv, c.io), argv.join(' ')).toBe(EXIT.notBuilt);
      expect(c.err.join('\n')).toMatch(/not built yet/);
      expect(c.out).toEqual([]);
      expect(looksLikeACheckLine([...c.out, ...c.err].join('\n'))).toBe(false);
    }
  });

  it('check: refuses a missing, repeated, unknown or malformed option with exit 2', async () => {
    const base = ['--in', SOL, '--out', USDC, '--amount', '1'];
    const argvs = [
      ['check'],
      ['check', '--in', SOL, '--out', USDC],
      ['check', ...base, '--in', SOL],
      ['check', ...base, '--nope'],
      ['check', ...base, 'extra'],
      ['check', '--in', 'nope', '--out', USDC, '--amount', '1'],
      ['check', '--in', SOL, '--out', SOL, '--amount', '1'],
      ['check', '--in', SOL, '--out', USDC, '--amount', '0'],
      ['check', '--in', SOL, '--out', USDC, '--amount', '1.5'],
      ['check', '--in', SOL, '--out', USDC, '--amount', '18446744073709551616'],
      ['check', ...base, '--slippage-bps', '10001'],
      ['check', ...base, '--slippage-bps'],
      ['check', ...base, '--policy'],
    ];
    for (const argv of argvs) {
      const c = capture();
      expect(await runCli(argv, c.io), argv.join(' ')).toBe(EXIT.usage);
      expect(c.err.length, argv.join(' ')).toBeGreaterThan(0);
      expect(c.out).toEqual([]);
    }
  });

  it('anchor and verify: not built yet (MVP), exit 69', async () => {
    for (const command of ['anchor', 'verify']) {
      const c = capture();
      expect(await runCli([command], c.io)).toBe(EXIT.notBuilt);
      expect(c.err.join('\n')).toMatch(/not built yet/);
      expect(c.out).toEqual([]);
    }
  });

  it('never prints the anchor key or the API keys, even when they are set', async () => {
    const secret = ['do', 'not', 'print', 'me'].join('-');
    const env = { SOLANA_ANCHOR_SECRET_KEY: secret, COINGECKO_API_KEY: secret, JUPITER_API_KEY: secret };
    for (const argv of [
      ['--help'],
      ['check', '--in', SOL, '--out', USDC, '--amount', '1'],
      ['anchor'],
      ['nope'],
    ]) {
      const c = capture(env);
      await runCli(argv, c.io);
      expect([...c.out, ...c.err].join('\n')).not.toContain(secret);
    }
  });
});

describe('MCP tool price_check', () => {
  it('describes its input: two mints, a raw amount as text, optional slippage and a quote from the caller', () => {
    expect(PRICE_CHECK_TOOL.name).toBe('price_check');
    expect(PRICE_CHECK_TOOL.description).toContain('Allowed: within your limits');
    expect(PRICE_CHECK_TOOL.description).toContain('Needs your OK:');
    expect(PRICE_CHECK_TOOL.description).toContain('Blocked by your rule:');
    const schema = PRICE_CHECK_TOOL.inputSchema;
    expect(schema.type).toBe('object');
    expect(schema.required).toEqual(['inputMint', 'outputMint', 'amount']);
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual([
      'amount',
      'inputMint',
      'outputMint',
      'quote',
      'slippageBps',
    ]);
    expect(schema.properties['inputMint']).toMatchObject({
      type: 'string',
      pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$',
    });
    expect(schema.properties['outputMint']).toMatchObject({
      type: 'string',
      pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$',
    });
    expect(schema.properties['amount']).toMatchObject({ type: 'string', pattern: '^[1-9][0-9]*$' });
    expect(schema.properties['slippageBps']).toMatchObject({ type: 'integer', minimum: 0, maximum: 10000 });
    expect(schema.properties['quote']).toMatchObject({ type: 'object' });
    for (const property of Object.values(schema.properties))
      expect(property['description']).toEqual(expect.any(String));
  });

  it('M0: answers an error result that says it is not built yet, and never a check line', async () => {
    const r = await handlePriceCheck({
      inputMint: SOL,
      outputMint: USDC,
      amount: '100000000',
      slippageBps: 50,
    });
    expect(r.isError).toBe(true);
    expect(r.content).toHaveLength(1);
    expect(r.content[0]?.type).toBe('text');
    expect(r.content[0]?.text).toMatch(/not built yet/);
    expect(looksLikeACheckLine(r.content.map((c) => c.text).join('\n'))).toBe(false);
  });

  it('answers input that does not fit the schema with an error result naming the problem', async () => {
    const bad: unknown[] = [
      null,
      'price_check',
      {},
      { inputMint: SOL, outputMint: USDC },
      { inputMint: SOL, outputMint: USDC, amount: 100 },
      { inputMint: SOL, outputMint: USDC, amount: '0' },
      { inputMint: 'nope', outputMint: USDC, amount: '1' },
      { inputMint: SOL, outputMint: USDC, amount: '1', slippageBps: 10_001 },
      { inputMint: SOL, outputMint: USDC, amount: '1', quote: 'trust me' },
      { inputMint: SOL, outputMint: USDC, amount: '1', extra: true },
    ];
    for (const args of bad) {
      const r = await handlePriceCheck(args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(r.content[0]?.text, JSON.stringify(args)).toMatch(/invalid input/);
      expect(looksLikeACheckLine(r.content.map((c) => c.text).join('\n'))).toBe(false);
    }
  });
});

describe('web page', () => {
  const textOf = (html: string): string => html.replace(/<[^>]*>/g, '\n');

  it('GET / serves the page: a form, a note that the check is not built yet, the credit, and no check line', async () => {
    const r = await handleRequest({ method: 'GET', path: '/' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toMatch(/default-src 'none'/);
    expect(r.body).toBe(renderPage());
    expect(r.body).toMatch(/<form method="post" action="\/check">/);
    for (const name of ['inputMint', 'outputMint', 'amount']) expect(r.body).toContain(`name="${name}"`);
    expect(r.body).toMatch(/not built yet/);
    expect(r.body).toContain(`<a href="${COINGECKO_CREDIT.url}">${COINGECKO_CREDIT.text}</a>`);
    expect(looksLikeACheckLine(textOf(r.body))).toBe(false);
  });

  it('POST /check answers 501, not built yet, and no check line', async () => {
    const r = await handleRequest({
      method: 'POST',
      path: '/check',
      body: `inputMint=${SOL}&outputMint=${USDC}&amount=1`,
    });
    expect(r.status).toBe(501);
    expect(r.body).toMatch(/not built yet/);
    expect(looksLikeACheckLine(textOf(r.body))).toBe(false);
  });

  it('answers 404 to anything else', async () => {
    for (const [method, path] of [
      ['GET', '/admin'],
      ['GET', '/check'],
      ['DELETE', '/'],
      ['POST', '/'],
      ['GET', '/../etc/passwd'],
    ] as const) {
      expect((await handleRequest({ method, path })).status, `${method} ${path}`).toBe(404);
    }
  });
});
