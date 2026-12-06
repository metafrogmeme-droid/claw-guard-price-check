// Appends that depend on the journal: a check's daily total is read from the receipts before it, inside the
// journal's queue, so two checks running at once cannot both spend the same room under the daily cap.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { Journal, readJournal } from '../src/receipts/journal.js';
import { verifyChain, ZERO_HASH, type Receipt } from '../src/receipts/receipt.js';

const NOW = new Date('2026-12-06T14:00:00.000Z');

async function journalPath(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'cgpc-queue-')), 'receipts.jsonl');
}

describe('Journal.appendWith', () => {
  it('builds each receipt from every receipt before it, one at a time, so concurrent appends see each other', async () => {
    const path = await journalPath();
    const journal = await Journal.open(path, () => NOW);
    const seen: number[] = [];
    const make = (receipts: readonly Receipt[]) => {
      seen.push(receipts.length);
      return { kind: 'check' as const, policyHash: ZERO_HASH, data: { before: receipts.length } };
    };
    const written = await Promise.all([
      journal.appendWith(make),
      journal.appendWith(make),
      journal.appendWith(make),
    ]);
    expect(seen).toEqual([0, 1, 2]);
    expect(written.map((r) => [r.seq, r.data['before']])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
    const onDisk = await readJournal(path);
    expect(onDisk).toEqual(written);
    expect(verifyChain(onDisk).ok).toBe(true);
  });

  it('turns a builder that throws into a rejection of that append only, and writes nothing for it', async () => {
    const path = await journalPath();
    const journal = await Journal.open(path, () => NOW);
    const failing = journal.appendWith(() => {
      throw new Error('the builder gave up');
    });
    const next = journal.append({ kind: 'check', policyHash: ZERO_HASH, data: { n: 1 } });
    await expect(failing).rejects.toThrow('the builder gave up');
    expect((await next).seq).toBe(0);
    expect(await readJournal(path)).toHaveLength(1);
  });
});
