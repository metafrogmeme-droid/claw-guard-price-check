// A receipt log in memory, for the browser page: the same hash chain as the journal (journal.ts), kept for as
// long as the page is open and written nowhere.
import type { AppendFields, ReceiptLog } from './journal.js';
import { nextReceipt, type Receipt } from './receipt.js';

export class MemoryLog implements ReceiptLog {
  readonly #receipts: Receipt[] = [];
  #queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly now: () => Date = () => new Date()) {}

  get receipts(): readonly Receipt[] {
    return this.#receipts;
  }

  /** As Journal.appendWith: one append at a time, each seeing every receipt before it. */
  appendWith(make: (receipts: readonly Receipt[]) => AppendFields): Promise<Receipt> {
    const next = this.#queue.then(() => {
      const r = nextReceipt(this.#receipts.at(-1), { ...make(this.#receipts), ts: this.now().toISOString() });
      this.#receipts.push(r);
      return r;
    });
    this.#queue = next.catch(() => undefined);
    return next;
  }
}
