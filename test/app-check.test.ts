// One check as every entry point runs it (CLI, MCP server, web API): a token and a size, or two mints and a raw
// amount, through the runtime of the mode, and the answer as text or JSON. Fixture mode runs on the demo set;
// live mode on the test world. No network.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { InputError, priceCheck, type PriceCheck } from '../src/app/price-check.js';
import { checkJson, checkText } from '../src/app/render.js';
import { DEFAULT_POLICY, USDC_MINT } from '../src/check/policy.js';
import { ALLOWED_LINE, BLOCKED_PREFIX, LINE_PATTERN, NEEDS_OK_PREFIX } from '../src/check/wording.js';
import { SCENARIOS } from '../src/fixtures/scenarios.js';
import { Journal } from '../src/receipts/journal.js';
import {
  DEMO_FIXTURES,
  FIXTURE_DATA,
  fixtureRuntime,
  loadDemoFixtures,
  type Runtime,
} from '../src/runtime.js';
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT } from '../src/sourced.js';
import { WSOL_MINT } from '../src/tokens.js';
import { session, TSLAX, world } from './fixtures/check/world.js';

const tempJournal = async (): Promise<Journal> =>
  Journal.open(join(await mkdtemp(join(tmpdir(), 'cgpc-app-')), 'receipts.jsonl'));

const fixtures = async (): Promise<Runtime> => fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES));

/** A live runtime over the test world: the world's fake services, on the world's clock. */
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
    notes: [],
    clockFor: () => new Date(w.now),
  };
}

async function thrown(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    if (e instanceof Error) return e;
  }
  throw new Error('did not throw');
}

/** True when any line of the text reads as one of the three check lines or starts like one. */
const looksLikeACheckLine = (line: string): boolean =>
  LINE_PATTERN.test(line) ||
  line.trim().startsWith('Allowed:') ||
  line.trim().startsWith(NEEDS_OK_PREFIX.trim()) ||
  line.trim().startsWith(BLOCKED_PREFIX.trim());

