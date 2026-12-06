// The devnet Memo anchor: the memo, the message, the guard on its exact bytes, and the sender that signs on
// devnet only. No network and no real key: an in-memory node and a seed made from a label.
//
// The fake node and the "nothing is signed off devnet" cases follow test/fixtures/solana/rpc.ts and
// test/solana-send-failure.test.ts of claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur
// (RUNECLAW)) at 41326122. See PROVENANCE.md.
import { createPublicKey, verify } from 'node:crypto';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ANCHOR_GUARD_CODES, guardAnchor, type AnchorGuardCode } from '../src/chain/solana/anchor-guard.js';
import { AnchorSender, type AnchorResult } from '../src/chain/solana/anchor.js';
import {
  anchorMemo,
  buildAnchorMessage,
  MEMO_PROGRAM_ID,
  type AnchorMessageInput,
} from '../src/chain/solana/memo.js';
import { decodeMessage, encodeLegacyMessage } from '../src/chain/solana/message.js';
import {
  DEVNET_GENESIS_HASH,
  MAINNET_GENESIS_HASH,
  TESTNET_GENESIS_HASH,
} from '../src/chain/solana/network.js';
import type { SignatureStatus, SolanaRpc } from '../src/chain/solana/rpc.js';
import { signerFromSeed, type AnchorSigner } from '../src/chain/solana/signer.js';
import { b58, buildMessage, cat, key, unb58, type RawMessage } from './fixtures/solana/wire.js';

const ROOT = 'ab'.repeat(32);
const HEAD = { seq: 7, root: ROOT };
const MEMO = `cgpc1 seq=7 root=${ROOT}`;
const ANCHOR_KEY = signerFromSeed(key('anchor-seed'));
const PAYER = ANCHOR_KEY.address;
const BLOCKHASH = b58(key('recent-blockhash'));
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const MEMO_V1 = 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo';
const expected: AnchorMessageInput = { payer: PAYER, recentBlockhash: BLOCKHASH, memo: MEMO };

/** The anchor message written byte by byte with the test builder, with changes. */
const raw = (change: Partial<RawMessage> = {}): Uint8Array =>
  buildMessage({
    signers: [unb58(PAYER)],
    readonly: [unb58(MEMO_PROGRAM_ID)],
    blockhash: unb58(BLOCKHASH),
    instructions: [{ program: unb58(MEMO_PROGRAM_ID), accounts: [], data: Buffer.from(MEMO) }],
    ...change,
  });

/** A node in memory: answers from fields, records every call and every send. */
class FakeNode implements SolanaRpc {
  genesis: string | Error = DEVNET_GENESIS_HASH;
  blockhash = BLOCKHASH;
  sendFails: Error | undefined;
  echo: string | undefined;
  readonly calls: string[] = [];
  readonly sent: Uint8Array[] = [];

  getGenesisHash(): Promise<string> {
    this.calls.push('getGenesisHash');
    return this.genesis instanceof Error ? Promise.reject(this.genesis) : Promise.resolve(this.genesis);
  }
  getBalance(): Promise<bigint> {
    this.calls.push('getBalance');
    return Promise.resolve(1_000_000n);
  }
  getLatestBlockhash(): Promise<string> {
    this.calls.push('getLatestBlockhash');
    return Promise.resolve(this.blockhash);
  }
  sendTransaction(wire: Uint8Array): Promise<string> {
    this.calls.push('sendTransaction');
    this.sent.push(wire);
    if (this.sendFails !== undefined) return Promise.reject(this.sendFails);
    // a node answers with the transaction's first signature
    return Promise.resolve(this.echo ?? b58(wire.subarray(1, 65)));
  }
  getSignatureStatus(): Promise<SignatureStatus | undefined> {
    this.calls.push('getSignatureStatus');
    return Promise.resolve({ confirmed: true });
  }
}

/** The anchor key, recording every message it is asked to sign. */
function spy(inner: AnchorSigner = ANCHOR_KEY): { signer: AnchorSigner; signed: Uint8Array[] } {
  const signed: Uint8Array[] = [];
  return {
    signed,
    signer: {
      address: inner.address,
      sign: (message) => {
        signed.push(Uint8Array.from(message));
        return inner.sign(message);
      },
    },
  };
}

const publicKeyOf = (address: string): ReturnType<typeof createPublicKey> =>
  createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), unb58(address)]),
    format: 'der',
    type: 'spki',
  });

const reasonOf = (r: AnchorResult): string => (r.sent ? '' : r.reason);

