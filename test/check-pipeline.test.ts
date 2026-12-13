// The check pipeline end to end: request, quote, Coingecko data, the owner's limits, the line, and the receipt.
// Most checks run in the test world (real clients over a fake fetch); two run on the fixture sources, so the
// labels of recorded and documented data are seen to reach the figures and the receipt.
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { runCheck, type CheckRequest, type CheckResult, type Figure } from '../src/check/pipeline.js';
import { DEFAULT_POLICY, parsePolicy, policyHash } from '../src/check/policy.js';
import { ALLOWED_LINE } from '../src/check/wording.js';
import { fixtureCoingeckoSource } from '../src/coingecko/fixture-source.js';
import { STOCKS_PATH, tokenInfoPath, tokensPath } from '../src/coingecko/requests.js';
import { loadFixtures } from '../src/fixtures/envelope.js';
import { fixtureQuoteSource } from '../src/quote/fixture-source.js';
import { orderPath } from '../src/quote/jupiter.js';
import { readJournal } from '../src/receipts/journal.js';
import { verifyChain, ZERO_HASH } from '../src/receipts/receipt.js';
import { PYTH_CREDIT } from '../src/reference/pyth.js';
import { COINGECKO_CREDIT } from '../src/sourced.js';
import {
  address,
  asset,
  changeQuote,
  check,
  LOOKALIKE,
  NOW,
  omit,
  pyth,
  RECORDED,
  session,
  SOL_USDC,
  token,
  TSLAX,
  USDC,
  USDC_LOOKALIKE,
  USDC_TSLAX,
  world,
  type World,
} from './fixtures/check/world.js';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const WOJAK = '8J69rbLTzWWgUJziFY8jeu5tDwEPBwUz4pKBMr5rpump';
const SORACAT = '2g4LS3y2myPe6vj9wTvoBE1wKqxvhnZPoZA9QU9upump';

const JUPITER_CALL = `jupiter GET ${orderPath(USDC_TSLAX)}`;
const COLD_COINGECKO_CALLS = [
  `coingecko GET ${tokensPath('solana', [TSLAX, USDC])}`,
  `coingecko GET ${tokenInfoPath('solana', TSLAX)}`,
  `coingecko GET ${STOCKS_PATH}`,
  'coingecko GET /rwas/tesla?tokens=true&tokenized_market_data=true',
];

function figure(r: CheckResult, name: string): Figure {
  const f = r.figures.find((x) => x.name === name);
  if (f === undefined)
    throw new Error(`no figure "${name}" in ${JSON.stringify(r.figures.map((x) => x.name))}`);
  return f;
}

const coingeckoCalls = (calls: readonly string[]): string[] => calls.filter((c) => c.startsWith('coingecko'));

