// The MCP tools: price_check, the check an agent calls before it signs a Solana swap, and verify_receipt, which
// re-checks a receipt and its devnet anchor. Their descriptors and input schemas are fixed and tested. A tool
// answers with text (the line first) and the same answer as structured content. Input that does not fit the
// schema, or an error inside a tool, is an error result: never one of the three lines, and never a key.
import { MINT_PATTERN, priceCheckInput } from '../app/input.js';
import { InputError, priceCheck } from '../app/price-check.js';
import { checkJson, checkText, verifyJson, verifyText } from '../app/render.js';
import { verifyReceipt, type DevnetReader } from '../app/verify-receipt.js';
import { ANCHOR_KEY_ENV } from '../chain/solana/key-env.js';
import type { Policy } from '../check/policy.js';
import { brief, errorText, record, scrub } from '../http.js';
import { readJournal, type Journal } from '../receipts/journal.js';
import { PYTH_KEY_ENV } from '../reference/pyth.js';
import type { Runtime } from '../runtime.js';

export interface ToolText {
  readonly type: 'text';
  readonly text: string;
}

export interface ToolResult {
  readonly isError?: boolean;
  readonly content: readonly ToolText[];
  readonly structuredContent?: Record<string, unknown>;
}

export interface ToolDescriptor {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly additionalProperties: false;
  };
}

/** What the tools run on: the mode's runtime, the owner's limits, the journal, and a devnet node for verify. */
export interface ToolContext {
  readonly runtime: Runtime;
  readonly policy: Policy;
  readonly journal: Journal;
  readonly node: () => DevnetReader;
  /** The environment, so that no key in it ever reaches an answer. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

const MINT = { type: 'string', pattern: MINT_PATTERN } as const;

export const PRICE_CHECK_TOOL: ToolDescriptor = {
  name: 'price_check',
  description:
    'Call this before you sign a Solana swap. It prices the token from live Coingecko data (GeckoTerminal ' +
    'onchain prices, pool liquidity and trades, holder concentration, mint and freeze authority, tokenized ' +
    "stocks) and the Jupiter quote, compares it with a reference price (Pyth's stock price for a tokenized " +
    'stock), applies the owner\'s limits, and answers with exactly one line first: "Allowed: within your ' +
    'limits", "Needs your OK: <codes>" or "Blocked by your rule: <codes>". Sign only on "Allowed"; on ' +
    '"Needs your OK" ask the owner. Give a token and a size, or two mints and a raw amount. Every check writes ' +
    'a hash-chained receipt. The tool reads data only: it never signs or sends a swap.',
  inputSchema: {
    type: 'object',
    properties: {
      token: {
        type: 'string',
        description:
          'The token to buy (or to sell, with side "sell"): a Coingecko id such as tesla-xstock, a Solana mint, or USDC, USDT or SOL.',
      },
      size: {
        type: 'string',
        pattern: '^[0-9]+(\\.[0-9]+)?$',
        description:
          'Whole units of what is paid, as text: the "with" token (USDC by default) when buying, the token when selling.',
      },
      side: { type: 'string', enum: ['buy', 'sell'], description: 'buy (the default) or sell the token.' },
      with: { type: 'string', description: 'The other token of the swap; USDC by default.' },
      inputMint: { ...MINT, description: 'Instead of token and size: the mint of the token the swap sells.' },
      outputMint: { ...MINT, description: 'Instead of token and size: the mint of the token the swap buys.' },
      amount: {
        type: 'string',
        pattern: '^[1-9][0-9]*$',
        description:
          'With inputMint and outputMint: the amount sold, in raw units of the input token, as digits.',
      },
      slippageBps: {
        type: 'integer',
        minimum: 0,
        maximum: 10000,
        description: 'Slippage to ask the quote for, in basis points; 50 by default.',
      },
      quote: {
        type: 'object',
        description:
          'The exact Jupiter quote you are about to sign, with quotedAt (ISO 8601 UTC). Left out: the tool fetches a quote.',
      },
    },
    additionalProperties: false,
  },
};

export const VERIFY_RECEIPT_TOOL: ToolDescriptor = {
  name: 'verify_receipt',
  description:
    "Re-check a receipt of price_check: the journal's hash chain, the receipt's line against its own codes, " +
    'and the Solana devnet transaction of an anchor that covers it. Answers "Verified" or "Not verified" with ' +
    'each part.',
  inputSchema: {
    type: 'object',
    properties: {
      receipt: {
        type: 'string',
        description: 'The receipt, by sequence number or 64-character hash; the latest check by default.',
      },
      offline: {
        type: 'boolean',
        description: 'Check the hash chain and the line only, without asking devnet.',
      },
    },
    additionalProperties: false,
  },
};

const KEYS: readonly string[] = ['COINGECKO_API_KEY', 'JUPITER_API_KEY', PYTH_KEY_ENV, ANCHOR_KEY_ENV];

function failed(text: string, ctx: ToolContext): ToolResult {
  const clean = KEYS.reduce((t, k) => scrub(t, ctx.env[k]?.trim()), text);
  return { isError: true, content: [{ type: 'text', text: clean }] };
}

export async function handlePriceCheck(args: unknown, ctx: ToolContext): Promise<ToolResult> {
  const input = priceCheckInput(args);
  if (typeof input === 'string') return failed(`invalid input: ${input}`, ctx);
  try {
    const pc = await priceCheck(input, ctx);
    const path = ctx.journal.path;
    return {
      content: [{ type: 'text', text: checkText(pc, path).join('\n') }],
      structuredContent: checkJson(pc, path),
    };
  } catch (e) {
    if (e instanceof InputError) return failed(`cannot check this swap: ${e.message}`, ctx);
    return failed(`the check could not run: ${errorText(e)}`, ctx);
  }
}

export async function handleVerifyReceipt(args: unknown, ctx: ToolContext): Promise<ToolResult> {
  const a = record(args);
  if (a === undefined) return failed('invalid input: the arguments are not an object', ctx);
  const extra = Object.keys(a).find((k) => !(k in VERIFY_RECEIPT_TOOL.inputSchema.properties));
  if (extra !== undefined) return failed(`invalid input: unknown field ${brief(extra, 40)}`, ctx);
  const { receipt, offline } = a;
  if (receipt !== undefined && (typeof receipt !== 'string' || receipt.length > 64)) {
    return failed('invalid input: receipt is a sequence number or a hash, as text', ctx);
  }
  if (offline !== undefined && typeof offline !== 'boolean') {
    return failed('invalid input: offline is true or false', ctx);
  }
  const path = ctx.journal.path;
  try {
    const v = await verifyReceipt(await readJournal(path), {
      target: receipt,
      offline: offline === true,
      node: offline === true ? undefined : ctx.node(),
    });
    return {
      content: [{ type: 'text', text: verifyText(v, path, offline === true).join('\n') }],
      structuredContent: verifyJson(v, path),
    };
  } catch (e) {
    if (e instanceof InputError) return failed(`invalid input: ${e.message}`, ctx);
    return failed(`the receipt could not be verified: ${errorText(e)}`, ctx);
  }
}

export { priceCheckInput } from '../app/input.js';
