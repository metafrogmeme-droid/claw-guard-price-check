// Anchoring the receipt journal: the head's hash goes into a Memo transaction on Solana devnet, signed by the
// throwaway key the caller passes (read from SOLANA_ANCHOR_SECRET_KEY by the entry point; it is never stored
// here). The node must answer with devnet's genesis hash before anything else is read, and the key's account
// must hold a little devnet SOL for the fee. Once devnet confirms the transaction (or has not refused it by the
// end of the wait), an anchor receipt is appended to the same journal, so `verify` can find the transaction.
import { AnchorSender } from '../chain/solana/anchor.js';
import { requireDevnet } from '../chain/solana/network.js';
import type { SolanaRpc } from '../chain/solana/rpc.js';
import type { AnchorSigner } from '../chain/solana/signer.js';
import { errorText, record } from '../http.js';
import type { Journal } from '../receipts/journal.js';
import { ZERO_HASH, type Receipt } from '../receipts/receipt.js';

/** The Solana explorer page of a devnet transaction. */
export function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

/** What an anchor receipt holds. */
export interface AnchorData {
  readonly network: 'devnet';
  /** The receipt whose hash the memo carries: the journal's head when it was anchored. */
  readonly anchoredSeq: number;
  readonly anchoredHash: string;
  readonly memo: string;
  /** base58 transaction signature on devnet. */
  readonly signature: string;
  /** The address of the anchor key that signed and paid. */
  readonly payer: string;
  /** confirmed: devnet confirmed it. unconfirmed: devnet had not confirmed it by the end of the wait. */
  readonly status: 'confirmed' | 'unconfirmed';
  /** What the node said when it did not take the send. */
  readonly sendError?: string;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** The data of an anchor receipt, or undefined when the receipt is not a whole anchor receipt. */
export function parseAnchorData(r: Receipt): AnchorData | undefined {
  const d = record(r.data);
  if (r.kind !== 'anchor' || d === undefined) return undefined;
  const { network, anchoredSeq, anchoredHash, memo, signature, payer, status, sendError } = d;
  if (network !== 'devnet') return undefined;
  if (typeof anchoredSeq !== 'number' || !Number.isInteger(anchoredSeq) || anchoredSeq < 0) return undefined;
  if (typeof anchoredHash !== 'string' || !HEX64.test(anchoredHash)) return undefined;
  if (typeof memo !== 'string' || typeof signature !== 'string' || typeof payer !== 'string')
    return undefined;
  if (status !== 'confirmed' && status !== 'unconfirmed') return undefined;
  if (sendError !== undefined && typeof sendError !== 'string') return undefined;
  return {
    network,
    anchoredSeq,
    anchoredHash,
    memo,
    signature,
    payer,
    status,
    ...(sendError === undefined ? {} : { sendError }),
  };
}

export type AnchorOutcome =
  | {
      readonly kind: 'anchored';
      /** false: devnet had not confirmed it by the end of the wait; the receipt says "unconfirmed". */
      readonly confirmed: boolean;
      readonly anchoredSeq: number;
      readonly memo: string;
      readonly signature: string;
      readonly payer: string;
      readonly explorer: string;
      readonly receipt: Receipt;
      readonly sendError?: string;
    }
  /** The head is an anchor receipt already: there is nothing new to anchor. */
  | { readonly kind: 'nothing-new'; readonly head: Receipt }
  /** Nothing was signed or sent. */
  | { readonly kind: 'refused'; readonly reason: string }
  /** Signed and sent, and devnet ran it and reported a failure. No receipt is written. */
  | {
      readonly kind: 'failed';
      readonly reason: string;
      readonly signature: string;
      readonly explorer: string;
    };

export interface AnchorJournalOptions {
  readonly rpc: SolanaRpc;
  readonly signer: AnchorSigner;
  readonly sleep: (ms: number) => Promise<void>;
  /** How many times to look again for the confirmation, after the first look. Default 30. */
  readonly polls?: number;
  /** The wait before each look again. Default 1000 ms. */
  readonly pollMs?: number;
}

const NOTHING = 'Nothing was signed or sent.';
const refused = (why: string): AnchorOutcome => ({
  kind: 'refused',
  reason: `${/[.!?]$/.test(why) ? why : `${why}.`} ${NOTHING}`,
});

/** Devnet's answer on a signature: confirmed, failed with an error, or not known yet. */
async function lookOnce(
  rpc: SolanaRpc,
  signature: string,
): Promise<'confirmed' | 'pending' | { error: string }> {
  try {
    const s = await rpc.getSignatureStatus(signature);
    if (s?.error !== undefined) return { error: s.error };
    return s?.confirmed === true ? 'confirmed' : 'pending';
  } catch {
    return 'pending';
  }
}

/** Anchor the journal's head on devnet. Resolves with what happened; it does not throw. */
export async function anchorJournal(journal: Journal, o: AnchorJournalOptions): Promise<AnchorOutcome> {
  const head = journal.head;
  if (head === undefined) return refused('the journal is empty: run a check first');
  if (head.kind === 'anchor') return { kind: 'nothing-new', head };
  try {
    await requireDevnet(o.rpc);
  } catch (e) {
    return refused(errorText(e));
  }
  let balance: bigint;
  try {
    balance = await o.rpc.getBalance(o.signer.address);
  } catch (e) {
    return refused(`could not read the balance of the anchor key ${o.signer.address}: ${errorText(e)}`);
  }
  if (balance === 0n) {
    const a = o.signer.address;
    return refused(
      `the anchor key ${a} holds no devnet SOL to pay the fee: request some for that address at https://faucet.solana.com (devnet; the RPC airdrop is closed)`,
    );
  }

  const sent = await new AnchorSender({ rpc: o.rpc, signer: o.signer }).anchor({
    seq: head.seq,
    root: head.hash,
  });
  if (!sent.sent) return { kind: 'refused', reason: sent.reason };
  const { signature, memo } = sent;
  const explorer = explorerTx(signature);

  let state = await lookOnce(o.rpc, signature);
  for (let i = 0; state === 'pending' && i < (o.polls ?? 30); i++) {
    await o.sleep(o.pollMs ?? 1_000);
    state = await lookOnce(o.rpc, signature);
  }
  if (typeof state === 'object') {
    return {
      kind: 'failed',
      reason: `the anchor transaction ${signature} failed on devnet: ${state.error}`,
      signature,
      explorer,
    };
  }
  const data: AnchorData = {
    network: 'devnet',
    anchoredSeq: head.seq,
    anchoredHash: head.hash,
    memo,
    signature,
    payer: o.signer.address,
    status: state === 'confirmed' ? 'confirmed' : 'unconfirmed',
    ...(sent.sendError === undefined ? {} : { sendError: sent.sendError }),
  };
  const receipt = await journal.append({ kind: 'anchor', policyHash: ZERO_HASH, data: { ...data } });
  return {
    kind: 'anchored',
    confirmed: state === 'confirmed',
    anchoredSeq: head.seq,
    memo,
    signature,
    payer: o.signer.address,
    explorer,
    receipt,
    ...(sent.sendError === undefined ? {} : { sendError: sent.sendError }),
  };
}
