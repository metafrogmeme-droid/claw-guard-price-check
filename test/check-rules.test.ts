// Every rule of PLAN section 6, through the whole check: for each code, one case that raises it and one next
// to it that does not. Where a limit has a number, the second case sits on the limit itself ("above 1 %" is
// not raised at exactly 1 %). The table is typed by the code catalogue, so a new code without its two cases
// does not compile, and a test checks the table against the catalogue at run time too.
import { describe, expect, it } from 'vitest';

import { BLOCK_CODES, HOLD_CODES, isBlockCode, type RuleCode } from '../src/check/codes.js';
import type { CheckRequest } from '../src/check/pipeline.js';
import { USDC_MINT } from '../src/check/policy.js';
import { tokenInfoPath } from '../src/coingecko/requests.js';
import { orderPath } from '../src/quote/jupiter.js';
import {
  asset,
  changeQuote,
  check,
  LOOKALIKE,
  pyth,
  RECORDED,
  token,
  TSLAX,
  USDC,
  USDC_LOOKALIKE,
  USDC_TSLAX,
  world,
  type World,
} from './fixtures/check/world.js';

interface Case {
  readonly edit?: (w: World) => void;
  readonly request?: CheckRequest;
}

/** The recorded TSLAx quote as the caller would pass it, fetched at `quotedAt`. */
const callerQuote = (quotedAt: string): CheckRequest => ({
  ...USDC_TSLAX,
  quote: { ...RECORDED.usdcTslax, quotedAt },
});

/** A look-alike of TSLAx: the same figures and symbol on a mint Coingecko does not list for Tesla. */
function addLookalike(w: World): void {
  w.tokens[LOOKALIKE] = {
    ...token(w, TSLAX),
    info: { top10: '40', mint: 'no', freeze: 'no', honeypot: 'no' },
  };
  w.quotes[orderPath(USDC_LOOKALIKE)] = { ...RECORDED.usdcTslax, outputMint: LOOKALIKE };
}

/** Pyth's TSLA price, published at `publishedAt`, with the market open or closed. */
function pythPublished(open: boolean, publishedAt: string): (w: World) => void {
  return (w) => {
    const p = pyth(w, 'TSLA');
    p.open = open;
    p.publishedAt = publishedAt;
  };
}

/** Moves the oldest top pool of TSLAx to `createdAt`. */
function oldestPoolCreatedAt(createdAt: string): (w: World) => void {
  return (w) => {
    const [oldest] = token(w, TSLAX).pools;
    if (oldest === undefined) throw new Error('TSLAx has no pool in this world');
    oldest.createdAt = createdAt;
  };
}

/**
 * Today's allowed checks add up to `spent` USD. A check from yesterday, a blocked one today and one that needed
 * the owner's OK today do not count.
 */
function spentToday(spent: string): (w: World) => void {
  return (w) => {
    w.prior = [
      { ts: '2026-12-05T23:59:59.999Z', data: { outcome: 'allowed', sizeUsd: '1000000' } },
      { ts: '2026-12-06T00:00:00.000Z', data: { outcome: 'allowed', sizeUsd: spent } },
      { ts: '2026-12-06T09:00:00.000Z', data: { outcome: 'blocked', sizeUsd: '1000000' } },
      { ts: '2026-12-06T10:00:00.000Z', data: { outcome: 'needs_ok', sizeUsd: '1000000' } },
    ];
  };
}

