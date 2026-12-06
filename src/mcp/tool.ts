// The MCP tool `price_check`. M0: the descriptor and its input schema are fixed and tested; the handler is not
// built yet (MVP) and answers with an error result, never with one of the three check lines. The MVP serves it
// over stdio with the MCP TypeScript SDK.
import { brief, record } from '../http.js';
import { requestProblem } from '../quote/request.js';

export interface ToolText {
  readonly type: 'text';
  readonly text: string;
}

export interface ToolResult {
  readonly isError?: boolean;
  readonly content: readonly ToolText[];
}

export interface ToolDescriptor {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly required: readonly string[];
    readonly additionalProperties: false;
  };
}

const MINT = { type: 'string', pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$' } as const;

export const PRICE_CHECK_TOOL: ToolDescriptor = {
  name: 'price_check',
  description:
    'Call this before you sign a Solana swap. It compares the swap quote with Coingecko data (onchain token ' +
    "price, pool liquidity, holder concentration and security flags, tokenized stock prices) and the owner's " +
    'limits, and answers with exactly one line: "Allowed: within your limits", "Needs your OK: <codes>" or ' +
    '"Blocked by your rule: <codes>". Sign only on "Allowed". The tool reads data only: it never signs or ' +
    'sends a swap.',
  inputSchema: {
    type: 'object',
    properties: {
      inputMint: { ...MINT, description: 'Mint address of the token the swap sells.' },
      outputMint: { ...MINT, description: 'Mint address of the token the swap buys.' },
      amount: {
        type: 'string',
        pattern: '^[1-9][0-9]*$',
        description:
          'Amount sold, in raw units of the input token (its smallest unit), as a string of digits.',
      },
      slippageBps: {
        type: 'integer',
        minimum: 0,
        maximum: 10000,
        description: 'Slippage to ask the quote for, in basis points. Left out: the quote source picks it.',
      },
      quote: {
        type: 'object',
        description:
          'The exact quote you are about to sign, as the quote API returned it. Left out: the tool fetches a quote.',
      },
    },
    required: ['inputMint', 'outputMint', 'amount'],
    additionalProperties: false,
  },
};

const FIELDS = Object.keys(PRICE_CHECK_TOOL.inputSchema.properties);

/** What is wrong with the arguments, by the input schema, or undefined when they fit. */
function inputProblem(args: unknown): string | undefined {
  const a = record(args);
  if (a === undefined) return 'the arguments are not an object';
  const extra = Object.keys(a).find((k) => !FIELDS.includes(k));
  if (extra !== undefined) return `unknown field ${brief(extra, 40)}`;
  const { inputMint, outputMint, amount, slippageBps, quote } = a;
  if (typeof inputMint !== 'string' || typeof outputMint !== 'string') {
    return 'inputMint and outputMint are required, as mint addresses';
  }
  if (typeof amount !== 'string' || !/^[1-9][0-9]*$/.test(amount)) {
    return 'amount is required, as a string of digits above 0 (raw units)';
  }
  if (slippageBps !== undefined && typeof slippageBps !== 'number') return 'slippageBps is not a number';
  if (quote !== undefined && record(quote) === undefined) return 'quote is not an object';
  return requestProblem({
    inputMint,
    outputMint,
    amount: BigInt(amount),
    ...(slippageBps === undefined ? {} : { slippageBps }),
  });
}

const errorResult = (text: string): ToolResult => ({ isError: true, content: [{ type: 'text', text }] });

export function handlePriceCheck(args: unknown): Promise<ToolResult> {
  // a Promise, so that anything thrown becomes a rejection the server reports
  return new Promise((resolve) => {
    const problem = inputProblem(args);
    resolve(
      errorResult(
        problem === undefined
          ? 'price_check is not built yet: the input is valid, but the check comes in M1 and this tool in the MVP (Fri 11 Dec). Nothing was checked; do not sign on this answer.'
          : `invalid input: ${problem}`,
      ),
    );
  });
}
