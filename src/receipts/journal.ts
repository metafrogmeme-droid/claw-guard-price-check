// The append-only receipt journal: JSON Lines, one receipt per line. Appends are queued, so concurrent checks
// never fork the chain, and a journal whose chain does not verify is never extended.
import type { Receipt, ReceiptKind } from './receipt.js';

/** Throws on a line that is not JSON, naming the line. */
export function parseJournal(_text: string): Receipt[] {
  throw new Error('not implemented');
}

/** The receipts in a journal file; a missing file is an empty journal. */
export function readJournal(_path: string): Promise<Receipt[]> {
  return Promise.reject(new Error('not implemented'));
}

export interface AppendFields {
  readonly kind: ReceiptKind;
  readonly policyHash: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export class Journal {
  private constructor() {
    throw new Error('not implemented');
  }

  /**
   * Open (or start) the journal at `path`. Throws when the receipts already there do not verify: a broken
   * chain is reported, never extended. `now` is the clock for receipt times.
   */
  static open(_path: string, _now?: () => Date): Promise<Journal> {
    return Promise.reject(new Error('not implemented'));
  }

  get head(): Receipt | undefined {
    throw new Error('not implemented');
  }

  get receipts(): readonly Receipt[] {
    throw new Error('not implemented');
  }

  /** Append one receipt and write it. Calls are queued, so the chain never forks. */
  append(_fields: AppendFields): Promise<Receipt> {
    return Promise.reject(new Error('not implemented'));
  }
}
