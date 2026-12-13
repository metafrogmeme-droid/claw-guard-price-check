// Verifying an anchor from the transaction devnet holds: one signature, made by the anchor key over exactly the
// anchor message, carrying the memo of the receipt it anchors. No network: the transaction is one the anchor
// sender built and signed in memory, and the node is a fake fetch.
import { describe, expect, it } from 'vitest';

import { AnchorSender } from '../src/chain/solana/anchor.js';
import { buildAnchorMessage } from '../src/chain/solana/memo.js';
import { encodeTransaction } from '../src/chain/solana/message.js';
import { DEVNET_GENESIS_HASH } from '../src/chain/solana/network.js';
import { httpRpc, type SignatureStatus, type SolanaRpc } from '../src/chain/solana/rpc.js';
import { signerFromSeed } from '../src/chain/solana/signer.js';
import { decodeTransaction, verifyAnchorTx, type AnchorTx } from '../src/chain/solana/verify-anchor.js';
import { b58, key } from './fixtures/solana/wire.js';

const ROOT = 'cd'.repeat(32);
const MEMO = `cgpc1 seq=4 root=${ROOT}`;
const SIGNER = signerFromSeed(key('verify-anchor-seed'));
const OTHER = signerFromSeed(key('another-seed'));
const BLOCKHASH = b58(key('verify-blockhash'));

/** A devnet node in memory that keeps what is sent to it. */
function node(): SolanaRpc & { sent: Uint8Array[] } {
  const sent: Uint8Array[] = [];
  return {
    sent,
    getGenesisHash: () => Promise.resolve(DEVNET_GENESIS_HASH),
    getBalance: () => Promise.resolve(1n),
    getLatestBlockhash: () => Promise.resolve(BLOCKHASH),
    sendTransaction: (wire) => {
      sent.push(wire);
      return Promise.resolve(b58(wire.subarray(1, 65)));
    },
    getSignatureStatus: (): Promise<SignatureStatus | undefined> => Promise.resolve({ confirmed: true }),
  };
}

async function anchored(): Promise<{ tx: AnchorTx; signature: string }> {
  const n = node();
  const r = await new AnchorSender({ rpc: n, signer: SIGNER }).anchor({ seq: 4, root: ROOT });
  if (!r.sent || n.sent[0] === undefined) throw new Error('not sent');
  return {
    tx: { wire: n.sent[0], slot: 123, blockTime: 1797094800, err: undefined },
    signature: r.signature,
  };
}

describe('anchor transaction', () => {
  it('decodes into its one signature and the message it signs', async () => {
    const { tx, signature } = await anchored();
    const d = decodeTransaction(tx.wire);
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(d.signatures.map(b58)).toEqual([signature]);
    expect(d.message).toEqual(
      buildAnchorMessage({ payer: SIGNER.address, recentBlockhash: BLOCKHASH, memo: MEMO }),
    );
    expect(decodeTransaction(Uint8Array.from([1, 2, 3])).ok).toBe(false);
    expect(decodeTransaction(Uint8Array.from([0])).ok).toBe(false);
  });

  it('verifies: the signature, the signer, the anchor bytes and the memo', async () => {
    const { tx, signature } = await anchored();
    expect(verifyAnchorTx(tx, { signature, payer: SIGNER.address, memo: MEMO })).toEqual({
      ok: true,
      slot: 123,
      blockTime: 1797094800,
    });
  });

  it('refuses another memo, another signer, another signature, a failed transaction and forged bytes', async () => {
    const { tx, signature } = await anchored();
    const expect_ = { signature, payer: SIGNER.address, memo: MEMO };
    const problems = (t: AnchorTx, e = expect_): string[] => {
      const v = verifyAnchorTx(t, e);
      return v.ok ? [] : [...v.problems];
    };
    expect(problems(tx, { ...expect_, memo: `cgpc1 seq=4 root=${'ef'.repeat(32)}` }).join(' ')).toMatch(
      /memo/,
    );
    expect(problems(tx, { ...expect_, payer: OTHER.address }).join(' ')).toMatch(
      /fee payer is not the anchor key/,
    );
    expect(problems(tx, { ...expect_, signature: b58(key('x')) }).join(' ')).toMatch(
      /signature .* is not the one/,
    );
    expect(problems({ ...tx, err: '{"InstructionError":[0,"Custom"]}' }).join(' ')).toMatch(
      /failed on chain/,
    );
    // the same message, signed by another key: the signature does not verify for the anchor key
    const message = buildAnchorMessage({ payer: SIGNER.address, recentBlockhash: BLOCKHASH, memo: MEMO });
    const forged = OTHER.sign(message);
    expect(
      problems(
        { ...tx, wire: encodeTransaction(forged, message) },
        { ...expect_, signature: b58(forged) },
      ).join(' '),
    ).toMatch(/does not verify/);
    expect(problems({ ...tx, wire: Uint8Array.from([9]) }).join(' ')).toMatch(/cannot be decoded/);
  });
});

describe('getTransaction over RPC', () => {
  it('reads the transaction bytes, slot, time and error; undefined when the node has none', async () => {
    const { tx, signature } = await anchored();
    const answers = [
      {
        result: {
          slot: 99,
          blockTime: 1797094800,
          meta: { err: null },
          transaction: [Buffer.from(tx.wire).toString('base64'), 'base64'],
        },
      },
      { result: null },
      {
        result: {
          slot: 99,
          meta: { err: { InstructionError: [0, 'x'] } },
          transaction: [Buffer.from(tx.wire).toString('base64'), 'base64'],
        },
      },
      { result: { slot: 99, transaction: 'nope' } },
    ];
    const bodies: unknown[] = [];
    const rpc = httpRpc('https://devnet.example', (_url, init) => {
      bodies.push(JSON.parse(init.body as string));
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, ...answers.shift() })));
    });
    expect(await rpc.getTransaction(signature)).toEqual({
      wire: tx.wire,
      slot: 99,
      blockTime: 1797094800,
      err: undefined,
    });
    expect(bodies[0]).toMatchObject({
      method: 'getTransaction',
      params: [signature, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }],
    });
    expect(await rpc.getTransaction(signature)).toBeUndefined();
    expect((await rpc.getTransaction(signature))?.err).toBe('{"InstructionError":[0,"x"]}');
    await expect(rpc.getTransaction(signature)).rejects.toThrow(/no transaction bytes/);
  });
});
