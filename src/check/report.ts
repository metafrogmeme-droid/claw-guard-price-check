// What a check found and what it showed. Findings are kept by rule code, in catalogue order; figures keep the
// source each value came from, and the credit of the data (Coingecko, GeckoTerminal, Pyth) wherever a value
// shows or is computed from it. An answer that shows Coingecko data, from the Coingecko API or from
// GeckoTerminal (Coingecko's onchain data), carries the Coingecko credit first.
import { COINGECKO_CREDIT, GECKOTERMINAL_CREDIT, sourceLine, type Credit, type Sourced } from '../sourced.js';
import { BLOCK_CODES, HOLD_CODES, type RuleCode } from './codes.js';

export interface Finding {
  readonly code: RuleCode;
  /** Why the rule was raised, in plain words. Text from other services in it is quoted. */
  readonly reason: string;
}

export interface Figure {
  readonly name: string;
  readonly value: string;
  /** Where the value came from: a request line (see sourceLine), "computed: ..." or the gate's own records. */
  readonly source: string;
  /** Set when the value shows third-party data (Coingecko, GeckoTerminal, Pyth) or is computed from it. */
  readonly credit?: Credit;
}

const ORDER: readonly RuleCode[] = [...BLOCK_CODES, ...HOLD_CODES];

export class Report {
  readonly #reasons = new Map<RuleCode, string[]>();
  readonly #figures: Figure[] = [];

  /** Raise a rule. A rule raised for two reasons is one finding with both. */
  raise(code: RuleCode, reason: string): void {
    const reasons = this.#reasons.get(code);
    if (reasons === undefined) this.#reasons.set(code, [reason]);
    else reasons.push(reason);
  }

  /** A figure read from a source: its request line, and the source's credit when it has one. */
  sourced(name: string, value: string, from: Sourced<unknown>): void {
    const source = sourceLine(from.provenance);
    this.#figures.push(
      from.credit === undefined ? { name, value, source } : { name, value, source, credit: from.credit },
    );
  }

  /** A figure computed from third-party data, saying how, with the credit of that data. */
  computed(name: string, value: string, how: string, credit: Credit | undefined): void {
    const source = `computed: ${how}`;
    this.#figures.push(credit === undefined ? { name, value, source } : { name, value, source, credit });
  }

  /**
   * The credits of the answer. "Powered by Coingecko API" comes first whenever a figure shows Coingecko data,
   * whether the Coingecko API or GeckoTerminal answered: GeckoTerminal serves Coingecko's onchain data. Then
   * each credit the figures carry, once, in order of first use. Jupiter's quote, Pyth's price and the gate's
   * own figures bring no Coingecko credit.
   */
  get credits(): Credit[] {
    const seen = new Map<string, Credit>();
    for (const f of this.#figures)
      if (f.credit !== undefined && !seen.has(f.credit.url)) seen.set(f.credit.url, f.credit);
    const coingeckoData = seen.has(COINGECKO_CREDIT.url) || seen.has(GECKOTERMINAL_CREDIT.url);
    seen.delete(COINGECKO_CREDIT.url);
    return coingeckoData ? [COINGECKO_CREDIT, ...seen.values()] : [...seen.values()];
  }

  /** A figure from the gate itself (its clock or its journal). */
  own(name: string, value: string, source: string): void {
    this.#figures.push({ name, value, source });
  }

  /** The codes raised, block codes first, each in catalogue order. */
  get codes(): RuleCode[] {
    return ORDER.filter((c) => this.#reasons.has(c));
  }

  get findings(): Finding[] {
    return ORDER.flatMap((code) => {
      const reasons = this.#reasons.get(code);
      return reasons === undefined ? [] : [{ code, reason: reasons.join('; ') }];
    });
  }

  get figures(): Figure[] {
    return [...this.#figures];
  }
}
