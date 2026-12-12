// The owner's limits: the proposed defaults of PLAN section 6, a JSON file that may set any of them (a field it
// does not know is refused, so a typo never falls back to a default unnoticed), and the hash every receipt
// carries.
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_POLICY,
  parsePolicy,
  policyHash,
  PolicyError,
  readPolicy,
  USDC_MINT,
  USDT_MINT,
  type Policy,
} from '../src/check/policy.js';
import { canonicalJson, sha256Hex } from '../src/receipts/canonical.js';

const ROOT = join(import.meta.dirname, '..');
const SOL = 'So11111111111111111111111111111111111111112';

describe('policy defaults', () => {
  it('are the proposed defaults of PLAN section 6', () => {
    expect(DEFAULT_POLICY).toEqual({
      version: 1,
      paused: false,
      quoteMaxAgeSeconds: 30,
      priceMaxAgeMinutes: 60,
      priceGapNeedsOkPct: 1,
      priceGapBlockPct: 3,
      liquidityNeedsOkBelowUsd: 100_000,
      liquidityBlockBelowUsd: 10_000,
      holdersTop10NeedsOkPct: 50,
      holdersTop10BlockPct: 80,
      newTokenHours: 24,
      stockPriceGapBlockPct: 2,
      stockReferenceMaxAgeSeconds: 300,
      stockReferenceClosedMaxAgeHours: 96,
      stockReferenceDisagreePct: 2,
      tradeSizeNeedsOkUsd: 250,
      tradeSizeBlockUsd: 1000,
      dailySizeBlockUsd: 5000,
      expectedAuthorityMints: [USDC_MINT, USDT_MINT],
      listedStockTokensExpectAuthority: true,
      allowlist: null,
    });
  });

  it('are the numbers in the rule table of docs/PLAN.md section 6', () => {
    const plan = readFileSync(join(ROOT, 'docs', 'PLAN.md'), 'utf8');
    const section = plan.split(/^## /m).find((s) => s.startsWith('6. Rule catalogue')) ?? '';
    const planDefault = (code: string): string =>
      section
        .split('\n')
        .find((l) => l.startsWith(`| \`${code}\` |`))
        ?.split('|')
        .at(-2)
        ?.trim() ?? '';
    const p = DEFAULT_POLICY;
    const usd = (n: number): string => `$${n.toLocaleString('en-US')}`;
    const written: [string, string][] = [
      ['QUOTE_STALE', `${p.quoteMaxAgeSeconds} s`],
      ['PRICE_STALE', `${p.priceMaxAgeMinutes} min`],
      ['PRICE_GAP_ABOVE_OK', `${p.priceGapNeedsOkPct} %`],
      ['PRICE_GAP_TOO_WIDE', `${p.priceGapBlockPct} %`],
      ['LIQUIDITY_BELOW_OK', usd(p.liquidityNeedsOkBelowUsd)],
      ['LIQUIDITY_TOO_THIN', usd(p.liquidityBlockBelowUsd)],
      ['HOLDERS_ABOVE_OK', `${p.holdersTop10NeedsOkPct} %`],
      ['HOLDERS_TOO_CONCENTRATED', `${p.holdersTop10BlockPct} %`],
      ['NEW_TOKEN', `${p.newTokenHours} h`],
      ['STOCK_PRICE_GAP_TOO_WIDE', `${p.stockPriceGapBlockPct} %`],
      ['STOCK_REFERENCE_UNAVAILABLE', `${p.stockReferenceMaxAgeSeconds} s`],
      ['STOCK_REFERENCE_UNAVAILABLE', `${p.stockReferenceClosedMaxAgeHours} h`],
      ['STOCK_REFERENCE_DISAGREES', `${p.stockReferenceDisagreePct} %`],
      ['TRADE_SIZE_ABOVE_OK', usd(p.tradeSizeNeedsOkUsd)],
      ['TRADE_SIZE_CAP', usd(p.tradeSizeBlockUsd)],
      ['DAILY_SIZE_CAP', usd(p.dailySizeBlockUsd)],
    ];
    for (const [code, text] of written) expect(planDefault(code), code).toContain(text);
  });

  it('expect a live mint and freeze authority on USDC and USDT, which keep both by design (Q4)', () => {
    expect(USDC_MINT).toBe('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
    expect(USDT_MINT).toBe('Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB');
  });

  it('are what docs/policy.example.json sets, field by field', async () => {
    const file = join(ROOT, 'docs', 'policy.example.json');
    expect(await readPolicy(file)).toEqual(DEFAULT_POLICY);
    const written = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(written).sort()).toEqual(Object.keys(DEFAULT_POLICY).sort());
  });
});

describe('policy file', () => {
  it('may set any subset of the limits; the others keep their defaults', () => {
    expect(parsePolicy({})).toEqual(DEFAULT_POLICY);
    expect(parsePolicy({ paused: true, priceGapBlockPct: 5, allowlist: [USDC_MINT] })).toEqual({
      ...DEFAULT_POLICY,
      paused: true,
      priceGapBlockPct: 5,
      allowlist: [USDC_MINT],
    });
    expect(parsePolicy({ version: 1, expectedAuthorityMints: [] }).expectedAuthorityMints).toEqual([]);
    expect(parsePolicy({ priceGapNeedsOkPct: 0.5 }).priceGapNeedsOkPct).toBe(0.5);
    expect(parsePolicy({ newTokenHours: 0 }).newTokenHours).toBe(0);
    expect(parsePolicy({ allowlist: [] }).allowlist).toEqual([]);
    expect(parsePolicy({ allowlist: null }).allowlist).toBeNull();
  });

  it('keeps lists of mints in one order, so the same limits always hash the same', () => {
    const p = parsePolicy({ expectedAuthorityMints: [USDT_MINT, USDC_MINT], allowlist: [USDC_MINT, SOL] });
    expect(p.expectedAuthorityMints).toEqual([USDC_MINT, USDT_MINT]);
    expect(p.allowlist).toEqual([USDC_MINT, SOL].sort());
    expect(policyHash(parsePolicy({ expectedAuthorityMints: [USDT_MINT, USDC_MINT] }))).toBe(
      policyHash(DEFAULT_POLICY),
    );
  });

  it('refuses a misspelt or unknown field, a wrong type, a value out of range, or limits in the wrong order, naming the field', () => {
    const cases: [string, unknown][] = [
      ['priceGapBlockPc', { priceGapBlockPc: 3 }],
      ['version', { version: 2 }],
      ['paused', { paused: 'yes' }],
      ['quoteMaxAgeSeconds', { quoteMaxAgeSeconds: 0 }],
      ['quoteMaxAgeSeconds', { quoteMaxAgeSeconds: 1.5 }],
      ['quoteMaxAgeSeconds', { quoteMaxAgeSeconds: 3601 }],
      ['priceMaxAgeMinutes', { priceMaxAgeMinutes: -1 }],
      ['newTokenHours', { newTokenHours: 8761 }],
      ['priceGapBlockPct', { priceGapBlockPct: 101 }],
      ['priceGapBlockPct', { priceGapBlockPct: '3' }],
      ['holdersTop10BlockPct', { holdersTop10BlockPct: -0.5 }],
      ['liquidityBlockBelowUsd', { liquidityBlockBelowUsd: Number.NaN }],
      ['liquidityNeedsOkBelowUsd', { liquidityNeedsOkBelowUsd: 1e21 }],
      ['dailySizeBlockUsd', { dailySizeBlockUsd: Number.POSITIVE_INFINITY }],
      ['tradeSizeBlockUsd', { tradeSizeBlockUsd: 1e-7 }],
      ['priceGapNeedsOkPct', { priceGapNeedsOkPct: 4 }],
      ['liquidityNeedsOkBelowUsd', { liquidityNeedsOkBelowUsd: 5000 }],
      ['holdersTop10NeedsOkPct', { holdersTop10NeedsOkPct: 90 }],
      ['tradeSizeNeedsOkUsd', { tradeSizeNeedsOkUsd: 2000 }],
      ['expectedAuthorityMints', { expectedAuthorityMints: ['not a mint'] }],
      ['expectedAuthorityMints', { expectedAuthorityMints: [USDC_MINT, USDC_MINT] }],
      ['expectedAuthorityMints', { expectedAuthorityMints: USDC_MINT }],
      ['listedStockTokensExpectAuthority', { listedStockTokensExpectAuthority: 1 }],
      ['allowlist', { allowlist: 'all' }],
      ['allowlist', { allowlist: [SOL, 'x'] }],
      ['allowlist', { allowlist: [SOL, SOL] }],
      ['the policy', null],
      ['the policy', []],
      ['the policy', 'paused'],
    ];
    for (const [field, value] of cases) {
      expect(() => parsePolicy(value), JSON.stringify(value)).toThrow(PolicyError);
      expect(() => parsePolicy(value), JSON.stringify(value)).toThrow(field);
    }
  });

  it('reads a JSON file, and names the file when it is missing, not JSON or not a policy', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cgpc-policy-'));
    const file = join(dir, 'owner-policy.json');
    await writeFile(file, JSON.stringify({ paused: true }));
    expect((await readPolicy(file)).paused).toBe(true);
    await writeFile(file, '{ paused: true }');
    await expect(readPolicy(file)).rejects.toThrow(/owner-policy\.json: not JSON/);
    await writeFile(file, JSON.stringify({ paused: 'no' }));
    await expect(readPolicy(file)).rejects.toThrow(/owner-policy\.json: .*paused/);
    await expect(readPolicy(join(dir, 'none.json'))).rejects.toThrow(/none\.json/);
  });
});