describe('a check within every limit', () => {
  it('answers Allowed, with no code, and writes one receipt that carries the policy hash', async () => {
    const s = await session(world());
    const r = await s.check();
    expect(r.line).toBe(ALLOWED_LINE);
    expect(r.outcome).toEqual({ kind: 'allowed' });
    expect(r.codes).toEqual([]);
    expect(r.findings).toEqual([]);
    expect(r.policyHash).toBe(policyHash(DEFAULT_POLICY));
    expect(r.receipt).toMatchObject({ v: 1, seq: 0, kind: 'check', prevHash: ZERO_HASH, ts: NOW });
    expect(r.receipt.policyHash).toBe(r.policyHash);
    expect(r.receipt.data).toMatchObject({
      request: {
        inputMint: USDC,
        outputMint: TSLAX,
        amount: '50000000',
        slippageBps: 50,
        callerQuote: false,
      },
      line: ALLOWED_LINE,
      outcome: 'allowed',
      codes: [],
      findings: [],
      sizeUsd: '50',
    });
    // a live check's receipt carries no data label; a fixture check's says "fixture data" (runtime.test.ts)
    expect(r.receipt.data).not.toHaveProperty('data');
    expect(await readJournal(s.journal.path)).toEqual([r.receipt]);
  });

  it('shows each figure with its source; Coingecko and Pyth figures carry their credit, the quote none', async () => {
    const r = await check(world());
    expect(r.credits).toEqual([COINGECKO_CREDIT, PYTH_CREDIT]);
    const quote = figure(r, 'quote');
    expect(quote.value).toBe('50000000 in, 12190413 out, at least 12129460 out (raw units), slippage 50 bps');
    expect(quote.source).toBe(`jupiter GET ${orderPath(USDC_TSLAX)} at ${NOW} (live)`);
    expect(quote.credit).toBeUndefined();
    expect(figure(r, 'quote age').value).toBe('0 s');
    expect(figure(r, 'token bought').value).toBe(`${TSLAX} "TSLAx"`);
    const price = figure(r, 'price of the token bought');
    expect(price.value).toBe('410 USD');
    expect(price.source).toBe(`coingecko GET ${tokensPath('solana', [TSLAX, USDC])} at ${NOW} (live)`);
    expect(price.credit).toEqual(COINGECKO_CREDIT);
    expect(figure(r, 'price of the token sold').value).toBe('1 USD');
    expect(figure(r, 'least value bought').value).toBe('49.730786 USD');
    expect(figure(r, 'worst-case price gap').value).toBe('0.5384 %');
    expect(figure(r, 'liquidity of the token bought').value).toBe('2000000 USD');
    expect(figure(r, 'oldest top pool of the token bought').value).toBe('2025-06-30T00:00:00Z');
    expect(figure(r, 'top-10 holder share of the token bought').value).toBe('40 %');
    expect(figure(r, 'mint authority of the token bought').value).toBe(
      'yes (expected: a listed stock token)',
    );
    expect(figure(r, 'honeypot flag of the token bought').value).toBe('no');
    expect(figure(r, 'stock token').value).toBe(
      `"TSLAx" is a token of "Tesla" (tesla), listed on Solana at ${TSLAX}`,
    );
    expect(figure(r, 'stock token market price').value).toBe('412 USD');
    expect(figure(r, 'stock price feed').value).toBe('Equity.US.TSLA/USD, market closed');
    expect(figure(r, 'stock price').value).toBe('412 USD published 2026-12-04T21:00:00.000Z');
    expect(figure(r, 'stock price').credit).toEqual(PYTH_CREDIT);
    expect(figure(r, 'stock token market price vs stock price').value).toBe('0 %');
    expect(figure(r, 'paid per stock token, worst case').value).toBe('412.219505 USD');
    expect(figure(r, 'stock price gap').value).toBe('0.0533 %');
    expect(figure(r, 'stock price gap').source).toBe(
      "computed: paid per stock token / Pyth's stock price - 1",
    );
    expect(figure(r, 'trade size').value).toBe('50 USD');
    expect(figure(r, 'allowed today before this check').value).toBe('0 USD');
    for (const f of r.figures) {
      expect(f.source, f.name).toMatch(/\S/);
      if (f.source.startsWith('coingecko')) expect(f.credit, f.name).toEqual(COINGECKO_CREDIT);
      else if (f.source.startsWith('pyth')) expect(f.credit, f.name).toEqual(PYTH_CREDIT);
      else if (f.source.startsWith('computed'))
        expect([COINGECKO_CREDIT, PYTH_CREDIT], f.name).toContainEqual(f.credit);
      else expect(f.credit, f.name).toBeUndefined();
    }
    expect(r.receipt.data['figures']).toEqual(JSON.parse(JSON.stringify(r.figures)));
  });

  it('a cold check costs one quote and four Coingecko calls; the next one answers Coingecko data from the cache', async () => {
    const w = world();
    const s = await session(w);
    const first = await s.check();
    expect(s.calls.filter((c) => c.startsWith('jupiter'))).toEqual([JUPITER_CALL]);
    expect(coingeckoCalls(s.calls).sort()).toEqual([...COLD_COINGECKO_CALLS].sort());
    w.now = '2026-12-06T13:40:10.000Z';
    const second = await s.check();
    expect(s.calls.filter((c) => c.startsWith('jupiter'))).toEqual([JUPITER_CALL, JUPITER_CALL]);
    expect(coingeckoCalls(s.calls)).toHaveLength(4);
    expect(figure(second, 'price of the token bought').source).toBe(
      `coingecko GET ${tokensPath('solana', [TSLAX, USDC])} at ${NOW} (cache)`,
    );
    expect(second.receipt).toMatchObject({ seq: 1, prevHash: first.receipt.hash });
    expect(verifyChain(await readJournal(s.journal.path)).ok).toBe(true);
  });

  it('buying USDC: its live authorities are expected by default, and no stock is asked about', async () => {
    const r = await check(world(), SOL_USDC);
    expect(r.line).toBe(ALLOWED_LINE);
    expect(figure(r, 'mint authority of the token bought').value).toBe('yes (expected: on your list)');
    expect(figure(r, 'freeze authority of the token bought').value).toBe('yes (expected: on your list)');
    expect(coingeckoCalls(r.calls).sort()).toEqual(
      [
        `coingecko GET ${tokensPath('solana', [USDC, SOL_USDC.inputMint])}`,
        `coingecko GET ${tokenInfoPath('solana', USDC)}`,
        `coingecko GET ${STOCKS_PATH}`,
      ].sort(),
    );
    expect(r.figures.find((f) => f.name === 'stock token')).toBeUndefined();
  });
});