describe('a check from a token and a size', () => {
  it('runs a demo swap on its recording, says what the swap is, and labels it fixture data', async () => {
    const rt = await fixtures();
    const pc = await priceCheck(
      { token: 'tesla-xstock', size: '50' },
      { runtime: rt, policy: DEFAULT_POLICY, journal: await tempJournal() },
    );
    expect(pc.result.line).toBe('Needs your OK: HOLDERS_ABOVE_OK, STOCK_REFERENCE_UNAVAILABLE');
    expect(pc.swap).toBe(`buy TSLAX (${TSLAX}) with 50 USDC`);
    expect(pc.label).toBe(FIXTURE_DATA);
    expect(pc.result.receipt.data['data']).toBe(FIXTURE_DATA);
  });

  it('runs the same swap given as two mints and a raw amount', async () => {
    const rt = await fixtures();
    const pc = await priceCheck(
      { inputMint: USDC_MINT, outputMint: WSOL_MINT, amount: 500_000_000n, slippageBps: 50 },
      { runtime: rt, policy: DEFAULT_POLICY, journal: await tempJournal() },
    );
    expect(pc.result.line).toBe('Needs your OK: HOLDERS_ABOVE_OK, TRADE_SIZE_ABOVE_OK');
    expect(pc.swap).toBe('swap 500000000 raw units of USDC for SOL');
  });

  it('in fixture mode, refuses a swap with no recording and lists the demo swaps it has', async () => {
    const rt = await fixtures();
    const deps = { runtime: rt, policy: DEFAULT_POLICY, journal: await tempJournal() };
    for (const input of [
      { token: 'solana', size: '499' },
      { token: 'bitcoin', size: '50' },
      { inputMint: USDC_MINT, outputMint: WSOL_MINT, amount: 1n },
    ]) {
      const e = await thrown(priceCheck(input, deps));
      expect(
        e,
        JSON.stringify(input, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
      ).toBeInstanceOf(InputError);
      expect(e.message).toContain(FIXTURE_DATA);
      for (const s of SCENARIOS) expect(e.message).toContain(`${s.token} --size ${s.size}`);
    }
  });

  it('refuses a size, a token or a pair of mints it cannot read, before any check', async () => {
    const rt = await fixtures();
    const deps = { runtime: rt, policy: DEFAULT_POLICY, journal: await tempJournal() };
    const cases: [Parameters<typeof priceCheck>[0], RegExp][] = [
      [{ token: 'tesla-xstock', size: '1.1234567' }, /more decimal places than USDC has \(6\)/],
      [{ token: 'USDC', size: '5' }, /same token on both sides/],
      [{ inputMint: 'nope', outputMint: WSOL_MINT, amount: 1n }, /mint/],
      [{ inputMint: USDC_MINT, outputMint: WSOL_MINT, amount: 0n }, /amount/],
    ];
    for (const [input, message] of cases) {
      const e = await thrown(priceCheck(input, deps));
      expect(e).toBeInstanceOf(InputError);
      expect(e.message).toMatch(message);
    }
  });

  it('in fixture mode, refuses a caller quote with no readable time: there is no clock to check it on', async () => {
    const rt = await fixtures();
    const e = await thrown(
      priceCheck(
        { token: 'solana', size: '500', quote: { quotedAt: 'later' } },
        { runtime: rt, policy: DEFAULT_POLICY, journal: await tempJournal() },
      ),
    );
    expect(e).toBeInstanceOf(InputError);
    expect(e.message).toMatch(/no readable quotedAt/);
  });

  it('checks a caller quote that is not for this swap: QUOTE_MISMATCH, with no figures and no credits to show', async () => {
    const rt = await fixtures();
    const odd = 'Hx6LbkMHe69DYawhPyVNs8Apa6tyfogfzQV6a7XkwBUU';
    const pc = await priceCheck(
      {
        inputMint: USDC_MINT,
        outputMint: odd,
        amount: 1_000_000n,
        quote: { quotedAt: '2026-12-12T17:00:00.000Z', inAmount: 'many' },
      },
      { runtime: rt, policy: DEFAULT_POLICY, journal: await tempJournal() },
    );
    expect(pc.swap).toBe(`swap 1000000 raw units of USDC for ${odd}`);
    expect(pc.result.codes).toEqual(['QUOTE_MISMATCH']);
    expect(pc.result.receipt.data['request']).toMatchObject({ callerQuote: true });
    const lines = checkText(pc, undefined);
    expect(lines[0]).toBe('Blocked by your rule: QUOTE_MISMATCH');
    expect(lines).not.toContain('Figures:');
    expect(lines).not.toContain('Data from:');
    expect(lines.at(-1)).toBe(`Receipt 0: ${pc.result.receipt.hash} (fixture data)`);
  });

  it('live: no label, and the receipt carries none', async () => {
    const rt = await worldRuntime();
    const pc = await priceCheck(
      { token: TSLAX, size: '50' },
      { runtime: rt, policy: DEFAULT_POLICY, journal: await tempJournal() },
    );
    expect(pc.result.line).toBe(ALLOWED_LINE);
    expect(pc.label).toBeUndefined();
    expect(pc.result.receipt.data).not.toHaveProperty('data');
  });
});

describe('the answer as text and as JSON', () => {
  async function demo(): Promise<PriceCheck> {
    return priceCheck(
      { token: 'tesla-xstock', size: '50' },
      { runtime: await fixtures(), policy: DEFAULT_POLICY, journal: await tempJournal() },
    );
  }

  it('text: the line first, then fixture data, the swap, why, the figures with sources, the credits and the receipt', async () => {
    const pc = await demo();
    const lines = checkText(pc, 'runs/fixture-receipts.jsonl');
    expect(lines[0]).toBe(pc.result.line);
    expect(lines[1]).toBe('Data: fixture data: recorded answers, not live prices');
    expect(lines).toContain(`Swap: ${pc.swap}`);
    expect(lines).toContain('Why:');
    for (const f of pc.result.findings) expect(lines).toContain(`  ${f.code}: ${f.reason}`);
    expect(lines).toContain('Figures:');
    for (const f of pc.result.figures) {
      expect(lines).toContain(`  ${f.name}: ${f.value}`);
      expect(lines).toContain(`    from ${f.source}`);
    }
    expect(lines).toContain('Data from:');
    expect(lines[lines.indexOf('Data from:') + 1]).toBe(
      `  ${COINGECKO_CREDIT.text}: ${COINGECKO_CREDIT.url}`,
    );
    expect(lines).toContain(`  ${GECKOTERMINAL_CREDIT.text}: ${GECKOTERMINAL_CREDIT.url}`);
    expect(lines.at(-1)).toBe(
      `Receipt ${pc.result.receipt.seq}: ${pc.result.receipt.hash} in runs/fixture-receipts.jsonl (fixture data)`,
    );
    // the line is the only line that reads like one of the three
    expect(lines.filter(looksLikeACheckLine)).toEqual([pc.result.line]);
  });

  it('text, live: no data line and no fixture label; an allowed check has no "Why:"', async () => {
    const rt = await worldRuntime();
    const pc = await priceCheck(
      { token: TSLAX, size: '50' },
      { runtime: rt, policy: DEFAULT_POLICY, journal: await tempJournal() },
    );
    const lines = checkText(pc, 'runs/receipts.jsonl');
    expect(lines[0]).toBe(ALLOWED_LINE);
    expect(lines.join('\n')).not.toContain(FIXTURE_DATA);
    expect(lines).not.toContain('Why:');
    expect(lines.at(-1)).toBe(`Receipt 0: ${pc.result.receipt.hash} in runs/receipts.jsonl`);
  });

  it('JSON: the line, outcome, codes, findings, figures, credits, the swap, the data label and the receipt', async () => {
    const pc = await demo();
    const json = checkJson(pc, 'runs/fixture-receipts.jsonl');
    expect(json).toEqual({
      line: pc.result.line,
      outcome: 'needs_ok',
      codes: pc.result.codes,
      findings: pc.result.findings,
      figures: pc.result.figures,
      credits: pc.result.credits,
      swap: pc.swap,
      data: FIXTURE_DATA,
      policyHash: pc.result.policyHash,
      receipt: {
        seq: pc.result.receipt.seq,
        hash: pc.result.receipt.hash,
        prevHash: pc.result.receipt.prevHash,
        ts: pc.result.receipt.ts,
        journal: 'runs/fixture-receipts.jsonl',
      },
    });
    expect(JSON.parse(JSON.stringify(json))).toEqual(json);
    const live = checkJson({ ...pc, label: undefined }, undefined);
    expect(live['data']).toBe('live');
    expect(live['receipt']).not.toHaveProperty('journal');
  });
});
