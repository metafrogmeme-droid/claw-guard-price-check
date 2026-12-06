// Hash-linked receipts. Every check (and every anchor) becomes one receipt. A receipt's hash is sha256 of the
// canonical JSON of its body, and the body carries the previous receipt's hash, so editing, dropping or
// reordering any receipt breaks the chain. The head's hash is what the devnet Memo anchor records.

export const RECEIPT_VERSION = 1;
/** The previous hash of the first receipt. */
export const ZERO_HASH = '0'.repeat(64);

export type ReceiptKind = 'check' | 'anchor';

export interface ReceiptBody {
  readonly v: number;
  readonly seq: number;
  /** ISO 8601 time. */
  readonly ts: string;
  readonly kind: ReceiptKind;
  readonly prevHash: string;
  /** sha256 hex of the owner's policy the check ran under. */
  readonly policyHash: string;
  /** Kind-specific payload, kept as canonical JSON would write it (bigints as decimal strings). */
  readonly data: Readonly<Record<string, unknown>>;
}

export interface Receipt extends ReceiptBody {
  readonly hash: string;
}

export interface ReceiptFields {
  readonly ts: string;
  readonly kind: ReceiptKind;
  readonly policyHash: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export class ReceiptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReceiptError';
  }
}

/** The fields of a receipt that its hash covers: every field but the hash. */
export function bodyOf(_r: Receipt): ReceiptBody {
  throw new Error('not implemented');
}

export function hashBody(_body: ReceiptBody): string {
  throw new Error('not implemented');
}

/** The receipt after `prev` (or the first one). Throws ReceiptError on a bad time, policy hash or payload. */
export function nextReceipt(_prev: Receipt | undefined, _fields: ReceiptFields): Receipt {
  throw new Error('not implemented');
}

export interface VerifyProblem {
  readonly seq: number;
  readonly problem: string;
}

export interface VerifyResult {
  readonly ok: boolean;
  readonly count: number;
  /** The last receipt's hash, or ZERO_HASH for an empty chain. */
  readonly head: string;
  readonly problems: readonly VerifyProblem[];
}

/** Check a whole chain: version, sequence, the link to the previous hash, and every hash. */
export function verifyChain(_receipts: readonly Receipt[]): VerifyResult {
  throw new Error('not implemented');
}
