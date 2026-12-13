// One check as every entry point runs it: the CLI, the MCP server and the web API. The swap is a token and a
// size (a Coingecko id, a symbol of a known token or a mint, and whole units of what is paid), or two mints and
// a raw amount. It runs on the runtime of the mode: in fixture mode only the recorded demo swaps can be
// checked, and the answer says "fixture data".
import { runCheck, type CheckRequest, type CheckResult } from '../check/pipeline.js';
import type { Policy } from '../check/policy.js';
import { buildRequest, ResolveError, type TokenCheck } from '../check/resolve.js';
import { SCENARIOS } from '../fixtures/scenarios.js';
import { requestProblem } from '../quote/request.js';
import type { ReceiptLog } from '../receipts/journal.js';
import type { Runtime } from '../runtime.js';
import { knownToken } from '../tokens.js';

/** The input cannot be checked as given: a usage error, not a check. Nothing is written for it. */
export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

export interface ByToken extends TokenCheck {
  /** The quote the caller is about to sign (see CheckRequest.quote). */
  readonly quote?: unknown;
}

export interface ByMints {
  readonly inputMint: string;
  readonly outputMint: string;
  /** Raw units of the input token. */
  readonly amount: bigint;
  readonly slippageBps?: number;
  readonly quote?: unknown;
}

export type SwapInput = ByToken | ByMints;

export interface PriceCheck {
  readonly result: CheckResult;
  /** One line saying what the swap is. */
  readonly swap: string;
  /** "fixture data" in fixture mode; undefined live. */
  readonly label: string | undefined;
}

export interface PriceCheckDeps {
  readonly runtime: Runtime;
  readonly policy: Policy;
  readonly journal: ReceiptLog;
}

/** The demo swaps fixture mode can check, as `check` takes them. */
export function demoSwaps(): string {
  return SCENARIOS.map((s) => `${s.token} --size ${s.size} (${s.name})`).join('; ');
}

const noRecording = (): InputError =>
  new InputError(
    `fixture data holds recordings of the demo swaps only, each bought with USDC: ${demoSwaps()}`,
  );

const symbolOf = (mint: string): string => knownToken(mint)?.symbol ?? mint;

async function request(input: SwapInput, runtime: Runtime): Promise<{ request: CheckRequest; swap: string }> {
  if ('inputMint' in input) {
    const r: CheckRequest = {
      inputMint: input.inputMint,
      outputMint: input.outputMint,
      amount: input.amount,
      ...(input.slippageBps === undefined ? {} : { slippageBps: input.slippageBps }),
    };
    const problem = requestProblem(r);
    if (problem !== undefined) throw new InputError(problem);
    return {
      request: input.quote === undefined ? r : { ...r, quote: input.quote },
      swap: `swap ${input.amount.toString()} raw units of ${symbolOf(input.inputMint)} for ${symbolOf(input.outputMint)}`,
    };
  }
  try {
    const built = await buildRequest(input, runtime.coingecko);
    return {
      request: input.quote === undefined ? built.request : { ...built.request, quote: input.quote },
      swap: built.summary,
    };
  } catch (e) {
    if (!(e instanceof ResolveError)) throw e;
    // in fixture mode, a lookup that fails is one that was not recorded
    throw runtime.mode === 'fixture' && e.lookup ? noRecording() : new InputError(e.message);
  }
}

/** Check a swap and write its receipt. Throws InputError, before any check, for input it cannot check. */
export async function priceCheck(input: SwapInput, deps: PriceCheckDeps): Promise<PriceCheck> {
  const { runtime } = deps;
  const built = await request(input, runtime);
  const now = runtime.clockFor(built.request);
  if (now === undefined) {
    if (built.request.quote !== undefined) {
      throw new InputError(
        "fixture data: the caller's quote has no readable quotedAt time, so there is no clock to check it on",
      );
    }
    throw noRecording();
  }
  const result = await runCheck(built.request, {
    policy: deps.policy,
    quotes: runtime.quotes,
    coingecko: runtime.coingecko,
    pyth: runtime.pyth,
    journal: deps.journal,
    now: () => now,
    label: runtime.label,
  });
  return { result, swap: built.swap, label: runtime.label };
}