describe('policy hash', () => {
  it('is sha256 of the canonical JSON of the whole policy, defaults included', () => {
    expect(policyHash(DEFAULT_POLICY)).toBe(sha256Hex(canonicalJson(DEFAULT_POLICY)));
    expect(policyHash(DEFAULT_POLICY)).toMatch(/^[0-9a-f]{64}$/);
    expect(policyHash(parsePolicy({}))).toBe(policyHash(DEFAULT_POLICY));
    expect(policyHash(parsePolicy({ priceGapBlockPct: 3 }))).toBe(policyHash(DEFAULT_POLICY));
  });

  it('changes when any limit changes', () => {
    const changes: Partial<Record<keyof Policy, unknown>>[] = [
      { paused: true },
      { quoteMaxAgeSeconds: 31 },
      { priceMaxAgeMinutes: 61 },
      { priceGapNeedsOkPct: 1.5 },
      { priceGapBlockPct: 4 },
      { liquidityNeedsOkBelowUsd: 100_001 },
      { liquidityBlockBelowUsd: 9999 },
      { holdersTop10NeedsOkPct: 51 },
      { holdersTop10BlockPct: 81 },
      { newTokenHours: 25 },
      { stockPriceGapBlockPct: 3 },
      { stockReferenceMaxAgeSeconds: 301 },
      { stockReferenceClosedMaxAgeHours: 97 },
      { stockReferenceDisagreePct: 2.5 },
      { tradeSizeNeedsOkUsd: 251 },
      { tradeSizeBlockUsd: 1001 },
      { dailySizeBlockUsd: 5001 },
      { expectedAuthorityMints: [USDC_MINT] },
      { listedStockTokensExpectAuthority: false },
      { allowlist: [USDC_MINT] },
    ];
    const hashes = new Set([policyHash(DEFAULT_POLICY), ...changes.map((c) => policyHash(parsePolicy(c)))]);
    expect(hashes.size).toBe(changes.length + 1);
    expect(changes.map((c) => Object.keys(c)[0]).sort()).toEqual(
      Object.keys(DEFAULT_POLICY)
        .filter((k) => k !== 'version')
        .sort(),
    );
  });
});
