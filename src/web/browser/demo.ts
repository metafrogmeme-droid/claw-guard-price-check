// What the page runs in the browser: a check on the demo set (fixture mode), under the default policy, with its
// receipts kept in memory. The answer has the same shape as the web API's (checkJson).
import { priceCheckInput } from '../../app/input.js';
import { InputError, priceCheck } from '../../app/price-check.js';
import { checkJson } from '../../app/render.js';
import { DEFAULT_POLICY } from '../../check/policy.js';
import type { Fixture } from '../../fixtures/envelope.js';
import { errorText } from '../../http.js';
import { MemoryLog } from '../../receipts/memory-log.js';
import type { Receipt } from '../../receipts/receipt.js';
import { fixtureRuntime } from '../../runtime.js';

export { SCENARIOS } from '../../fixtures/scenarios.js';

export type Answer =
  | { readonly ok: true; readonly answer: Record<string, unknown> }
  | { readonly ok: false; readonly error: string };

export interface Demo {
  check(args: unknown): Promise<Answer>;
  readonly receipts: readonly Receipt[];
}

export interface CreditLink {
  readonly text: string;
  readonly url: string;
}

/**
 * The links the page shows under an answer (#credits): each credit of the answer with its text and an https
 * address, in the answer's order, so "Powered by Coingecko API" comes first wherever Coingecko data is shown.
 */
export function creditLinks(answer: Readonly<Record<string, unknown>>): CreditLink[] {
  const credits: unknown = answer['credits'];
  if (!Array.isArray(credits)) return [];
  return credits.flatMap((c: unknown): CreditLink[] => {
    if (typeof c !== 'object' || c === null) return [];
    const { text, url } = c as { text?: unknown; url?: unknown };
    return typeof text === 'string' && typeof url === 'string' && url.startsWith('https://')
      ? [{ text, url }]
      : [];
  });
}

export function demo(fixtures: readonly Fixture[]): Demo {
  const runtime = fixtureRuntime(fixtures);
  const log = new MemoryLog();
  return {
    get receipts() {
      return log.receipts;
    },
    async check(args) {
      const input = priceCheckInput(args);
      if (typeof input === 'string') return { ok: false, error: `invalid input: ${input}` };
      try {
        const pc = await priceCheck(input, { runtime, policy: DEFAULT_POLICY, journal: log });
        return { ok: true, answer: checkJson(pc, undefined) };
      } catch (e) {
        if (e instanceof InputError) return { ok: false, error: `cannot check this swap: ${e.message}` };
        return { ok: false, error: `the check could not run: ${errorText(e)}` };
      }
    },
  };
}