const CASES: Readonly<Record<RuleCode, { readonly raises: Case; readonly passes: Case }>> = {
  REQUEST_MALFORMED: {
    raises: { request: { ...USDC_TSLAX, inputMint: 'not-a-mint' } },
    passes: {},
  },
  PAUSED: {
    raises: { edit: (w) => (w.policy['paused'] = true) },
    passes: { edit: (w) => (w.policy['paused'] = false) },
  },
  QUOTE_UNAVAILABLE: {
    raises: { edit: (w) => (w.fail[orderPath(USDC_TSLAX)] = { status: 429 }) },
    passes: {},
  },
  QUOTE_STALE: {
    // 30.001 s and 30 s before the check
    raises: { request: callerQuote('2026-12-06T13:39:29.999Z') },
    passes: { request: callerQuote('2026-12-06T13:39:30.000Z') },
  },
  QUOTE_MISMATCH: {
    raises: {
      edit: (w) => {
        changeQuote(w, USDC_TSLAX, { outputMint: USDC_MINT });
      },
    },
    passes: {},
  },
  PRICE_UNKNOWN: {
    raises: { edit: (w) => (token(w, TSLAX).priceUsd = null) },
    passes: {},
  },
  PRICE_STALE: {
    // Coingecko gives trade times in whole seconds: 60 min and 1 ms before the check, and 60 min
    raises: {
      edit: (w) => {
        token(w, TSLAX).lastTradeAt = '2026-12-06T12:40:00Z';
        w.now = '2026-12-06T13:40:00.001Z';
      },
    },
    passes: { edit: (w) => (token(w, TSLAX).lastTradeAt = '2026-12-06T12:40:00Z') },
  },
  PRICE_GAP_ABOVE_OK: {
    // 50 USDC for at least 0.1212946 TSLAx: a worst-case gap of 1.0236 % at 408 USD, 0.9993 % at 408.1 USD
    raises: { edit: (w) => (token(w, TSLAX).priceUsd = '408') },
    passes: { edit: (w) => (token(w, TSLAX).priceUsd = '408.1') },
  },
  PRICE_GAP_TOO_WIDE: {
    // 4.1773 % at 395 USD, 2.9643 % at 400 USD
    raises: { edit: (w) => (token(w, TSLAX).priceUsd = '395') },
    passes: { edit: (w) => (token(w, TSLAX).priceUsd = '400') },
  },
  LIQUIDITY_BELOW_OK: {
    raises: { edit: (w) => (token(w, TSLAX).reserveUsd = '99999.99') },
    passes: { edit: (w) => (token(w, TSLAX).reserveUsd = '100000') },
  },
  LIQUIDITY_TOO_THIN: {
    raises: { edit: (w) => (token(w, TSLAX).reserveUsd = '9999.99') },
    passes: { edit: (w) => (token(w, TSLAX).reserveUsd = '10000') },
  },
  HOLDERS_ABOVE_OK: {
    raises: { edit: (w) => (token(w, TSLAX).info.top10 = '50.0001') },
    passes: { edit: (w) => (token(w, TSLAX).info.top10 = '50') },
  },
  HOLDERS_TOO_CONCENTRATED: {
    raises: { edit: (w) => (token(w, TSLAX).info.top10 = '80.0001') },
    passes: { edit: (w) => (token(w, TSLAX).info.top10 = '80') },
  },
  HOLDER_DATA_UNAVAILABLE: {
    // the token info answer gives no top-10 holder share (Q15: the owner's OK, not a block); 0 % is a figure
    raises: { edit: (w) => (token(w, TSLAX).info.top10 = null) },
    passes: { edit: (w) => (token(w, TSLAX).info.top10 = '0') },
  },
  MINT_AUTHORITY_LIVE: {
    // TSLAx keeps a live mint authority; the owner no longer expects one on listed stock tokens
    raises: {
      edit: (w) => {
        w.policy['listedStockTokensExpectAuthority'] = false;
        token(w, TSLAX).info.freeze = 'no';
      },
    },
    passes: {
      edit: (w) => {
        w.policy['listedStockTokensExpectAuthority'] = false;
        w.policy['expectedAuthorityMints'] = [TSLAX];
        token(w, TSLAX).info.freeze = 'no';
      },
    },
  },
  FREEZE_AUTHORITY_LIVE: {
    raises: {
      edit: (w) => {
        w.policy['listedStockTokensExpectAuthority'] = false;
        token(w, TSLAX).info.mint = 'no';
      },
    },
    passes: {
      edit: (w) => {
        w.policy['listedStockTokensExpectAuthority'] = false;
        w.policy['expectedAuthorityMints'] = [TSLAX];
        token(w, TSLAX).info.mint = 'no';
      },
    },
  },
  HONEYPOT_FLAGGED: {
    raises: { edit: (w) => (token(w, TSLAX).info.honeypot = 'yes') },
    passes: { edit: (w) => (token(w, TSLAX).info.honeypot = 'unknown') },
  },
  SECURITY_UNKNOWN: {
    raises: {
      edit: (w) => {
        w.policy['listedStockTokensExpectAuthority'] = false;
        token(w, TSLAX).info.mint = null;
        token(w, TSLAX).info.freeze = 'no';
      },
    },
    passes: {
      edit: (w) => {
        w.policy['listedStockTokensExpectAuthority'] = false;
        w.policy['expectedAuthorityMints'] = [TSLAX];
        token(w, TSLAX).info.mint = null;
        token(w, TSLAX).info.freeze = 'no';
      },
    },
  },
  NEW_TOKEN: {
    // the token's oldest top pool decides its age; TSLAx also has a pool from this morning
    raises: { edit: oldestPoolCreatedAt('2026-12-05T13:40:00.001Z') },
    passes: { edit: oldestPoolCreatedAt('2026-12-05T13:40:00Z') },
  },
  STOCK_TOKEN_NOT_LISTED: {
    raises: { edit: addLookalike, request: USDC_LOOKALIKE },
    passes: { edit: addLookalike },
  },
  STOCK_PRICE_GAP_TOO_WIDE: {
    // 50 USDC buys at least 0.1212946 TSLAx: 412.2195 USD each, 2.0017 % above Pyth's 404.13 and 1.9992 %
    // above 404.14 (Coingecko's 412 stays within 2 % of both)
    raises: { edit: (w) => (pyth(w, 'TSLA').price = '404.13') },
    passes: { edit: (w) => (pyth(w, 'TSLA').price = '404.14') },
  },
  STOCK_REFERENCE_UNAVAILABLE: {
    // the market open, and Pyth's price 301 s old against a 300 s limit
    raises: { edit: pythPublished(true, '2026-12-06T13:34:59Z') },
    passes: { edit: pythPublished(true, '2026-12-06T13:35:00Z') },
  },
  STOCK_REFERENCE_DISAGREES: {
    // Coingecko's 420.25 is 2.0024 % above Pyth's 412, and 420.24 exactly 2 %
    raises: { edit: (w) => (asset(w, 'tesla').price = 420.25) },
    passes: { edit: (w) => (asset(w, 'tesla').price = 420.24) },
  },
  TRADE_SIZE_ABOVE_OK: {
    // the recorded trade is worth exactly 50 USD at Coingecko prices
    raises: { edit: (w) => (w.policy['tradeSizeNeedsOkUsd'] = 49.99) },
    passes: { edit: (w) => (w.policy['tradeSizeNeedsOkUsd'] = 50) },
  },
  TRADE_SIZE_CAP: {
    raises: { edit: (w) => Object.assign(w.policy, { tradeSizeNeedsOkUsd: 10, tradeSizeBlockUsd: 49.99 }) },
    passes: { edit: (w) => Object.assign(w.policy, { tradeSizeNeedsOkUsd: 10, tradeSizeBlockUsd: 50 }) },
  },
  DAILY_SIZE_CAP: {
    // the cap is 5000 USD a UTC day; this trade adds 50
    raises: { edit: spentToday('4950.01') },
    passes: { edit: spentToday('4950') },
  },
  TOKEN_NOT_ALLOWED: {
    raises: { edit: (w) => (w.policy['allowlist'] = [USDC]) },
    passes: { edit: (w) => (w.policy['allowlist'] = [USDC, TSLAX]) },
  },
  DATA_UNAVAILABLE: {
    raises: { edit: (w) => (w.fail[tokenInfoPath('solana', TSLAX)] = { status: 500 }) },
    passes: {},
  },
};