describe('stock tokens', () => {
  it('a look-alike of a stock token gets no pass on its live authorities', async () => {
    const r = await check(
      world((w) => {
        w.tokens[LOOKALIKE] = { ...token(w, TSLAX) };
        w.quotes[orderPath(USDC_LOOKALIKE)] = { ...RECORDED.usdcTslax, outputMint: LOOKALIKE };
      }),
      USDC_LOOKALIKE,
    );
    expect(r.codes).toEqual(['MINT_AUTHORITY_LIVE', 'FREEZE_AUTHORITY_LIVE', 'STOCK_TOKEN_NOT_LISTED']);
    expect(figure(r, 'mint authority of the token bought').value).toBe('yes');
    expect(figure(r, 'stock token').value).toBe(
      `"TSLAx" is the symbol of a token of "Tesla" (tesla), which Coingecko lists on Solana at ${TSLAX}`,
    );
  });

  it('the symbol of a stock token Coingecko lists on other chains only is not listed on Solana', async () => {
    const r = await check(world((w) => (token(w, TSLAX).symbol = 'Tx')));
    expect(r.codes).toEqual(['MINT_AUTHORITY_LIVE', 'FREEZE_AUTHORITY_LIVE', 'STOCK_TOKEN_NOT_LISTED']);
    expect(figure(r, 'stock token').value).toBe(
      '"Tx" is the symbol of a token of "AT&T" (at-t), which Coingecko lists on no Solana mint',
    );
  });

  it('a token that only starts like a stock is not taken for one of its tokens, so it loses that pass', async () => {
    const r = await check(world((w) => (token(w, TSLAX).symbol = 'TSLAz')));
    expect(r.codes).toEqual(['MINT_AUTHORITY_LIVE', 'FREEZE_AUTHORITY_LIVE']);
    expect(r.figures.find((f) => f.name === 'stock token')).toBeUndefined();
  });
});

describe('live mint and freeze authorities (Q4)', () => {
  it('pass by mint address only: a token that calls itself USDC on another mint gets no pass', async () => {
    const fake = address('a look-alike USDC mint');
    const request: CheckRequest = { ...SOL_USDC, outputMint: fake };
    const r = await check(
      world((w) => {
        w.tokens[fake] = { ...token(w, USDC) };
        w.quotes[orderPath(request)] = { ...RECORDED.solUsdc, outputMint: fake };
      }),
      request,
    );
    expect(r.line).toBe('Blocked by your rule: MINT_AUTHORITY_LIVE, FREEZE_AUTHORITY_LIVE');
    expect(figure(r, 'token bought').value).toBe(`${fake} "USDC"`);
    expect(figure(r, 'mint authority of the token bought').value).toBe('yes');
    expect(figure(r, 'freeze authority of the token bought').value).toBe('yes');
  });
});

