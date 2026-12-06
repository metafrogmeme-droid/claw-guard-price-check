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
import { brief, errorText } from '../../http.js';
import { guardAnchor, type AnchorGuardCode } from './anchor-guard.js';
import { encodeBase58 } from './base58.js';
import { anchorMemo, buildAnchorMessage, type AnchorMessageInput, type JournalHead } from './memo.js';
import { encodeTransaction } from './message.js';
import { requireDevnet } from './network.js';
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

type NotSent = Extract<AnchorResult, { readonly sent: false }>;

/** A result that says nothing left this process, with the reason as one sentence or more. */
function refused(why: string, nothing = 'Nothing was signed or sent.'): NotSent {
  return { sent: false, reason: `${/[.!?]$/.test(why) ? why : `${why}.`} ${nothing}` };
}

export class AnchorSender {
  readonly address: string;
  readonly #rpc: SolanaRpc;
  readonly #signer: AnchorSigner;
  readonly #build: (input: AnchorMessageInput) => Uint8Array;

  constructor(o: AnchorSenderOptions) {
    this.#rpc = o.rpc;
    this.#signer = o.signer;
    this.#build = o.buildMessage ?? buildAnchorMessage;
    this.address = o.signer.address;
  }

  /** Anchor one journal head on devnet. Resolves with what happened; it does not throw. */
  async anchor(head: JournalHead): Promise<AnchorResult> {
    let memo: string;
    try {
      memo = anchorMemo(head);
    } catch (e) {
      return refused(`the journal head cannot be anchored: ${errorText(e)}`);
    }
    try {
      await requireDevnet(this.#rpc);
    } catch (e) {
      return refused(errorText(e));
    }
    let recentBlockhash: string;
    try {
      recentBlockhash = await this.#rpc.getLatestBlockhash();
    } catch (e) {
      return refused(`could not read a recent blockhash: ${errorText(e)}`);
    }
    const expected: AnchorMessageInput = { payer: this.address, recentBlockhash, memo };
    let message: Uint8Array;
    try {
      // a private copy: the bytes the guard checks are the bytes that are signed
      message = Uint8Array.from(this.#build(expected));
    } catch (e) {
      return refused(`could not build the anchor message: ${errorText(e)}`);
    }
    const guard = guardAnchor(message, expected);
    if (!guard.ok) return { ...refused(guard.reason), codes: guard.codes };

    let wire: Uint8Array;
    let signature: string;
    try {
      const bytes = this.#signer.sign(message);
      wire = encodeTransaction(bytes, message);
      signature = encodeBase58(bytes);
    } catch (e) {
      return refused(`could not sign: ${errorText(e)}`, 'Nothing was sent.');
    }

    // A signature exists from here on: report, never throw.
    let echoed: string;
    try {
      echoed = await this.#rpc.sendTransaction(wire);
    } catch (e) {
      return { sent: true, signature, memo, sendError: errorText(e) };
    }
    if (echoed !== signature) {
      return {
        sent: true,
        signature,
        memo,
        sendError: `the node answered with another signature: ${brief(echoed)}`,
      };
    }
    return { sent: true, signature, memo };
  }
}
