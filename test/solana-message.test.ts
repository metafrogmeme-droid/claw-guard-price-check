// Message encoding and strict decoding, checked against the independent builder in the fixtures.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)), at 41326122:
// test/solana-core.test.ts ("message encoding") and the decoding cases of test/solana-txguard.test.ts and
// test/solana-txguard-refusals.test.ts, with a generic program in place of the perps program and the decoder
// called directly instead of through the perps guard. See PROVENANCE.md.
import { describe, expect, it } from 'vitest';

import {
  decodeMessage,
  encodeLegacyMessage,
  encodeTransaction,
  isOffchainMessage,
  isSigner,
  isWritable,
} from '../src/chain/solana/message.js';
import { b58, buildMessage, cat, key, u16, type RawMessage } from './fixtures/solana/wire.js';

const payer = key('payer');
const program = key('program');
const state = key('state');
const user = key('user-account');
const extra = [key('oracle'), key('market')];
const blockhash = key('recent-blockhash');

/** payer, user (writable), state and two extras (read-only), the program; one instruction using all of them. */
const raw: RawMessage = {
  signers: [payer],
  writable: [user],
  readonly: [state, ...extra, program],
  blockhash,
  instructions: [{ program, accounts: [state, user, payer, ...extra], data: Uint8Array.from([7, 0, 0, 0]) }],
};
const good = buildMessage(raw);

const encoded = (): Uint8Array =>
  encodeLegacyMessage({
    payer: b58(payer),
    recentBlockhash: b58(blockhash),
    instructions: [
      {
        programId: b58(program),
        accounts: [
          { pubkey: b58(state), signer: false, writable: false },
          { pubkey: b58(user), signer: false, writable: true },
          { pubkey: b58(payer), signer: true, writable: true },
          ...extra.map((k) => ({ pubkey: b58(k), signer: false, writable: false })),
        ],
        data: Uint8Array.from([7, 0, 0, 0]),
      },
    ],
  });

describe('message encoding', () => {
  it('builds a legacy message with the payer first, then writable, then read-only keys', () => {
    const d = decodeMessage(encoded());
    if (!d.ok) throw new Error(d.error);
    expect(d.message.header).toEqual({
      numRequiredSignatures: 1,
      numReadonlySigned: 0,
      numReadonlyUnsigned: 4,
    });
    expect(d.message.accountKeys).toEqual([
      b58(payer),
      b58(user),
      b58(state),
      ...extra.map(b58),
      b58(program),
    ]);
    expect(d.message.accountKeys.map((_, i) => isWritable(d.message, i))).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(d.message.accountKeys.map((_, i) => isSigner(d.message, i))).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(d.message.instructions[0]?.accounts).toEqual([2, 1, 0, 3, 4]);
  });

  it('writes exactly the bytes the independent builder writes', () => {
    expect(Buffer.from(encoded()).equals(Buffer.from(good))).toBe(true);
  });

  it('keeps the strongest flags of a key used twice and orders read-only signers before writable keys', () => {
    const other = b58(key('second-signer'));
    const bytes = encodeLegacyMessage({
      payer: b58(payer),
      recentBlockhash: b58(blockhash),
      instructions: [
        {
          programId: b58(program),
          accounts: [
            { pubkey: b58(user), signer: false, writable: false },
            { pubkey: other, signer: true, writable: false },
            { pubkey: b58(user), signer: false, writable: true },
          ],
          data: new Uint8Array([1]),
        },
      ],
    });
    const d = decodeMessage(bytes);
    if (!d.ok) throw new Error(d.error);
    expect(d.message.header).toEqual({
      numRequiredSignatures: 2,
      numReadonlySigned: 1,
      numReadonlyUnsigned: 1,
    });
    expect(d.message.accountKeys).toEqual([b58(payer), other, b58(user), b58(program)]);
  });

  it('refuses a key or blockhash that is not 32 bytes of base58', () => {
    const base = { payer: b58(payer), recentBlockhash: b58(blockhash), instructions: [] };
    expect(() => encodeLegacyMessage({ ...base, payer: 'nope' })).toThrow(/account key/);
    expect(() => encodeLegacyMessage({ ...base, recentBlockhash: '112' })).toThrow(/blockhash/);
  });

  it('wraps one signature and the message as a wire transaction', () => {
    const message = encoded();
    const wire = encodeTransaction(new Uint8Array(64).fill(9), message);
    expect(wire[0]).toBe(1);
    expect(wire.length).toBe(1 + 64 + message.length);
    expect(() => encodeTransaction(new Uint8Array(63), message)).toThrow(/64 bytes/);
  });
});

