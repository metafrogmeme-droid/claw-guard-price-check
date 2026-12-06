// The strict byte reader and the writer.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// test/solana-core.test.ts at 41326122 ("byte reader and writer"), trimmed with the reader to the parts the
// message codec uses. See PROVENANCE.md.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ByteReader, ByteWriter } from '../src/chain/solana/bytes.js';
import { shortvec } from './fixtures/solana/wire.js';

describe('byte reader and writer', () => {
  it('round-trips bytes and lengths', () => {
    const bytes = new ByteWriter()
      .u8(7)
      .u8(256 + 9)
      .compactU16(300)
      .bytes([1, 2])
      .bytes(Uint8Array.from([3]))
      .done();
    const r = new ByteReader(bytes);
    expect([r.u8(), r.u8(), r.compactU16()]).toEqual([7, 9, 300]);
    expect(r.offset).toBe(4);
    expect(r.remaining).toBe(3);
    expect([...r.take(3)]).toEqual([1, 2, 3]);
    expect(r.done()).toBe(true);
    expect(r.error).toBe('ok');
  });

  it('compact-u16 matches the wire format for every length (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 65_535 }), (n) => {
        const bytes = new ByteWriter().compactU16(n).done();
        expect([...bytes]).toEqual(shortvec(n));
        const r = new ByteReader(bytes);
        expect(r.compactU16()).toBe(n);
        expect(r.done()).toBe(true);
      }),
    );
  });

  it('turns bad, and stays bad, on short input', () => {
    const short = new ByteReader(Uint8Array.from([1]));
    expect([...short.take(4)]).toEqual([0, 0, 0, 0]);
    expect(short.bad).toBe(true);
    expect(short.u8()).toBe(0);
    expect(short.compactU16()).toBe(0);
    expect(short.done()).toBe(false);
    expect(short.error).toContain('ends after 1 bytes');
    const left = new ByteReader(Uint8Array.from([1, 2]));
    left.u8();
    expect(left.done()).toBe(false);
    expect(left.error).toContain('1 byte(s) left over');
    expect(new ByteReader(new Uint8Array(4)).take(-1)).toHaveLength(0);
  });

  it('refuses a compact-u16 written the long way, too large, or too long', () => {
    for (const bytes of [
      [0x80, 0x00],
      [0x81, 0x80, 0x00],
      [0xff, 0xff, 0x04],
      [0x80, 0x80, 0x80, 0x01],
      [0x80],
    ]) {
      const r = new ByteReader(Uint8Array.from(bytes));
      r.compactU16();
      expect(r.bad, JSON.stringify(bytes)).toBe(true);
    }
  });
});
