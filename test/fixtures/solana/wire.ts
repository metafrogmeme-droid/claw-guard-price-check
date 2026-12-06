// Byte-level builder for Solana messages, used only by tests. It is written against the wire format, not
// against the code under test, so the codec and the anchor guard are checked by an independent encoder.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// test/fixtures/solana/wire.ts at 41326122, trimmed to the message builder (the perps instruction data is
// left out). See PROVENANCE.md.
import { createHash } from 'node:crypto';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function b58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) {
    out = (ALPHABET[Number(n % 58n)] ?? '') + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

export function unb58(text: string): Uint8Array {
  let n = 0n;
  for (const c of text) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error(`not base58: ${c}`);
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const c of text) {
    if (c !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** A deterministic 32-byte stand-in for a public key. Not a real key; nothing can sign for it. */
export function key(label: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(`cgp-test:${label}`).digest());
}

export const hex = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'hex'));
export const cat = (...parts: readonly (Uint8Array | readonly number[])[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((p) => [...p]));

export function shortvec(n: number): number[] {
  const out: number[] = [];
  let v = n;
  for (;;) {
    const b = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(b);
      return out;
    }
    out.push(b | 0x80);
  }
}

export function u16(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff];
}

export interface RawInstruction {
  readonly program: Uint8Array;
  readonly accounts: readonly Uint8Array[];
  readonly data: Uint8Array;
}

export interface RawMessage {
  /** 'legacy' (default), or a version number written as 0x80 | version. */
  readonly version?: 'legacy' | number;
  /** Writable signers; the first one pays the fee. */
  readonly signers: readonly Uint8Array[];
  readonly readonlySigners?: readonly Uint8Array[];
  readonly writable?: readonly Uint8Array[];
  readonly readonly?: readonly Uint8Array[];
  readonly blockhash: Uint8Array;
  readonly instructions: readonly RawInstruction[];
  /** Address lookup tables (v0 only). */
  readonly lookups?: readonly {
    readonly table: Uint8Array;
    readonly writable: readonly number[];
    readonly readonly: readonly number[];
  }[];
}

const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/** Message bytes: exactly what a signer signs. */
export function buildMessage(m: RawMessage): Uint8Array {
  const ro = m.readonlySigners ?? [];
  const w = m.writable ?? [];
  const r = m.readonly ?? [];
  const keys = [...m.signers, ...ro, ...w, ...r];
  const index = (k: Uint8Array): number => {
    const i = keys.findIndex((x) => same(x, k));
    if (i < 0) throw new Error('instruction uses a key that is not in the message');
    return i;
  };
  const ixs = m.instructions.flatMap((ix) => [
    index(ix.program),
    ...shortvec(ix.accounts.length),
    ...ix.accounts.map(index),
    ...shortvec(ix.data.length),
    ...ix.data,
  ]);
  const version = m.version ?? 'legacy';
  const lookups =
    version === 'legacy'
      ? []
      : [
          ...shortvec((m.lookups ?? []).length),
          ...(m.lookups ?? []).flatMap((l) => [
            ...l.table,
            ...shortvec(l.writable.length),
            ...l.writable,
            ...shortvec(l.readonly.length),
            ...l.readonly,
          ]),
        ];
  return cat(
    version === 'legacy' ? [] : [0x80 | version],
    [m.signers.length + ro.length, ro.length, r.length],
    shortvec(keys.length),
    ...keys,
    m.blockhash,
    shortvec(m.instructions.length),
    ixs,
    lookups,
  );
}
