// Strict reader and writer for Solana wire data.
// The reader never throws on short or odd input: it turns bad and every later read returns zero. Callers check
// `bad` (or call done()) once at the end, so a decoder is a straight line with no error handling in the middle.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// src/chain/solana/bytes.ts at 41326122, trimmed to what the message codec uses (the borsh helpers for
// instruction data are left out). See PROVENANCE.md.

export class ByteReader {
  private at = 0;
  private failure: string | undefined;

  constructor(private readonly bytes: Uint8Array) {}

  get bad(): boolean {
    return this.failure !== undefined;
  }
  get error(): string {
    return this.failure ?? 'ok';
  }
  get offset(): number {
    return this.at;
  }
  get remaining(): number {
    return this.bytes.length - this.at;
  }

  fail(why: string): void {
    this.failure ??= why;
  }

  take(n: number): Uint8Array {
    if (this.bad || n < 0 || this.at + n > this.bytes.length) {
      this.fail(
        `ends after ${String(this.bytes.length)} bytes, needed ${String(n)} more at ${String(this.at)}`,
      );
      return new Uint8Array(Math.max(0, n));
    }
    const out = this.bytes.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }

  u8(): number {
    return this.take(1)[0] ?? 0;
  }

  /**
   * Solana's compact-u16 length (1 to 3 bytes, 7 bits each). A value written with more bytes than it needs,
   * or one above 65535, is refused: one length has one spelling.
   */
  compactU16(): number {
    let value = 0;
    for (let i = 0; i < 3; i++) {
      const b = this.u8();
      if (this.bad) return 0;
      value |= (b & 0x7f) << (7 * i);
      if ((b & 0x80) === 0) {
        if (i > 0 && b === 0) this.fail('a length is written with more bytes than it needs');
        if (value > 0xffff) this.fail('a length is above 65535');
        return value;
      }
    }
    this.fail('a length runs past three bytes');
    return 0;
  }

  /** True when every byte was read and nothing failed. Anything left over is a failure. */
  done(): boolean {
    if (!this.bad && this.at !== this.bytes.length) {
      this.fail(`${String(this.bytes.length - this.at)} byte(s) left over after the end`);
    }
    return !this.bad;
  }
}

export class ByteWriter {
  private readonly out: number[] = [];

  bytes(b: Uint8Array | readonly number[]): this {
    for (const x of b) this.out.push(x);
    return this;
  }
  u8(v: number): this {
    this.out.push(v & 0xff);
    return this;
  }
  compactU16(v: number): this {
    let n = v;
    for (;;) {
      const b = n & 0x7f;
      n >>= 7;
      if (n === 0) return this.u8(b);
      this.u8(b | 0x80);
    }
  }
  done(): Uint8Array {
    return Uint8Array.from(this.out);
  }
}