describe('anchor memo', () => {
  it('records the journal head as "cgpc1 seq=<n> root=<64 hex>", in under 100 bytes', () => {
    expect(anchorMemo(HEAD)).toBe(MEMO);
    expect(anchorMemo({ seq: 0, root: ROOT })).toBe(`cgpc1 seq=0 root=${ROOT}`);
    expect(Buffer.byteLength(anchorMemo({ seq: 2 ** 52, root: ROOT }))).toBeLessThan(100);
  });

  it('refuses a head that is not a sequence number and a sha256 hex root', () => {
    expect(anchorMemo({ seq: 1, root: ROOT })).toBe(`cgpc1 seq=1 root=${ROOT}`);
    const bad = [
      { seq: -1, root: ROOT },
      { seq: 1.5, root: ROOT },
      { seq: NaN, root: ROOT },
      { seq: Infinity, root: ROOT },
      { seq: 1, root: ROOT.toUpperCase() },
      { seq: 1, root: ROOT.slice(1) },
      { seq: 1, root: `${ROOT}0` },
      { seq: 1, root: 'zz'.repeat(32) },
    ];
    for (const head of bad) expect(() => anchorMemo(head), JSON.stringify(head)).toThrow();
  });
});

describe('anchor message', () => {
  it('is a legacy message: the payer, the Memo program, and one instruction with the memo and no accounts', () => {
    const bytes = buildAnchorMessage(expected);
    expect(Buffer.from(bytes).equals(Buffer.from(raw()))).toBe(true);
    const d = decodeMessage(bytes);
    if (!d.ok) throw new Error(d.error);
    expect(d.message.version).toBe('legacy');
    expect(d.message.header).toEqual({
      numRequiredSignatures: 1,
      numReadonlySigned: 0,
      numReadonlyUnsigned: 1,
    });
    expect(d.message.accountKeys).toEqual([PAYER, MEMO_PROGRAM_ID]);
    expect(d.message.recentBlockhash).toBe(BLOCKHASH);
    expect(d.message.instructions).toEqual([
      { programIdIndex: 1, accounts: [], data: Uint8Array.from(Buffer.from(MEMO)) },
    ]);
  });

  it('refuses a payer or blockhash that is not a key, and a memo that is not an anchor memo', () => {
    expect(buildAnchorMessage(expected)).toEqual(raw());
    expect(() => buildAnchorMessage({ ...expected, payer: 'nope' })).toThrow();
    expect(() => buildAnchorMessage({ ...expected, recentBlockhash: 'nope' })).toThrow();
    for (const memo of ['hello', `${MEMO} `, MEMO.replace('cgpc1', 'cgpc2'), ''])
      expect(() => buildAnchorMessage({ ...expected, memo }), memo).toThrow();
  });
});

