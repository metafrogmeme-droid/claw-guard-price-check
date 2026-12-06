// The one place that signs: the devnet Memo anchor of the receipt journal's head.
//
// In this order: ask the node for its genesis hash and refuse anything but devnet (network.ts), read a recent
// blockhash, build the message, guard those exact bytes (anchor-guard.ts), sign that same buffer, send it. On
// mainnet, testnet, a local validator, an unknown cluster or a node that does not answer, the genesis hash is
// the only thing asked: nothing is read, signed or sent. Once a signature exists nothing throws: the result
// carries the signature, computed here from the signed bytes, and a send the node did not take is reported
// next to it.
//
// Adapted from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// src/chain/solana/sender.ts at 41326122: the order of checks and the rule that nothing throws once a signature
// exists. The perps flag, simulation and owner prompt are left out: the anchor signs one Memo and nothing else.
// See PROVENANCE.md.
import type { AnchorGuardCode } from './anchor-guard.js';
import type { AnchorMessageInput, JournalHead } from './memo.js';
import type { SolanaRpc } from './rpc.js';
import type { AnchorSigner } from './signer.js';

export interface AnchorSenderOptions {
  readonly rpc: SolanaRpc;
  readonly signer: AnchorSigner;
  /**
   * Builds the message bytes. Defaults to buildAnchorMessage; tests pass a builder that adds an instruction,
   * to show that the guard stops bytes that are not the anchor before anything is signed.
   */
  readonly buildMessage?: (input: AnchorMessageInput) => Uint8Array;
}

export type AnchorResult =
  | {
      readonly sent: false;
      /** Why nothing was signed or sent. */
      readonly reason: string;
      /** Set when the anchor guard refused the bytes. */
      readonly codes?: readonly AnchorGuardCode[];
    }
  | {
      readonly sent: true;
      /** base58 of the signature made here; the transaction id on devnet. */
      readonly signature: string;
      readonly memo: string;
      /** Set when the node did not take the send. The transaction may still land while its blockhash is valid. */
      readonly sendError?: string;
    };

export class AnchorSender {
  readonly address: string;

  constructor(_o: AnchorSenderOptions) {
    throw new Error('not implemented');
  }

  /** Anchor one journal head on devnet. Resolves with what happened; it does not throw. */
  anchor(_head: JournalHead): Promise<AnchorResult> {
    return Promise.reject(new Error('not implemented'));
  }
}
