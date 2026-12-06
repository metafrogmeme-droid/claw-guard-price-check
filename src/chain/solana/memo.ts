// The anchor transaction: one Memo program instruction whose text records the receipt journal's head.
//
//   cgpc1 seq=<n> root=<64 hex>
//
// The Memo program (v2) has the same id on devnet and mainnet; the cluster is told apart by the genesis hash
// only (network.ts), never by this id.
import { isKey } from './base58.js';
import { encodeLegacyMessage } from './message.js';

export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

/** An anchor memo and nothing else: a sequence number without leading zeros and a sha256 hex root. */
export const ANCHOR_MEMO_PATTERN = /^cgpc1 seq=(0|[1-9][0-9]*) root=[0-9a-f]{64}$/;
const ROOT = /^[0-9a-f]{64}$/;
/** The largest whole number a JSON number holds exactly, 2^53 - 1. */
const MAX_SEQ = 2 ** 53 - 1;

export interface JournalHead {
  /** Sequence number of the head receipt. */
  readonly seq: number;
  /** Hash of the head receipt, 64 lowercase hex characters. */
  readonly root: string;
}

/** The memo text for a journal head. Throws on a negative or fractional seq, or a root that is not 64 hex. */
export function anchorMemo(head: JournalHead): string {
  if (!Number.isInteger(head.seq) || head.seq < 0 || head.seq > MAX_SEQ) {
    throw new Error(
      `the sequence number of the journal head is not a whole number from 0 to 2^53 - 1: ${head.seq}`,
    );
  }
  if (!ROOT.test(head.root))
    throw new Error('the root of the journal head is not 64 lowercase hex characters');
  return `cgpc1 seq=${head.seq} root=${head.root}`;
}

export interface AnchorMessageInput {
  /** The anchor key: the only signer and the fee payer. */
  readonly payer: string;
  readonly recentBlockhash: string;
  readonly memo: string;
}

/**
 * The legacy message bytes of the anchor transaction: one Memo instruction, no accounts, nothing else. Throws
 * on a payer or blockhash that is not a key, and on a memo that is not an anchor memo.
 */
export function buildAnchorMessage(input: AnchorMessageInput): Uint8Array {
  if (!isKey(input.payer)) throw new Error('the payer is not a base58 key of 32 bytes');
  if (!isKey(input.recentBlockhash)) throw new Error('the recent blockhash is not a base58 hash of 32 bytes');
  if (!ANCHOR_MEMO_PATTERN.test(input.memo)) {
    throw new Error('the memo is not an anchor memo (cgpc1 seq=<n> root=<64 hex>)');
  }
  return encodeLegacyMessage({
    payer: input.payer,
    recentBlockhash: input.recentBlockhash,
    instructions: [{ programId: MEMO_PROGRAM_ID, accounts: [], data: new TextEncoder().encode(input.memo) }],
  });
}
