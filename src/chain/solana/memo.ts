// The anchor transaction: one Memo program instruction whose text records the receipt journal's head.
//
//   cgpc1 seq=<n> root=<64 hex>
//
// The Memo program (v2) has the same id on devnet and mainnet; the cluster is told apart by the genesis hash
// only (network.ts), never by this id.

export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

export interface JournalHead {
  /** Sequence number of the head receipt. */
  readonly seq: number;
  /** Hash of the head receipt, 64 lowercase hex characters. */
  readonly root: string;
}

/** The memo text for a journal head. Throws on a negative or fractional seq, or a root that is not 64 hex. */
export function anchorMemo(_head: JournalHead): string {
  throw new Error('not implemented');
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
export function buildAnchorMessage(_input: AnchorMessageInput): Uint8Array {
  throw new Error('not implemented');
}