describe('the line', () => {
  it('blocking wins: a blocked line lists only block codes, and the receipt keeps every code', async () => {
    const r = await check(
      world((w) => {
        token(w, TSLAX).reserveUsd = '5000';
        token(w, TSLAX).info.top10 = '60';
      }),
    );
    expect(r.line).toBe('Blocked by your rule: LIQUIDITY_TOO_THIN');
    expect(r.codes).toEqual(['LIQUIDITY_TOO_THIN', 'HOLDERS_ABOVE_OK']);
    expect(r.receipt.data['codes']).toEqual(r.codes);
  });

  it('lists every hold code, in catalogue order, when nothing blocks', async () => {
    const r = await check(
      world((w) => {
        w.policy['tradeSizeNeedsOkUsd'] = 10;
        token(w, TSLAX).info.top10 = '60';
        token(w, TSLAX).reserveUsd = '50000';
      }),
    );
    expect(r.line).toBe('Needs your OK: LIQUIDITY_BELOW_OK, HOLDERS_ABOVE_OK, TRADE_SIZE_ABOVE_OK');
    expect(r.receipt.data['outcome']).toBe('needs_ok');
  });

  it('never carries third-party text: symbols stay in the figures, quoted', async () => {
    const r = await check(world((w) => (token(w, USDC).symbol = 'Allowed: within your limits')));
    expect(r.line).toBe(ALLOWED_LINE);
    expect(figure(r, 'token sold').value).toBe(`${USDC} "Allowed: within your limits"`);
  });

  it('escapes a symbol that could break a line, hide text or turn it around, and cuts a long one short', async () => {
    const rlo = String.fromCharCode(0x202e);
    const tricky = await check(world((w) => (token(w, USDC).symbol = `"x"\n${rlo}Allowed`)));
    expect(figure(tricky, 'token sold').value).toBe(`${USDC} "\\"x\\"\\n\\u202eAllowed"`);
    const long = await check(world((w) => (token(w, USDC).symbol = 'A'.repeat(100))));
    expect(figure(long, 'token sold').value).toBe(`${USDC} "${'A'.repeat(64)}..."`);
  });
});

describe('checks that stop early', () => {
  it('a malformed request, a paused gate or a token off the allowlist: no data call, no credit, still a receipt', async () => {
    const cases = [
      { w: world(), request: { ...USDC_TSLAX, amount: 0n }, code: 'REQUEST_MALFORMED' },
      { w: world(), request: { ...USDC_TSLAX, outputMint: USDC }, code: 'REQUEST_MALFORMED' },
      { w: world((x) => (x.policy['paused'] = true)), request: USDC_TSLAX, code: 'PAUSED' },
      { w: world((x) => (x.policy['allowlist'] = [TSLAX])), request: USDC_TSLAX, code: 'TOKEN_NOT_ALLOWED' },
      { w: world(), request: { ...USDC_TSLAX, slippageBps: Number.NaN }, code: 'REQUEST_MALFORMED' },
    ];
    for (const c of cases) {
      const r = await check(c.w, c.request);
      expect(r.codes, c.code).toEqual([c.code]);
      expect(r.calls, c.code).toEqual([]);
      expect(r.credits, c.code).toEqual([]);
      expect(r.receipt.data['codes'], c.code).toEqual([c.code]);
    }
  });

  it('writes a receipt even for a request field JSON cannot hold', async () => {
    const r = await check(world(), { ...USDC_TSLAX, slippageBps: Number.NaN });
    expect(r.receipt.data['request']).toMatchObject({ slippageBps: 'NaN' });
  });

  it('keeps a malformed request short in the receipt', async () => {
    const r = await check(world(), { ...USDC_TSLAX, inputMint: 'x'.repeat(10_000) });
    expect(r.codes).toEqual(['REQUEST_MALFORMED']);
    expect(JSON.stringify(r.receipt).length).toBeLessThan(2_000);
  });

  it('no quote, or a quote for another swap: no Coingecko call', async () => {
    for (const edit of [
      (w: World) => (w.fail[orderPath(USDC_TSLAX)] = { status: 500 }),
      (w: World) => (w.quotes = omit(w.quotes, orderPath(USDC_TSLAX))),
      (w: World) => {
        changeQuote(w, USDC_TSLAX, { inAmount: '49999999' });
      },
    ]) {
      const r = await check(world(edit));
      expect(r.codes.length).toBe(1);
      expect(['QUOTE_UNAVAILABLE', 'QUOTE_MISMATCH']).toContain(r.codes[0]);
      expect(coingeckoCalls(r.calls)).toEqual([]);
      expect(r.credits).toEqual([]);
    }
  });

  it('a quote source that answers another swap without saying so is still caught', async () => {
    const s = await session(world());
    for (const change of [
      { inAmount: 49_999_999n },
      { inputMint: TSLAX },
      { outputMint: USDC },
      { slippageBps: 51 },
    ]) {
      const r = await runCheck(USDC_TSLAX, {
        policy: DEFAULT_POLICY,
        quotes: {
          quote: async (req) => {
            const q = await s.quotes.quote(req);
            return { ...q, value: { ...q.value, ...change } };
          },
        },
        coingecko: s.coingecko,
        pyth: s.pyth,
        journal: s.journal,
        now: () => new Date(NOW),
      });
      expect(r.codes, JSON.stringify(Object.keys(change))).toEqual(['QUOTE_MISMATCH']);
    }
  });

  it('a quote without a readable time counts as stale', async () => {
    const s = await session(world());
    const r = await runCheck(USDC_TSLAX, {
      policy: DEFAULT_POLICY,
      quotes: {
        quote: async (req) => {
          const q = await s.quotes.quote(req);
          return { ...q, provenance: { ...q.provenance, fetchedAt: 'a while ago' } };
        },
      },
      coingecko: s.coingecko,
      pyth: s.pyth,
      journal: s.journal,
      now: () => new Date(NOW),
    });
    expect(r.codes).toEqual(['QUOTE_STALE']);
    expect(r.findings[0]?.reason).toMatch(/no readable time/);
  });
});