describe('anchor guard', () => {
  /** The anchor message, built when a test asks for it. */
  const good = (): Uint8Array => buildAnchorMessage(expected);
  const codes = (bytes: Uint8Array, exp: AnchorMessageInput = expected): readonly AnchorGuardCode[] => {
    const r = guardAnchor(bytes, exp);
    return r.ok ? [] : r.codes;
  };
  const memoIx = { program: unb58(MEMO_PROGRAM_ID), accounts: [], data: Buffer.from(MEMO) };

  it('passes the anchor it was built for', () => {
    expect(guardAnchor(good(), expected)).toEqual({ ok: true });
    expect(guardAnchor(raw(), expected)).toEqual({ ok: true });
  });

  it('refuses bytes that are not a message it can read byte by byte', () => {
    const offchain = cat([0xff], Buffer.from('solana offchain'), [0], unb58(PAYER), Buffer.from(MEMO));
    for (const bytes of [
      new Uint8Array(0),
      Uint8Array.from([1, 2, 3]),
      cat(good(), [0]),
      good().subarray(0, -1),
      offchain,
    ])
      expect(codes(bytes)).toEqual(['TX_UNDECODABLE']);
  });

  it('refuses a versioned message, and one with a lookup table', () => {
    expect(codes(raw({ version: 0 }))).toEqual(['TX_INTENT_MISMATCH']);
    expect(
      codes(raw({ version: 0, lookups: [{ table: key('table'), writable: [0], readonly: [] }] })),
    ).toContain('TX_LOOKUP_TABLE');
  });

  it('refuses any program but Memo v2: a transfer next to the memo, Memo v1, a look-alike', () => {
    const transfer = raw({
      writable: [key('receiver')],
      readonly: [unb58(MEMO_PROGRAM_ID), unb58(SYSTEM_PROGRAM)],
      instructions: [
        memoIx,
        {
          program: unb58(SYSTEM_PROGRAM),
          accounts: [unb58(PAYER), key('receiver')],
          data: Uint8Array.from([2, 0, 0, 0, 64, 66, 15, 0, 0, 0, 0, 0]),
        },
      ],
    });
    expect(codes(transfer)).toContain('TX_PROGRAM_NOT_ALLOWED');
    for (const program of [unb58(MEMO_V1), key('memo-look-alike')]) {
      expect(codes(raw({ readonly: [program], instructions: [{ ...memoIx, program }] }))).toContain(
        'TX_PROGRAM_NOT_ALLOWED',
      );
    }
  });

  it('refuses another fee payer, and a second signer', () => {
    const other = b58(key('another-payer'));
    expect(codes(buildAnchorMessage({ ...expected, payer: other }))).toContain('TX_SIGNER_MISMATCH');
    const twoSigners = raw({
      signers: [unb58(PAYER), key('second-signer')],
      instructions: [{ ...memoIx, accounts: [key('second-signer')] }],
    });
    expect(codes(twoSigners)).toContain('TX_SIGNER_MISMATCH');
  });

  it('refuses another memo, another blockhash, two memos, no memo, accounts on the memo or a writable key', () => {
    const cases: [string, Uint8Array][] = [
      ['another memo', buildAnchorMessage({ ...expected, memo: anchorMemo({ seq: 8, root: ROOT }) })],
      ['another blockhash', buildAnchorMessage({ ...expected, recentBlockhash: b58(key('old-blockhash')) })],
      ['two memos', raw({ instructions: [memoIx, memoIx] })],
      ['no memo', raw({ instructions: [] })],
      [
        'an account on the memo',
        raw({
          readonly: [key('extra-account'), unb58(MEMO_PROGRAM_ID)],
          instructions: [{ ...memoIx, accounts: [key('extra-account')] }],
        }),
      ],
      ['a writable key nobody uses', raw({ writable: [key('unused')] })],
      ['a writable Memo program', raw({ readonly: [], writable: [unb58(MEMO_PROGRAM_ID)] })],
    ];
    for (const [why, bytes] of cases) expect(codes(bytes), why).toEqual(['TX_INTENT_MISMATCH']);
  });

  it('reports codes from its catalogue only, in catalogue order', () => {
    const both = buildAnchorMessage({
      payer: b58(key('another-payer')),
      recentBlockhash: BLOCKHASH,
      memo: MEMO,
    });
    const got = codes(both, { ...expected, memo: anchorMemo({ seq: 8, root: ROOT }) });
    expect(got).toEqual(['TX_SIGNER_MISMATCH', 'TX_INTENT_MISMATCH']);
    const r = guardAnchor(both, expected);
    expect(r.ok ? '' : r.reason).not.toBe('');
    for (const code of got) expect(ANCHOR_GUARD_CODES).toContain(code);
  });

  it('property: never throws, and refuses every single changed byte of the anchor', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 300 }), (bytes) => {
        expect(guardAnchor(bytes, expected).ok).toBe(false);
      }),
    );
    fc.assert(
      fc.property(fc.nat(good().length - 1), fc.integer({ min: 1, max: 255 }), (i, flip) => {
        const changed = Uint8Array.from(good());
        changed[i] = (changed[i] ?? 0) ^ flip;
        expect(guardAnchor(changed, expected).ok).toBe(false);
      }),
    );
  });
});

