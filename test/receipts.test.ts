// Canonical JSON, the hash-linked receipts and the append-only journal.
//
// The chain and journal cases are adapted from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur
// (RUNECLAW)), test/receipts.test.ts at 41326122, with sha256 in place of keccak256 and without the
// per-receipt signature (open question Q10). See PROVENANCE.md.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson, sha256Hex } from '../src/receipts/canonical.js';
import { Journal, parseJournal, readJournal } from '../src/receipts/journal.js';
import {
  bodyOf,
  hashBody,
  nextReceipt,
  RECEIPT_VERSION,
  ReceiptError,
  verifyChain,
  ZERO_HASH,
  type Receipt,
  type ReceiptFields,
  type ReceiptKind,
} from '../src/receipts/receipt.js';

/** sha256 of "test": stands in for the hash of the owner's policy. */
const POLICY = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
const at = (s: number): string => new Date(Date.UTC(2026, 11, 6, 12, 0, s)).toISOString();
const fields = (
  i: number,
  data: Readonly<Record<string, unknown>> = { i, n: 10n ** 20n },
): ReceiptFields => ({
  ts: at(i),
  kind: 'check',
  policyHash: POLICY,
  data,
});

function chain(n: number): Receipt[] {
  const out: Receipt[] = [];
  for (let i = 0; i < n; i++) out.push(nextReceipt(out.at(-1), fields(i)));
  return out;
}

function four(): [Receipt, Receipt, Receipt, Receipt] {
  const [a, b, c, d] = chain(4);
  if (a === undefined || b === undefined || c === undefined || d === undefined)
    throw new Error('short chain');
  return [a, b, c, d];
}

/** A clock that starts one second after `start` and moves one second a call. */
function clock(start: string): () => Date {
  let ms = Date.parse(start);
  return () => new Date((ms += 1000));
}

describe('canonical JSON', () => {
  it('sorts keys at every level, drops undefined fields and writes bigints as decimal strings', () => {
    expect(canonicalJson({ b: 1, a: [3, { d: undefined, c: 2n }], e: 'x', C: null })).toBe(
      '{"C":null,"a":[3,{"c":"2"}],"b":1,"e":"x"}',
    );
    const shared = { a: 1 };
    expect(canonicalJson({ p: shared, q: [shared] })).toBe('{"p":{"a":1},"q":[{"a":1}]}');
    expect(canonicalJson(Object.assign(Object.create(null) as object, { b: 2, a: 1 }))).toBe('{"a":1,"b":2}');
  });

  it('writes text, numbers and the rest as JSON does', () => {
    expect(canonicalJson('line\n"quoted" ü')).toBe(JSON.stringify('line\n"quoted" ü'));
    expect(canonicalJson(-0)).toBe('0');
    expect(canonicalJson(1.5e-7)).toBe('1.5e-7');
    expect(canonicalJson(-12n)).toBe('"-12"');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson([])).toBe('[]');
    expect(canonicalJson({})).toBe('{}');
  });

  it('refuses a value with no canonical form', () => {
    expect(canonicalJson({ ok: [1] })).toBe('{"ok":[1]}');
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    const values: unknown[] = [
      NaN,
      Infinity,
      -Infinity,
      { n: NaN },
      undefined,
      [undefined],
      () => 1,
      Symbol('s'),
      cyclic,
      [cyclic],
      new Map([['a', 1]]),
      new Date(0),
      new (class Point {
        x = 1;
      })(),
    ];
    for (const v of values) expect(() => canonicalJson(v), typeof v).toThrow();
  });

  it('property: one text per value, whatever the key order', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        const text = canonicalJson(v);
        expect(canonicalJson(JSON.parse(text))).toBe(text);
      }),
    );
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (o) => {
        const reversed = Object.fromEntries(Object.entries(o).reverse());
        expect(canonicalJson(reversed)).toBe(canonicalJson(o));
      }),
    );
  });

  it('hashes UTF-8 text with sha256, as 64 lowercase hex characters', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('ü')).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex('ü')).not.toBe(sha256Hex('u'));
  });
});