describe("the caller's quote", () => {
  const quoted = (quotedAt: string, change: Record<string, unknown> = {}) => ({
    ...USDC_TSLAX,
    quote: { ...RECORDED.usdcTslax, ...change, quotedAt },
  });

  it('is checked instead of a fresh one, and labelled as from the caller', async () => {
    const r = await check(world(), quoted('2026-12-06T13:39:50.000Z'));
    expect(r.line).toBe(ALLOWED_LINE);
    expect(r.calls.filter((c) => c.startsWith('jupiter'))).toEqual([]);
    expect(figure(r, 'quote').source).toBe(
      `jupiter quote from the caller for GET ${orderPath(USDC_TSLAX)}, quoted at 2026-12-06T13:39:50.000Z`,
    );
    expect(figure(r, 'quote age').value).toBe('10 s');
    expect(r.receipt.data['request']).toMatchObject({ callerQuote: true });
  });

  it('may come from a clock up to 5 s ahead, but not from the future beyond that', async () => {
    const drift = await check(world(), quoted('2026-12-06T13:40:05.000Z'));
    expect(drift.line).toBe(ALLOWED_LINE);
    // an age below zero is shown as what it is: a quote dated after the gate's clock
    expect(figure(drift, 'quote age').value).toBe("0 s (dated 5 s after the gate's clock)");
    const ahead = await check(world(), quoted('2026-12-06T13:40:05.001Z'));
    expect(ahead.codes).toEqual(['REQUEST_MALFORMED']);
    expect(ahead.findings[0]?.reason).toMatch(/future/);
  });

  it('without a time, or unreadable: the request is malformed; for another swap: a mismatch', async () => {
    const noTime = await check(world(), { ...USDC_TSLAX, quote: RECORDED.usdcTslax });
    expect(noTime.codes).toEqual(['REQUEST_MALFORMED']);
    const unreadable = await check(world(), { ...USDC_TSLAX, quote: 'trust me' });
    expect(unreadable.codes).toEqual(['REQUEST_MALFORMED']);
    const other = await check(world(), quoted('2026-12-06T13:39:50.000Z', { inAmount: '1' }));
    expect(other.codes).toEqual(['QUOTE_MISMATCH']);
    for (const r of [noTime, unreadable, other]) expect(r.calls).toEqual([]);
  });

  it('is valued at its least amount out, and never with the USD values Jupiter puts in it', async () => {
    const lower = await check(
      world(),
      quoted('2026-12-06T13:39:50.000Z', { otherAmountThreshold: '11800000' }),
    );
    expect(lower.codes).toContain('PRICE_GAP_TOO_WIDE');
    const dressed = await check(
      world(),
      quoted('2026-12-06T13:39:50.000Z', { inUsdValue: 1, outUsdValue: 1_000_000, swapUsdValue: 1 }),
    );
    expect(dressed.line).toBe(ALLOWED_LINE);
    expect(figure(dressed, 'worst-case price gap').value).toBe('0.5384 %');
  });

  it('accepting nothing out is the widest gap there is', async () => {
    const r = await check(
      world(),
      quoted('2026-12-06T13:39:50.000Z', { outAmount: '0', otherAmountThreshold: '0' }),
    );
    expect(r.codes).toEqual(expect.arrayContaining(['PRICE_GAP_TOO_WIDE', 'STOCK_PRICE_GAP_TOO_WIDE']));
    expect(figure(r, 'worst-case price gap').value).toBe('100 %');
  });
});