const run = (c: Case) => check(world(c.edit), c.request);

describe('the base world', () => {
  it('is within every default limit: the recorded TSLAx quote is allowed', async () => {
    const r = await check(world());
    expect(r.line).toBe('Allowed: within your limits');
    expect(r.codes).toEqual([]);
  });

  it('has a case for every code of the catalogue, and for nothing else', () => {
    expect(Object.keys(CASES).sort()).toEqual([...BLOCK_CODES, ...HOLD_CODES].sort());
  });
});

describe.each([...BLOCK_CODES, ...HOLD_CODES])('%s', (code) => {
  const c = CASES[code];

  it('is raised by its case, with a reason, and decides the line', async () => {
    const r = await run(c.raises);
    expect(r.codes).toContain(code);
    expect(r.findings.find((f) => f.code === code)?.reason).toMatch(/\S/);
    if (isBlockCode(code)) {
      expect(r.outcome.kind).toBe('blocked');
      expect(r.line).toMatch(new RegExp(`^Blocked by your rule: (.+, )?${code}(, |$)`));
    } else {
      expect(r.outcome).toEqual({ kind: 'needs_ok', codes: [code] });
      expect(r.line).toBe(`Needs your OK: ${code}`);
    }
  });

  it('is not raised by the case next to it', async () => {
    const r = await run(c.passes);
    expect(r.codes).not.toContain(code);
  });
});
