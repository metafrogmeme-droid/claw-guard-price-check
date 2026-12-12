// The entry points' contracts in M0: the MCP tool's descriptor and the web page's routes. The CLI has its own
// tests (cli.test.ts).
import { describe, expect, it } from 'vitest';

import { BLOCKED_PREFIX, LINE_PATTERN, NEEDS_OK_PREFIX } from '../src/check/wording.js';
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