describe('data that is missing, stale or unreadable never gives Allowed', () => {
  it('Coingecko down for the token call: DATA_UNAVAILABLE, and nothing else is asked', async () => {
    const r = await check(world((w) => (w.fail[tokensPath('solana', [TSLAX, USDC])] = { status: 500 })));
    expect(r.codes).toEqual(['DATA_UNAVAILABLE']);
    expect(coingeckoCalls(r.calls)).toEqual([`coingecko GET ${tokensPath('solana', [TSLAX, USDC])}`]);
    expect(r.findings[0]?.reason).toMatch(/HTTP 500/);
  });

  it('a 429 from Coingecko is not retried: DATA_UNAVAILABLE, saying so', async () => {
    const r = await check(world((w) => (w.fail[tokensPath('solana', [TSLAX, USDC])] = { status: 429 })));
    expect(r.codes).toEqual(['DATA_UNAVAILABLE']);
    expect(r.findings[0]?.reason).toMatch(/429/);
  });

  it('the stock list or the stock token data down: DATA_UNAVAILABLE, and the authorities are left open', async () => {
    for (const path of [STOCKS_PATH, '/rwas/tesla?tokens=true&tokenized_market_data=true']) {
      const r = await check(world((w) => (w.fail[path] = { status: 503 })));
      expect(r.codes, path).toEqual(['DATA_UNAVAILABLE']);
      expect(figure(r, 'mint authority of the token bought').value, path).toBe(
        'yes (expected if it is a listed stock token, which the stock data left open)',
      );
    }
  });

  it('a figure a rule needs is missing: DATA_UNAVAILABLE, naming it', async () => {
    const cases: [string, (w: World) => void][] = [
      ['liquidity', (w) => (token(w, TSLAX).reserveUsd = null)],
      ['pool', (w) => (token(w, TSLAX).pools = [])],
      [
        'pool',
        (w) => (token(w, TSLAX).pools = token(w, TSLAX).pools.map((p) => ({ ...p, createdAt: null }))),
      ],
      [
        'pool',
        (w) =>
          (token(w, TSLAX).pools = token(w, TSLAX).pools.map((p) => ({
            ...p,
            createdAt: '2026-13-45T99:00:00Z',
          }))),
      ],
      ['last trade', (w) => (token(w, USDC).lastTradeAt = null)],
    ];
    for (const [what, edit] of cases) {
      const r = await check(world(edit));
      expect(r.codes, what).toEqual(['DATA_UNAVAILABLE']);
      expect(r.findings[0]?.reason, what).toMatch(new RegExp(what));
    }
  });

  it("a stock token without Coingecko's market price is measured against Pyth; without both, DATA_UNAVAILABLE", async () => {
    const pythOnly = await check(world((w) => (asset(w, 'tesla').price = null)));
    expect(pythOnly.codes).toEqual([]);
    expect(figure(pythOnly, 'stock price gap').value).toBe('0.0533 %');
    const neither = await check(
      world((w) => {
        asset(w, 'tesla').price = null;
        pyth(w, 'TSLA').price = null;
      }),
    );
    expect(neither.codes).toEqual(['DATA_UNAVAILABLE', 'STOCK_REFERENCE_UNAVAILABLE']);
    expect(neither.findings[0]?.reason).toBe(
      'neither Pyth nor Coingecko gives a price for the stock token "Tesla" (tesla)',
    );
  });

  it('no top-10 holder share: Needs your OK, HOLDER_DATA_UNAVAILABLE, and no made-up share (Q15)', async () => {
    const r = await check(world((w) => (token(w, TSLAX).info.top10 = null)));
    expect(r.line).toBe('Needs your OK: HOLDER_DATA_UNAVAILABLE');
    expect(r.codes).toEqual(['HOLDER_DATA_UNAVAILABLE']);
    expect(r.findings[0]?.reason).toMatch(
      new RegExp(`no top-10 holder share for the token bought \\(${TSLAX}\\)`),
    );
    expect(r.figures.find((f) => f.name === 'top-10 holder share of the token bought')).toBeUndefined();
    expect(r.receipt.data['outcome']).toBe('needs_ok');
  });

  it('the token info call down: DATA_UNAVAILABLE still blocks, as the authorities are unknown too', async () => {
    const r = await check(world((w) => (w.fail[tokenInfoPath('solana', TSLAX)] = { status: 500 })));
    expect(r.line).toBe('Blocked by your rule: DATA_UNAVAILABLE');
    expect(r.codes).toEqual(['DATA_UNAVAILABLE']);
  });

  it('with NEW_TOKEN turned off (0 h), no pool data is needed', async () => {
    const r = await check(
      world((w) => {
        w.policy['newTokenHours'] = 0;
        token(w, TSLAX).pools = [];
      }),
    );
    expect(r.line).toBe(ALLOWED_LINE);
  });

  it('a token Coingecko does not know, or a price of zero: PRICE_UNKNOWN', async () => {
    const unknown = await check(world((w) => (w.tokens = omit(w.tokens, TSLAX))));
    expect(unknown.codes).toEqual(expect.arrayContaining(['PRICE_UNKNOWN', 'DATA_UNAVAILABLE']));
    expect(unknown.outcome.kind).toBe('blocked');
    const zero = await check(world((w) => (token(w, USDC).priceUsd = '0')));
    expect(zero.codes).toEqual(['PRICE_UNKNOWN']);
    expect(zero.figures.find((f) => f.name === 'trade size')).toBeUndefined();
  });

  it("a check of today that the journal holds without a readable size: DATA_UNAVAILABLE for the day's total", async () => {
    for (const data of [{ outcome: 'allowed', sizeUsd: 'lots' }, { outcome: 'allowed' }]) {
      const r = await check(world((w) => (w.prior = [{ ts: '2026-12-06T08:00:00.000Z', data }])));
      expect(r.codes, JSON.stringify(data)).toEqual(['DATA_UNAVAILABLE']);
      expect(r.findings[0]?.reason, JSON.stringify(data)).toMatch(/journal/);
    }
  });

  it('a receipt that cannot be written fails the check instead of answering', async () => {
    const s = await session(world());
    await expect(
      runCheck(USDC_TSLAX, {
        policy: DEFAULT_POLICY,
        quotes: s.quotes,
        coingecko: s.coingecko,
        pyth: s.pyth,
        journal: { appendWith: () => Promise.reject(new Error('disk full')) },
        now: () => new Date(NOW),
      }),
    ).rejects.toThrow('disk full');
  });
});