describe('receipts', () => {
  it('chain from the zero hash, one sequence number after another, and verify', () => {
    const rs = four();
    const [r0, r1, , r3] = rs;
    expect(r0).toMatchObject({
      v: RECEIPT_VERSION,
      seq: 0,
      ts: at(0),
      kind: 'check',
      prevHash: ZERO_HASH,
      policyHash: POLICY,
      data: { i: 0, n: '100000000000000000000' },
    });
    expect(ZERO_HASH).toBe('0'.repeat(64));
    expect(r1.prevHash).toBe(r0.hash);
    expect(r3.seq).toBe(3);
    expect(r0.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashBody(bodyOf(r0))).toBe(r0.hash);
    expect(verifyChain(rs)).toEqual({ ok: true, count: 4, head: r3.hash, problems: [] });
    expect(verifyChain([])).toEqual({ ok: true, count: 0, head: ZERO_HASH, problems: [] });
  });

  it('hash sha256 of the canonical JSON of every field but the hash', () => {
    const r = nextReceipt(undefined, {
      ts: '2026-12-06T12:00:00.000Z',
      kind: 'check',
      policyHash: POLICY,
      data: { line: 'Allowed: within your limits' },
    });
    const text = `{"data":{"line":"Allowed: within your limits"},"kind":"check","policyHash":"${POLICY}","prevHash":"${ZERO_HASH}","seq":0,"ts":"2026-12-06T12:00:00.000Z","v":1}`;
    expect(canonicalJson(bodyOf(r))).toBe(text);
    expect(r.hash).toBe(sha256Hex(text));
    expect(Object.keys(bodyOf(r)).sort()).toEqual([
      'data',
      'kind',
      'policyHash',
      'prevHash',
      'seq',
      'ts',
      'v',
    ]);
  });

  it('hash the same whatever the key order of the payload', () => {
    const a = nextReceipt(undefined, fields(0, { x: 1, y: { p: 1, q: 2 } }));
    const b = nextReceipt(undefined, fields(0, { y: { q: 2, p: 1 }, x: 1 }));
    expect(a.hash).toBe(b.hash);
  });

  it('refuse a bad time, policy hash, kind or payload', () => {
    const bad: ReceiptFields[] = [
      { ...fields(0), ts: 'yesterday' },
      { ...fields(0), ts: '2026-12-06' },
      { ...fields(0), ts: '2026-12-06T12:00:00Z' },
      { ...fields(0), policyHash: 'abc' },
      { ...fields(0), policyHash: POLICY.toUpperCase() },
      { ...fields(0), kind: 'trade' as ReceiptKind },
      { ...fields(0), data: { n: NaN } },
    ];
    for (const f of bad) expect(() => nextReceipt(undefined, f), JSON.stringify(f.ts)).toThrow(ReceiptError);
  });

  it('show an edit, a drop, a reorder, a swapped hash and an unknown version', () => {
    const [r0, r1, r2, r3] = four();
    expect(verifyChain([r0, { ...r1, data: { i: 99 } }, r2, r3]).problems).toContainEqual({
      seq: 1,
      problem: 'body hash does not match',
    });
    const dropped = verifyChain([r0, r2, r3]).problems.map((p) => p.problem);
    expect(dropped).toContain('previous hash does not match');
    expect(dropped).toContain('sequence gap: expected 1');
    expect(verifyChain([r1, r0]).ok).toBe(false);
    expect(verifyChain([{ ...r0, hash: r1.hash }]).ok).toBe(false);
    expect(verifyChain([{ ...r0, v: 2 }]).problems.map((p) => p.problem)).toContain('unknown version 2');
    expect(verifyChain([{ ...r0, data: { n: NaN } }]).problems).toContainEqual({
      seq: 0,
      problem: 'body has no canonical form',
    });
  });

  it('property: changing any one receipt breaks the chain', () => {
    const rs = chain(3);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 }), fc.string(), (idx, value) => {
        const copy = rs.map((r, i) => (i === idx ? { ...r, data: { ...r.data, extra: value } } : r));
        expect(verifyChain(copy).ok).toBe(false);
      }),
    );
  });
});

