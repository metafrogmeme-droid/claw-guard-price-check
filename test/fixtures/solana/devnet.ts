// A devnet node in memory for the anchor and verify paths: it answers devnet's genesis hash (or another
// cluster's), keeps what is sent to it, reports its status, and serves a landed transaction back as the bytes
// devnet holds. Keys are made in the test and never written anywhere.
import { generateKeyPairSync } from 'node:crypto';

import { encodeBase58 } from '../../../src/chain/solana/base58.js';
import { DEVNET_GENESIS_HASH } from '../../../src/chain/solana/network.js';
import type { SignatureStatus, SolanaRpc } from '../../../src/chain/solana/rpc.js';
import type { AnchorTx, TransactionReader } from '../../../src/chain/solana/verify-anchor.js';
import { b58, key } from './wire.js';

export interface FakeDevnet extends SolanaRpc, TransactionReader {
  /** Every call, by method name. */
  readonly calls: string[];
  /** The wire bytes of every transaction sent. */
  readonly sent: Uint8Array[];
  /** The transactions devnet holds, by signature. */
  readonly txs: Map<string, AnchorTx>;
  genesis: string;
  balance: bigint;
  /** What getSignatureStatus answers for any signature. */
  status: SignatureStatus | undefined;
  /** Whether a sent transaction lands, so that getTransaction finds it. */
  lands: boolean;
  /** Set to make sendTransaction reject with this message (the transaction still lands when `lands`). */
  sendFails: string | undefined;
}

export const FAKE_BLOCK_TIME = 1_797_094_800;

export function fakeDevnet(): FakeDevnet {
  const node: FakeDevnet = {
    calls: [],
    sent: [],
    txs: new Map(),
    genesis: DEVNET_GENESIS_HASH,
    balance: 1_000_000_000n,
    status: { confirmed: true },
    lands: true,
    sendFails: undefined,
    getGenesisHash: () => {
      node.calls.push('getGenesisHash');
      return Promise.resolve(node.genesis);
    },
    getBalance: () => {
      node.calls.push('getBalance');
      return Promise.resolve(node.balance);
    },
    getLatestBlockhash: () => {
      node.calls.push('getLatestBlockhash');
      return Promise.resolve(b58(key('fake-devnet-blockhash')));
    },
    sendTransaction: (wire) => {
      node.calls.push('sendTransaction');
      node.sent.push(wire);
      const signature = b58(wire.subarray(1, 65));
      if (node.lands) {
        node.txs.set(signature, {
          wire,
          slot: 400_000_000 + node.sent.length,
          blockTime: FAKE_BLOCK_TIME,
          err: undefined,
        });
      }
      if (node.sendFails !== undefined) return Promise.reject(new Error(node.sendFails));
      return Promise.resolve(signature);
    },
    getSignatureStatus: () => {
      node.calls.push('getSignatureStatus');
      return Promise.resolve(node.status);
    },
    getTransaction: (signature) => {
      node.calls.push('getTransaction');
      return Promise.resolve(node.txs.get(signature));
    },
  };
  return node;
}

/** A fresh throwaway key as SOLANA_ANCHOR_SECRET_KEY would hold it (a JSON array of 64 bytes), and its address. */
export function throwawayKey(): { text: string; address: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { text: JSON.stringify([...seed, ...pub]), address: encodeBase58(new Uint8Array(pub)) };
}
