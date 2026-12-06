// Hash-linked receipts. Every check (and every anchor) becomes one receipt. A receipt's hash is sha256 of the
// canonical JSON of its body, and the body carries the previous receipt's hash, so editing, dropping or
// reordering any receipt breaks the chain. The head's hash is what the devnet Memo anchor records.
//
// Adapted from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// src/receipts/receipt.ts at 41326122: sha256 in place of keccak256, ISO times, and no per-receipt signature
// (the devnet anchor attests the head; open question Q10). See PROVENANCE.md.
import { canonicalJson, sha256Hex } from './canonical.js';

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

const HEX64 = /^[0-9a-f]{64}$/;
const KINDS: readonly string[] = ['check', 'anchor'];
/** Exactly as Date.prototype.toISOString writes a time. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const isIsoTime = (ts: string): boolean =>
  ISO_TIME.test(ts) && !Number.isNaN(Date.parse(ts)) && new Date(ts).toISOString() === ts;

/** The fields of a receipt that its hash covers: every field but the hash. */
export function bodyOf(r: Receipt): ReceiptBody {
  return {
    v: r.v,
    seq: r.seq,
    ts: r.ts,
    kind: r.kind,
    prevHash: r.prevHash,
    policyHash: r.policyHash,
    data: r.data,
  };
}

export function hashBody(body: ReceiptBody): string {
  return sha256Hex(canonicalJson(body));
}

/** The receipt after `prev` (or the first one). Throws ReceiptError on a bad time, policy hash or payload. */
export function nextReceipt(prev: Receipt | undefined, fields: ReceiptFields): Receipt {
  if (!isIsoTime(fields.ts))
    throw new ReceiptError(`the receipt time is not an ISO 8601 UTC time: ${fields.ts}`);
  if (!KINDS.includes(fields.kind)) throw new ReceiptError(`unknown receipt kind: ${fields.kind}`);
  if (!HEX64.test(fields.policyHash)) {
    throw new ReceiptError('the policy hash is not 64 lowercase hex characters');
  }
  let data: unknown;
  try {
    data = JSON.parse(canonicalJson(fields.data));
  } catch (e) {
    throw new ReceiptError(
      `the receipt data has no canonical form: ${e instanceof Error ? e.message : 'unknown'}`,
    );
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new ReceiptError('the receipt data is not an object');
  }
  const body: ReceiptBody = {
    v: RECEIPT_VERSION,
    seq: prev === undefined ? 0 : prev.seq + 1,
    ts: fields.ts,
    kind: fields.kind,
    prevHash: prev?.hash ?? ZERO_HASH,
    policyHash: fields.policyHash,
    data: data as Record<string, unknown>,
  };
  return { ...body, hash: hashBody(body) };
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

/** Check a whole chain: version, sequence, the link to the previous hash, and every hash. Never throws. */
export function verifyChain(receipts: readonly Receipt[]): VerifyResult {
  const problems: VerifyProblem[] = [];
  let prev = ZERO_HASH;
  for (const [seq, r] of receipts.entries()) {
    if (r.v !== RECEIPT_VERSION) problems.push({ seq, problem: `unknown version ${r.v}` });
    if (r.seq !== seq) problems.push({ seq, problem: `sequence gap: expected ${seq}` });
    if (r.prevHash !== prev) problems.push({ seq, problem: 'previous hash does not match' });
    let want: string | undefined;
    try {
      want = hashBody(bodyOf(r));
    } catch {
      problems.push({ seq, problem: 'body has no canonical form' });
    }
    if (want !== undefined && r.hash !== want) problems.push({ seq, problem: 'body hash does not match' });
    prev = r.hash;
  }
  return { ok: problems.length === 0, count: receipts.length, head: prev, problems };
}
