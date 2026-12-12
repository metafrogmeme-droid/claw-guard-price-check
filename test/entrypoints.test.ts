// The web page's routes in M0. The CLI and the MCP server have their own tests (cli.test.ts, mcp.test.ts).
import { describe, expect, it } from 'vitest';

import { BLOCKED_PREFIX, LINE_PATTERN, NEEDS_OK_PREFIX } from '../src/check/wording.js';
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