describe('journal', () => {
  const tmp = (): Promise<string> => mkdtemp(join(tmpdir(), 'cgpc-journal-'));

  it('appends JSON lines, resumes the chain after a reopen, and verifies', async () => {
    const path = join(await tmp(), 'sub', 'receipts.jsonl');
    expect(await readJournal(path)).toEqual([]);
    const j = await Journal.open(path, clock('2026-12-06T12:00:00.000Z'));
    expect(j.head).toBeUndefined();
    expect(j.receipts).toEqual([]);
    const [a, b] = await Promise.all([
      j.append({ kind: 'check', policyHash: POLICY, data: { line: 'Allowed: within your limits' } }),
      j.append({ kind: 'check', policyHash: POLICY, data: { line: 'Needs your OK: NEW_TOKEN' } }),
    ]);
    expect([a.seq, b.seq]).toEqual([0, 1]);
    expect([a.ts, b.ts]).toEqual(['2026-12-06T12:00:01.000Z', '2026-12-06T12:00:02.000Z']);
    expect(b.prevHash).toBe(a.hash);
    expect(j.head).toEqual(b);

    const again = await Journal.open(path, clock('2026-12-06T13:00:00.000Z'));
    expect(again.receipts).toEqual([a, b]);
    const c = await again.append({ kind: 'anchor', policyHash: POLICY, data: { signature: 'sig' } });
    expect(c).toMatchObject({ seq: 2, prevHash: b.hash, kind: 'anchor', ts: '2026-12-06T13:00:01.000Z' });

    const all = await readJournal(path);
    expect(all).toEqual([a, b, c]);
    expect(verifyChain(all)).toMatchObject({ ok: true, count: 3, head: c.hash });
    expect(await readFile(path, 'utf8')).toBe(all.map((r) => `${canonicalJson(r)}\n`).join(''));
  });

  it('queues appends, so twenty at once still make one chain', async () => {
    const j = await Journal.open(join(await tmp(), 'r.jsonl'));
    const rs = await Promise.all(
      Array.from({ length: 20 }, (_, i) => j.append({ kind: 'check', policyHash: POLICY, data: { i } })),
    );
    expect(rs.map((r) => r.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(verifyChain(j.receipts).ok).toBe(true);
    expect(j.receipts).toHaveLength(20);
  });

  it('does not fork the chain after a failed append', async () => {
    const j = await Journal.open(join(await tmp(), 'r.jsonl'));
    await expect(j.append({ kind: 'check', policyHash: POLICY, data: { n: NaN } })).rejects.toThrow(
      ReceiptError,
    );
    await expect(j.append({ kind: 'check', policyHash: 'nope', data: {} })).rejects.toThrow(ReceiptError);
    const r = await j.append({ kind: 'check', policyHash: POLICY, data: { ok: 1 } });
    expect(r.seq).toBe(0);
    expect(r.prevHash).toBe(ZERO_HASH);
  });

  it('refuses to extend a journal whose chain does not verify, and names the first problem', async () => {
    const path = join(await tmp(), 'r.jsonl');
    const [r0, r1] = four();
    await writeFile(path, `${canonicalJson(r0)}\n${canonicalJson({ ...r1, data: { i: 99 } })}\n`);
    await expect(Journal.open(path)).rejects.toThrow(/receipt 1: body hash does not match/);
    expect(await readFile(path, 'utf8')).toContain('"i":99');
  });

  it('reports a line that is not a receipt, and passes other read errors on', async () => {
    expect(() => parseJournal('{"a":1}\nnot json\n')).toThrow('journal line 2 is not JSON');
    expect(() => parseJournal('[1]\n')).toThrow('journal line 1 is not a receipt');
    expect(() => parseJournal('null\n')).toThrow('journal line 1 is not a receipt');
    expect(parseJournal('')).toEqual([]);
    expect(parseJournal('\n\n')).toEqual([]);
    const dir = await tmp();
    await expect(readJournal(dir)).rejects.toThrow();
  });
});