describe('anchor sender', () => {
  it('on devnet: checks the cluster first, then reads a blockhash, signs the anchor bytes and sends them', async () => {
    const node = new FakeNode();
    const { signer, signed } = spy();
    const sender = new AnchorSender({ rpc: node, signer });
    expect(sender.address).toBe(PAYER);
    const r = await sender.anchor(HEAD);
    expect(node.calls).toEqual(['getGenesisHash', 'getLatestBlockhash', 'sendTransaction']);
    expect(signed).toEqual([buildAnchorMessage(expected)]);
    const wire = node.sent[0] ?? new Uint8Array(0);
    expect(wire[0]).toBe(1);
    expect(wire.subarray(65)).toEqual(signed[0]);
    expect(verify(null, wire.subarray(65), publicKeyOf(PAYER), wire.subarray(1, 65))).toBe(true);
    expect(r).toEqual({ sent: true, signature: b58(wire.subarray(1, 65)), memo: MEMO });
  });

  it.each([
    ['mainnet-beta', MAINNET_GENESIS_HASH, /mainnet/],
    ['testnet', TESTNET_GENESIS_HASH, /testnet/],
    ['a local test validator', b58(key('local-validator-genesis')), /not on Solana devnet/],
    ['a node that answers with nothing', '', /not on Solana devnet/],
  ])('on %s: asks for the genesis hash only, and signs and sends nothing', async (_name, genesis, why) => {
    const node = new FakeNode();
    node.genesis = genesis;
    const { signer, signed } = spy();
    const r = await new AnchorSender({ rpc: node, signer }).anchor(HEAD);
    expect(r.sent).toBe(false);
    expect(reasonOf(r)).toMatch(why);
    expect(node.calls).toEqual(['getGenesisHash']);
    expect(signed).toEqual([]);
    expect(node.sent).toEqual([]);
  });

  it('on a node that does not answer: signs and sends nothing', async () => {
    const node = new FakeNode();
    node.genesis = new Error('fetch failed');
    const { signer, signed } = spy();
    const r = await new AnchorSender({ rpc: node, signer }).anchor(HEAD);
    expect(r.sent).toBe(false);
    expect(reasonOf(r)).toMatch(/fetch failed/);
    expect(node.calls).toEqual(['getGenesisHash']);
    expect(signed).toEqual([]);
  });

  it('refuses a head that is not a journal head before asking the node anything', async () => {
    const node = new FakeNode();
    const { signer, signed } = spy();
    const r = await new AnchorSender({ rpc: node, signer }).anchor({ seq: -1, root: ROOT });
    expect(r.sent).toBe(false);
    expect(node.calls).toEqual([]);
    expect(signed).toEqual([]);
  });

  it('stops bytes that are not the anchor at the guard, before the signature', async () => {
    const node = new FakeNode();
    const { signer, signed } = spy();
    const withTransfer = (input: AnchorMessageInput): Uint8Array =>
      encodeLegacyMessage({
        payer: input.payer,
        recentBlockhash: input.recentBlockhash,
        instructions: [
          { programId: MEMO_PROGRAM_ID, accounts: [], data: Buffer.from(input.memo) },
          {
            programId: SYSTEM_PROGRAM,
            accounts: [
              { pubkey: input.payer, signer: true, writable: true },
              { pubkey: b58(key('receiver')), signer: false, writable: true },
            ],
            data: Uint8Array.from([2, 0, 0, 0, 64, 66, 15, 0, 0, 0, 0, 0]),
          },
        ],
      });
    const r = await new AnchorSender({ rpc: node, signer, buildMessage: withTransfer }).anchor(HEAD);
    expect(r).toMatchObject({ sent: false });
    expect(r.sent ? [] : r.codes).toContain('TX_PROGRAM_NOT_ALLOWED');
    expect(signed).toEqual([]);
    expect(node.sent).toEqual([]);
  });

  it('signs nothing when the node gives a blockhash that is not a key', async () => {
    const node = new FakeNode();
    node.blockhash = 'not-a-blockhash';
    const { signer, signed } = spy();
    const r = await new AnchorSender({ rpc: node, signer }).anchor(HEAD);
    expect(r.sent).toBe(false);
    expect(signed).toEqual([]);
    expect(node.sent).toEqual([]);
  });

  it('sends nothing when the signer fails', async () => {
    const node = new FakeNode();
    const broken: AnchorSigner = {
      address: PAYER,
      sign: () => {
        throw new Error('the key is gone');
      },
    };
    const short: AnchorSigner = { address: PAYER, sign: () => new Uint8Array(63) };
    for (const signer of [broken, short]) {
      const r = await new AnchorSender({ rpc: node, signer }).anchor(HEAD);
      expect(r.sent).toBe(false);
      expect(reasonOf(r)).toMatch(/could not sign/);
    }
    expect(node.sent).toEqual([]);
  });

  it('once it has signed, never throws: a failed send keeps the signature', async () => {
    const node = new FakeNode();
    node.sendFails = new Error('Blockhash not found');
    const r = await new AnchorSender({ rpc: node, signer: ANCHOR_KEY }).anchor(HEAD);
    const wire = node.sent[0] ?? new Uint8Array(0);
    expect(r).toEqual({
      sent: true,
      signature: b58(wire.subarray(1, 65)),
      memo: MEMO,
      sendError: 'Blockhash not found',
    });
  });

  it('reports a node that answers with another signature', async () => {
    const node = new FakeNode();
    node.echo = b58(key('another-signature'));
    const r = await new AnchorSender({ rpc: node, signer: ANCHOR_KEY }).anchor(HEAD);
    expect(r).toMatchObject({ sent: true, memo: MEMO });
    expect(r.sent && r.signature).toBe(b58((node.sent[0] ?? new Uint8Array(0)).subarray(1, 65)));
    expect(r.sent ? r.sendError : '').toMatch(/another signature/);
  });
});