describe('message decoding', () => {
  const refused = (bytes: Uint8Array): string => {
    const d = decodeMessage(bytes);
    if (d.ok) throw new Error('expected a refusal');
    return d.error;
  };

  it('decodes a legacy message', () => {
    const d = decodeMessage(good);
    if (!d.ok) throw new Error(d.error);
    expect(d.message.version).toBe('legacy');
    expect(d.message.accountKeys[0]).toBe(b58(payer));
    expect(d.message.recentBlockhash).toBe(b58(blockhash));
    expect(d.message.instructions).toHaveLength(1);
    expect(d.message.instructions[0]?.data).toEqual(Uint8Array.from([7, 0, 0, 0]));
    expect(d.message.addressTableLookups).toEqual([]);
  });

  it('decodes a v0 message with a lookup table', () => {
    const d = decodeMessage(
      buildMessage({
        ...raw,
        version: 0,
        lookups: [{ table: key('table'), writable: [3], readonly: [1, 2] }],
      }),
    );
    if (!d.ok) throw new Error(d.error);
    expect(d.message.version).toBe(0);
    expect(d.message.addressTableLookups).toEqual([
      { accountKey: b58(key('table')), writableIndexes: [3], readonlyIndexes: [1, 2] },
    ]);
  });

  it('refuses a message cut short at any byte, and bytes left over after the end', () => {
    for (let n = 0; n < good.length; n++) expect(decodeMessage(good.subarray(0, n)).ok).toBe(false);
    expect(refused(cat(good, [0]))).toContain('left over');
  });

  it('refuses garbage bytes', () => {
    for (const bytes of [
      Uint8Array.from([0xde, 0xad, 0xbe, 0xef]),
      new Uint8Array(0),
      new Uint8Array(300).fill(0xff),
      key('thirty-two-random-looking-bytes'),
    ])
      expect(decodeMessage(bytes).ok).toBe(false);
  });

  it('refuses a message version other than legacy or v0', () => {
    expect(refused(buildMessage({ ...raw, version: 1 }))).toMatch(/version 1 is not supported/);
    expect(refused(buildMessage({ ...raw, version: 127 }))).toMatch(/version 127 is not supported/);
  });

  it('refuses a duplicated account key', () => {
    expect(refused(buildMessage({ ...raw, readonly: [...(raw.readonly ?? []), state] }))).toMatch(/twice/);
  });

  it('refuses a length prefix written the long way', () => {
    // the key count 6 written as 0x86 0x00 instead of 0x06
    const long = cat(good.subarray(0, 3), [0x86, 0x00], good.subarray(4));
    expect(refused(long)).toMatch(/more bytes than it needs/);
  });

  it('refuses header counts that do not fit the key list, and an index past it', () => {
    const tooMany = Uint8Array.from(good);
    tooMany[2] = 200; // read-only unsigned count
    expect(refused(tooMany)).toMatch(/read-only unsigned/);
    const noSigner = Uint8Array.from(good);
    noSigner[0] = 0;
    expect(refused(noSigner)).toMatch(/fee payer/);
    const allSigners = Uint8Array.from(good);
    allSigners[0] = 7;
    expect(refused(allSigners)).toMatch(/more required signatures than account keys/);
    const readOnlyPayer = Uint8Array.from(good);
    readOnlyPayer[1] = 1;
    expect(refused(readOnlyPayer)).toMatch(/fee payer is read-only/);
    // the program id index is the first byte after the instruction count
    const at = 3 + 1 + 6 * 32 + 32 + 1;
    const badProgram = Uint8Array.from(good);
    badProgram[at] = 99;
    expect(refused(badProgram)).toMatch(/program id index/);
    const badAccount = Uint8Array.from(good);
    badAccount[at + 2] = 99; // the first account index of the instruction
    expect(refused(badAccount)).toMatch(/account index/);
  });

  it('refuses an off-chain signed message as what it is', () => {
    const offchain = cat(
      [0xff],
      Buffer.from('solana offchain'),
      [0],
      key('domain'),
      [0, 1],
      payer,
      u16(5),
      Buffer.from('hello'),
    );
    expect(refused(offchain)).toBe('an off-chain signed message, not a transaction');
  });

  it('knows the off-chain prefix, and only the whole prefix', () => {
    const prefix = cat([0xff], Buffer.from('solana offchain'));
    expect(isOffchainMessage(prefix)).toBe(true);
    expect(isOffchainMessage(prefix.subarray(0, 15))).toBe(false);
    expect(isOffchainMessage(cat([0xff], Buffer.from('solana offchaim'), [0]))).toBe(false);
    expect(isOffchainMessage(cat([0xfe], Buffer.from('solana offchain'), [0]))).toBe(false);
    expect(isOffchainMessage(cat([0x80], prefix))).toBe(false);
    expect(isOffchainMessage(new Uint8Array(0))).toBe(false);
    expect(isOffchainMessage(good)).toBe(false);
  });
});