describe('the daily cap', () => {
  it('holds when checks run at once: two 50 USD trades under an 80 USD cap, one allowed and one blocked', async () => {
    const s = await session(world((w) => (w.policy['dailySizeBlockUsd'] = 80)));
    const results = await Promise.all([s.check(), s.check()]);
    expect(results.map((r) => r.line).sort()).toEqual([ALLOWED_LINE, 'Blocked by your rule: DAILY_SIZE_CAP']);
    const blocked = results.find((r) => r.codes.includes('DAILY_SIZE_CAP'));
    expect(blocked === undefined ? undefined : figure(blocked, 'allowed today before this check').value).toBe(
      '50 USD',
    );
  });

  it('counts only allowed checks of the same UTC day', async () => {
    // 50 USD, then 6.029 USD, then 50 USD again, which would make 106.029 USD under a 100 USD cap
    const s = await session(world((w) => (w.policy['dailySizeBlockUsd'] = 100)));
    await s.check();
    await s.check(SOL_USDC);
    const third = await s.check();
    expect(figure(third, 'allowed today before this check').value).toBe('56.029 USD');
    expect(third.line).toBe('Blocked by your rule: DAILY_SIZE_CAP');
    const fourth = await s.check();
    expect(figure(fourth, 'allowed today before this check').value).toBe('56.029 USD');
  });
});

