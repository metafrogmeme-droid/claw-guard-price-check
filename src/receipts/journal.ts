// The append-only receipt journal: JSON Lines, one receipt per line, each line the receipt's canonical JSON.
// Appends are queued, so concurrent checks never fork the chain, and a journal whose chain does not verify is
// never extended.
//
// Adapted from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// src/receipts/journal.ts at 41326122: the chain is verified when the journal is opened, lines are canonical
// JSON, and receipts are not signed. See PROVENANCE.md.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { canonicalJson } from './canonical.js';
import { nextReceipt, ReceiptError, verifyChain, type Receipt, type ReceiptKind } from './receipt.js';

/** Throws on a line that is not JSON, or not a receipt object, naming the line. */
export function parseJournal(text: string): Receipt[] {
  const out: Receipt[] = [];
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new ReceiptError(`journal line ${i + 1} is not JSON`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ReceiptError(`journal line ${i + 1} is not a receipt`);
    }
    out.push(parsed as Receipt);
  });
  return out;
}

/** The receipts in a journal file; a missing file is an empty journal. */
export async function readJournal(path: string): Promise<Receipt[]> {
  try {
    return parseJournal(await readFile(path, 'utf8'));
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return [];
    throw e;
  }
}

export interface AppendFields {
  readonly kind: ReceiptKind;
  readonly policyHash: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export class Journal {
  readonly #receipts: Receipt[];
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(
    readonly path: string,
    receipts: Receipt[],
    private readonly now: () => Date,
  ) {
    this.#receipts = receipts;
  }

  /**
   * Open (or start) the journal at `path`. Throws when the receipts already there do not verify: a broken
   * chain is reported, never extended. `now` is the clock for receipt times.
   */
  static async open(path: string, now: () => Date = () => new Date()): Promise<Journal> {
    await mkdir(dirname(path), { recursive: true });
    const receipts = await readJournal(path);
    const first = verifyChain(receipts).problems[0];
    if (first !== undefined) {
      throw new ReceiptError(
        `the journal at ${path} does not verify, so it is not extended: receipt ${first.seq}: ${first.problem}`,
      );
    }
    return new Journal(path, receipts, now);
  }

  get head(): Receipt | undefined {
    return this.#receipts.at(-1);
  }

  get receipts(): readonly Receipt[] {
    return this.#receipts;
  }

  /** Append one receipt and write it. Calls are queued, so the chain never forks. */
  append(fields: AppendFields): Promise<Receipt> {
    const next = this.#queue.then(async () => {
      const r = nextReceipt(this.head, { ...fields, ts: this.now().toISOString() });
      await appendFile(this.path, `${canonicalJson(r)}\n`, 'utf8');
      this.#receipts.push(r);
      return r;
    });
    this.#queue = next.catch(() => undefined);
    return next;
  }
}
