// Live and fixture mode. Fixture mode answers from the demo set only, on a clock set just after the recorded
// quote, and says "fixture data"; live mode wires the real clients from the environment (no network in tests).
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { runCheck } from '../src/check/pipeline.js';
import { DEFAULT_POLICY } from '../src/check/policy.js';
import { buildRequest } from '../src/check/resolve.js';
import { SCENARIOS } from '../src/fixtures/scenarios.js';
import { Journal } from '../src/receipts/journal.js';
import {
  DEMO_FIXTURES,
  FIXTURE_CLOCK_MS,
  FIXTURE_DATA,
  fixtureRuntime,
  liveRuntime,
  loadDemoFixtures,
} from '../src/runtime.js';
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT } from '../src/sourced.js';

const tempJournal = async (): Promise<Journal> =>
  Journal.open(join(await mkdtemp(join(tmpdir(), 'cgpc-runtime-')), 'receipts.jsonl'));

/** The line each demo scenario gives on its recording, under the default policy. */
const LINES: Readonly<Record<string, string>> = {
  'stock-token': 'Needs your OK: HOLDERS_ABOVE_OK, STOCK_REFERENCE_UNAVAILABLE',
  'stock-lookalike': 'Blocked by your rule: STOCK_TOKEN_NOT_LISTED',
  'thin-new-token': 'Blocked by your rule: LIQUIDITY_TOO_THIN',
  // the recorded quote gives 3.57 % less than GeckoTerminal's price a few seconds before
  'young-token': 'Blocked by your rule: PRICE_GAP_TOO_WIDE',
  'large-trade': 'Needs your OK: HOLDERS_ABOVE_OK, TRADE_SIZE_ABOVE_OK',
};

describe('fixture mode', () => {
  it('runs every demo scenario from its recording, each figure labelled, on the clock of its quote', async () => {
    const rt = fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES));
    expect(rt.mode).toBe('fixture');
    expect(rt.label).toBe(FIXTURE_DATA);
    const lines: Record<string, string> = {};
    for (const s of SCENARIOS) {
      const { request } = await buildRequest({ token: s.token, size: s.size }, rt.coingecko);
      const now = rt.clockFor(request);
      expect(now, s.name).toBeDefined();
      const r = await runCheck(request, {
        ...rt,
        policy: DEFAULT_POLICY,
        journal: await tempJournal(),
        now: () => now ?? new Date(),
      });
      lines[s.name] = r.line;
      expect(r.receipt.data['data'], s.name).toBe(FIXTURE_DATA);
      for (const f of r.figures) {
        if (
          f.source.startsWith('computed') ||
          f.source.startsWith('the ') ||
          f.name.startsWith('allowed today')
        )
          continue;
        expect(f.source, `${s.name}: ${f.name}`).toMatch(/\(fixture: live (recording|excerpt) from /);
      }
      // GeckoTerminal served the onchain data, which is Coingecko's: both credits, Coingecko's first
      expect(r.credits[0], s.name).toEqual(COINGECKO_CREDIT);
      expect(r.credits, s.name).toContainEqual(GECKOTERMINAL_CREDIT);
    }
    expect(lines).toEqual(LINES);
  });

  it('credits Coingecko where its data is shown, and says no Pyth price was recorded', async () => {
    const rt = fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES));
    const s = SCENARIOS.find((x) => x.name === 'stock-token');
    const { request } = await buildRequest({ token: s?.token ?? '', size: s?.size ?? '' }, rt.coingecko);
    const r = await runCheck(request, {
      ...rt,
      policy: DEFAULT_POLICY,
      journal: await tempJournal(),
      now: () => rt.clockFor(request) ?? new Date(),
    });
    expect(r.credits).toEqual([COINGECKO_CREDIT, GECKOTERMINAL_CREDIT]);
    expect(r.findings.find((f) => f.code === 'STOCK_REFERENCE_UNAVAILABLE')?.reason).toBe(
      'no Pyth price for "TSLA": no Pyth price was recorded for this feed: Hermes needs an API key (PYTH_API_KEY) for prices, and the demo set was recorded without one; the stock price gap is measured against Coingecko\'s market price instead',
    );
  });

  it('has no clock for a swap it has no recording of, and dates a caller quote by its own time', async () => {
    const rt = fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES));
    const { request } = await buildRequest({ token: 'solana', size: '499' }, rt.coingecko);
    expect(rt.clockFor(request)).toBeUndefined();
    expect(rt.clockFor({ ...request, quote: { quotedAt: '2026-12-12T17:00:00.000Z' } })?.toISOString()).toBe(
      new Date(Date.parse('2026-12-12T17:00:00.000Z') + FIXTURE_CLOCK_MS).toISOString(),
    );
    expect(rt.clockFor({ ...request, quote: { quotedAt: 'soon' } })).toBeUndefined();
    expect(rt.journalPath).toBe(join('runs', 'fixture-receipts.jsonl'));
  });
});

describe('live mode', () => {
  it('is built from the environment, keyless where no key is set, and reads the real clock', () => {
    const rt = liveRuntime({});
    expect(rt.mode).toBe('live');
    expect(rt.label).toBeUndefined();
    expect(rt.journalPath).toBe(join('runs', 'receipts.jsonl'));
    expect(rt.notes).toEqual([
      'Coingecko: no key (COINGECKO_DEMO_API_KEY is empty), so the keyless public API with backoff, and onchain data from GeckoTerminal',
      'Pyth: no PYTH_API_KEY, so no stock price from Pyth: a stock token check needs your OK',
    ]);
    const before = Date.now();
    const at = rt.clockFor({ inputMint: 'a', outputMint: 'b', amount: 1n })?.getTime() ?? 0;
    expect(at).toBeGreaterThanOrEqual(before);
    expect(liveRuntime({ COINGECKO_DEMO_API_KEY: 'stub', PYTH_API_KEY: 'stub' }).notes).toEqual([
      'Coingecko: Demo API, with the key in COINGECKO_DEMO_API_KEY',
    ]);
  });
});
