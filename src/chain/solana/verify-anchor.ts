// Checks an anchor against the transaction devnet holds, with no trust in the node beyond the bytes it returns:
// the transaction has one signature, it is the one the anchor receipt names, it verifies with the anchor key
// over the message, and the message is the anchor and nothing else (the same guard as before signing), with
// the memo of the receipt it anchors. A transaction that failed on chain anchors nothing.
import { createPublicKey, verify } from 'node:crypto';

import { guardAnchor } from './anchor-guard.js';
import { decodeKey, encodeBase58 } from './base58.js';
import { ByteReader } from './bytes.js';
import { decodeMessage } from './message.js';

/** A transaction as a node returns it. */
export interface AnchorTx {
  readonly wire: Uint8Array;
  readonly slot: number | undefined;
  /** UNIX seconds, when the node knows. */
  readonly blockTime: number | undefined;
  /** The on-chain error, as JSON text; undefined when the transaction succeeded. */
  readonly err: string | undefined;
}

/** The one read verify needs: a transaction by its signature; undefined when the node does not have it. */
export interface TransactionReader {
  getTransaction(signature: string): Promise<AnchorTx | undefined>;
}

export type DecodedTransaction =
  | { readonly ok: true; readonly signatures: readonly Uint8Array[]; readonly message: Uint8Array }
  | { readonly ok: false; readonly error: string };

/** A wire transaction: a compact-u16 count of 64-byte signatures, then the message. */
export function decodeTransaction(wire: Uint8Array): DecodedTransaction {
  const r = new ByteReader(wire);
  const count = r.compactU16();
  if (!r.bad && count === 0) return { ok: false, error: 'the transaction has no signature' };
  const signatures: Uint8Array[] = [];
  for (let i = 0; i < count && !r.bad; i++) signatures.push(r.take(64));
  const message = r.take(r.remaining);
  return r.bad ? { ok: false, error: `the transaction ${r.error}` } : { ok: true, signatures, message };
}

/** DER header of an SPKI ed25519 public key; the 32-byte key follows it. */
const SPKI_ED25519_HEADER = Uint8Array.from([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

function verifies(signature: Uint8Array, message: Uint8Array, signer: string): boolean {
  const raw = decodeKey(signer);
  if (raw === undefined) return false;
  const key = createPublicKey({
    key: Buffer.concat([SPKI_ED25519_HEADER, raw]),
    format: 'der',
    type: 'spki',
  });
  return verify(null, message, key, signature);
}

export interface AnchorExpectationOnChain {
  /** The signature the anchor receipt names, base58. */
  readonly signature: string;
  /** The anchor key, base58. */
  readonly payer: string;
  /** The memo of the receipt it anchors. */
  readonly memo: string;
}

export type AnchorVerification =
  | { readonly ok: true; readonly slot: number | undefined; readonly blockTime: number | undefined }
  | { readonly ok: false; readonly problems: readonly string[] };

export function verifyAnchorTx(tx: AnchorTx, expected: AnchorExpectationOnChain): AnchorVerification {
  const problems: string[] = [];
  const d = decodeTransaction(tx.wire);
  if (!d.ok) return { ok: false, problems: [`the transaction cannot be decoded: ${d.error}`] };
  if (d.signatures.length !== 1)
    problems.push(`${d.signatures.length} signatures; the anchor key signs alone`);
  const [signature] = d.signatures;
  if (signature === undefined || encodeBase58(signature) !== expected.signature) {
    problems.push(`the signature on chain is not the one the anchor receipt names (${expected.signature})`);
  }
  const m = decodeMessage(d.message);
  if (!m.ok) return { ok: false, problems: [...problems, `the message cannot be decoded: ${m.error}`] };
  const guard = guardAnchor(d.message, {
    payer: expected.payer,
    recentBlockhash: m.message.recentBlockhash,
    memo: expected.memo,
  });
  if (!guard.ok) problems.push(`not the anchor of this receipt (${guard.codes.join(', ')}): ${guard.reason}`);
  if (signature !== undefined && !verifies(signature, d.message, expected.payer)) {
    problems.push('the signature does not verify with the anchor key over the message');
  }
  if (tx.err !== undefined) problems.push(`the transaction failed on chain: ${tx.err}`);
  return problems.length === 0
    ? { ok: true, slot: tx.slot, blockTime: tx.blockTime }
    : { ok: false, problems };
}
