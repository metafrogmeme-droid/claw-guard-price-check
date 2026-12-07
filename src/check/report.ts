// What a check found and what it showed. Findings are kept by rule code, in catalogue order; figures keep the
// source each value came from, and the Coingecko credit wherever a value shows or is computed from Coingecko
// data.
import { COINGECKO_CREDIT, sourceLine, type Credit, type Sourced } from '../sourced.js';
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
  /** Set when the value shows Coingecko data or is computed from it. */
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

  /** A figure computed from Coingecko data, saying how. */
  computed(name: string, value: string, how: string): void {
    this.#figures.push({ name, value, source: `computed: ${how}`, credit: COINGECKO_CREDIT });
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
