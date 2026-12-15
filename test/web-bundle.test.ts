// The browser bundle runs the real pipeline: the demo module is bundled with the shims, as the page's script is,
// and run here. Its lines are the demo lines, and its receipts verify with node:crypto's sha256.
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { verifyChain } from '../src/receipts/receipt.js';
import { DEMO_FIXTURES, FIXTURE_DATA, loadDemoFixtures } from '../src/runtime.js';
import * as source from '../src/web/browser/demo.js';
import type * as DemoModule from '../src/web/browser/demo.js';
import { bundle } from '../src/web/bundle.js';

const LINES: Readonly<Record<string, string>> = {
  'stock-token': 'Needs your OK: HOLDERS_ABOVE_OK, STOCK_REFERENCE_UNAVAILABLE',
  'stock-lookalike': 'Blocked by your rule: STOCK_TOKEN_NOT_LISTED',
  'thin-new-token': 'Blocked by your rule: LIQUIDITY_TOO_THIN',
  'young-token': 'Blocked by your rule: PRICE_GAP_TOO_WIDE',
  'large-trade': 'Needs your OK: HOLDERS_ABOVE_OK, TRADE_SIZE_ABOVE_OK',
};

describe('the browser bundle', () => {
  it('holds no node: import, checks each demo swap, and chains receipts node:crypto verifies', async () => {
    const out = join(await mkdtemp(join(tmpdir(), 'cgpc-bundle-')), 'demo.js');
    await bundle(join('src', 'web', 'browser', 'demo.ts'), out);
    const code = await readFile(out, 'utf8');
    expect(code).not.toMatch(/from\s*["']node:/);
    expect(code).not.toMatch(/import\(["']node:/);

    const m = (await import(pathToFileURL(out).href)) as typeof DemoModule;
    const d = m.demo(await loadDemoFixtures(DEMO_FIXTURES));
    for (const s of m.SCENARIOS) {
      const a = await d.check({ token: s.token, size: s.size });
      expect(a.ok, s.name).toBe(true);
      if (a.ok) {
        expect(a.answer['line'], s.name).toBe(LINES[s.name]);
        expect(a.answer['data']).toBe(FIXTURE_DATA);
        // what the page puts in #credits under the answer: the Coingecko credit first, as a link
        const links = m.creditLinks(a.answer);
        expect(links[0], s.name).toEqual({
          text: 'Powered by Coingecko API',
          url: 'https://www.coingecko.com/en/api',
        });
        expect(links, s.name).toContainEqual({
          text: 'On-chain data provided by GeckoTerminal',
          url: 'https://www.geckoterminal.com',
        });
      }
    }
    expect(d.receipts).toHaveLength(m.SCENARIOS.length);
    expect(verifyChain(d.receipts)).toMatchObject({ ok: true, problems: [] });

    const bad = await d.check({ token: 'SOL' });
    expect(bad.ok ? '' : bad.error).toMatch(/^invalid input/);
    const none = await d.check({ token: 'solana', size: '499' });
    expect(none.ok ? '' : none.error).toMatch(/^cannot check this swap: fixture data/);
  }, 30_000);

  it('the demo module, unbundled, answers the same; an error inside a check is an answer, not a throw', async () => {
    const fixtures = await loadDemoFixtures(DEMO_FIXTURES);
    const d = source.demo(fixtures);
    const a = await d.check({ token: 'solana', size: '500' });
    expect(a.ok ? a.answer['line'] : a.error).toBe(LINES['large-trade']);
    // a demo set whose recorded quote has no readable time: the clock cannot be set, and the answer says why
    const broken = source.demo(
      fixtures.map((f) =>
        f._fixture.provider === 'jupiter' ? { ...f, _fixture: { ...f._fixture, recordedAt: 'never' } } : f,
      ),
    );
    const b = await broken.check({ token: 'solana', size: '500' });
    expect(b.ok).toBe(false);
  });

  it('links under an answer: each credit with its text and an https address, and nothing else', () => {
    const coingecko = { text: 'Powered by Coingecko API', url: 'https://www.coingecko.com/en/api' };
    expect(
      source.creditLinks({
        credits: [
          coingecko,
          { text: 'plain http', url: 'http://example.com' },
          { text: 'a script', url: 'javascript:alert(1)' },
          { text: 7, url: 'https://example.com' },
          { url: 'https://example.com' },
          'https://example.com',
          null,
        ],
      }),
    ).toEqual([coingecko]);
    for (const answer of [{}, { credits: 'Powered by Coingecko API' }, { credits: null }])
      expect(source.creditLinks(answer)).toEqual([]);
  });
});