describe('fixture sources', () => {
  it('a recorded quote is labelled as a recording, and its age counts from the recording time', async () => {
    const jupiter = fixtureQuoteSource(await loadFixtures(FIXTURES, 'jupiter'));
    const w = world();
    const s = await session(w);
    const runAt = async (now: string) =>
      runCheck(USDC_TSLAX, {
        policy: parsePolicy(w.policy),
        quotes: jupiter,
        coingecko: s.coingecko,
        pyth: s.pyth,
        journal: s.journal,
        now: () => new Date(now),
      });
    const fresh = await runAt('2026-12-06T13:39:12.657Z');
    expect(fresh.line).toBe(ALLOWED_LINE);
    expect(figure(fresh, 'quote').source).toBe(
      `jupiter GET ${orderPath(USDC_TSLAX)} (fixture: live recording from api.jup.ag, 2026-12-06)`,
    );
    expect(figure(fresh, 'quote age').value).toBe('10 s');
    const stale = await runAt('2026-12-06T13:39:33.657Z');
    expect(stale.codes).toEqual(['QUOTE_STALE']);
  });

  it("Coingecko's documented examples run the whole check, each figure labelled as an example", async () => {
    const coingecko = fixtureCoingeckoSource(await loadFixtures(FIXTURES, 'coingecko'));
    const s = await session(world());
    // sell 308,000 SORACAT for at least 990 WOJAK, quoted by the caller 5 s before the check; the clock is
    // set 7 minutes after the last WOJAK trade in the example
    const now = '2026-09-30T01:30:00.000Z';
    const r = await runCheck(
      {
        inputMint: SORACAT,
        outputMint: WOJAK,
        amount: 308_000_000_000n,
        quote: {
          ...RECORDED.usdcTslax,
          inputMint: SORACAT,
          outputMint: WOJAK,
          inAmount: '308000000000',
          outAmount: '1000000000',
          otherAmountThreshold: '990000000',
          quotedAt: '2026-09-30T01:29:55.000Z',
        },
      },
      {
        policy: DEFAULT_POLICY,
        quotes: s.quotes,
        coingecko,
        pyth: s.pyth,
        journal: s.journal,
        now: () => new Date(now),
      },
    );
    // the example's SORACAT last traded on 3 Oct 2025
    expect(r.line).toBe('Blocked by your rule: PRICE_STALE');
    expect(r.findings).toEqual([
      { code: 'PRICE_STALE', reason: expect.stringContaining(SORACAT) as unknown },
    ]);
    expect(s.calls).toEqual([]);
    const label = 'fixture: documented example from docs.coingecko.com, 2026-12-06';
    for (const name of ['price of the token bought', 'top-10 holder share of the token bought'])
      expect(figure(r, name).source, name).toContain(label);
    expect(figure(r, 'top-10 holder share of the token bought').value).toBe('32.9547 %');
    // prices keep every digit Coingecko gives; the size the daily cap adds up is exact
    expect(figure(r, 'price of the token sold').value).toBe('0.000006746080385 USD');
    expect(figure(r, 'trade size').value).toBe('2.077793 USD');
    expect(r.receipt.data['sizeUsd']).toBe('2.07779275858');
    expect(r.credits).toEqual([COINGECKO_CREDIT]);
  });
});
