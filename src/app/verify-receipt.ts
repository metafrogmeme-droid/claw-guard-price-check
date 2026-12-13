// Verifying a receipt: the journal's hash chain, the receipt's line against its own codes, and the devnet
// transaction of an anchor that covers it. An anchor of receipt N covers every receipt up to N, because each
// receipt holds the hash of the one before. The memo the transaction must carry is computed from the journal,
// not read from the anchor receipt, and the node must answer with devnet's genesis hash before any read.
import { requireDevnet } from '../chain/solana/network.js';
import { anchorMemo } from '../chain/solana/memo.js';
import { verifyAnchorTx, type TransactionReader } from '../chain/solana/verify-anchor.js';
import type { RuleCode } from '../check/codes.js';
import { checkLine, decide } from '../check/wording.js';
import { errorText } from '../http.js';
import { verifyChain, type Receipt, type VerifyResult } from '../receipts/receipt.js';
import { explorerTx, parseAnchorData } from './anchor-journal.js';
import { InputError } from './price-check.js';

/** The node a verify reads from: its genesis hash, and transactions. */
export type DevnetReader = TransactionReader & { getGenesisHash(): Promise<string> };

export interface AnchorTry {
  readonly anchorSeq: number;
  readonly signature: string;
  readonly problems: readonly string[];
}

export type AnchorCheck =
  | {
      readonly status: 'verified';
      /** The anchor receipt. */
      readonly anchorSeq: number;
      /** The receipt whose hash the memo carries. */
      readonly anchoredSeq: number;
      readonly signature: string;
      readonly slot: number | undefined;
      readonly blockTime: number | undefined;
      readonly memo: string;
      readonly explorer: string;
    }
  /** No anchor receipt covers the receipt yet. */
  | { readonly status: 'unanchored' }
  /** Not looked at: offline. */
  | { readonly status: 'skipped' }
  | { readonly status: 'failed'; readonly tried: readonly AnchorTry[] };

export interface ReceiptVerification {
  /** The chain verifies, the line follows from the codes, and an anchor verified (or the check was offline). */
  readonly ok: boolean;
  readonly receipt: Receipt | undefined;
  readonly chain: VerifyResult;
  /** What is wrong with the receipt itself (its line), apart from the chain. */
  readonly problems: readonly string[];
  readonly anchor: AnchorCheck;
}

export interface VerifyOptions {
  /** A sequence number or a 64-character hash; by default the latest check receipt. */
  readonly target?: string | undefined;
  readonly node?: DevnetReader | undefined;
  /** Do not ask devnet: check the chain and the line only. */
  readonly offline?: boolean | undefined;
}

const HEX64 = /^[0-9a-f]{64}$/;

function findTarget(receipts: readonly Receipt[], target: string | undefined): Receipt {
  const last = receipts.at(-1);
  if (last === undefined) throw new InputError('the journal is empty: there is no receipt to verify');
  if (target === undefined) return receipts.findLast((r) => r.kind === 'check') ?? last;
  if (/^(0|[1-9][0-9]{0,15})$/.test(target)) {
    const r = receipts[Number(target)];
    if (r === undefined)
      throw new InputError(`no receipt ${target}: the journal holds receipts 0 to ${last.seq}`);
    return r;
  }
  if (HEX64.test(target)) {
    const r = receipts.find((x) => x.hash === target);
    if (r === undefined) throw new InputError(`no receipt with hash ${target} in the journal`);
    return r;
  }
  throw new InputError('a receipt is named by its sequence number or its 64-character hash');
}

/** What is wrong with a check receipt's line, given its codes. */
function lineProblems(r: Receipt): string[] {
  if (r.kind !== 'check') return [];
  const { line, outcome, codes } = r.data;
  if (!Array.isArray(codes) || !codes.every((c) => typeof c === 'string')) {
    return [`receipt ${r.seq} holds no list of codes`];
  }
  let expected;
  try {
    expected = decide(codes as RuleCode[]);
  } catch (e) {
    return [`receipt ${r.seq} holds codes the catalogue does not have: ${errorText(e)}`];
  }
  const want = checkLine(expected);
  if (line === want && outcome === expected.kind) return [];
  return [
    `receipt ${r.seq} says ${JSON.stringify(line)} (${String(outcome)}), but its codes give ${JSON.stringify(want)} (${expected.kind})`,
  ];
}

/** Check one anchor receipt against the journal and the transaction devnet holds. */
async function tryAnchor(
  a: Receipt,
  receipts: readonly Receipt[],
  chain: VerifyResult,
  node: DevnetReader,
): Promise<AnchorCheck | AnchorTry> {
  const data = parseAnchorData(a);
  const signature = typeof a.data['signature'] === 'string' ? a.data['signature'] : '';
  const failed = (problem: string): AnchorTry => ({ anchorSeq: a.seq, signature, problems: [problem] });
  if (data === undefined) return failed(`anchor receipt ${a.seq} does not hold a whole devnet anchor`);
  const anchored = receipts[data.anchoredSeq];
  if (anchored === undefined || data.anchoredSeq >= a.seq) {
    return failed(`anchor receipt ${a.seq} names receipt ${data.anchoredSeq}, which is not before it`);
  }
  if (anchored.hash !== data.anchoredHash) {
    return failed(
      `anchor receipt ${a.seq} names hash ${data.anchoredHash} for receipt ${data.anchoredSeq}, but the journal holds ${anchored.hash}`,
    );
  }
  const broken = chain.problems.filter((p) => p.seq <= data.anchoredSeq);
  if (broken.length > 0) {
    return failed(
      `the receipts up to ${data.anchoredSeq} do not verify (${broken.map((p) => `receipt ${p.seq}: ${p.problem}`).join('; ')}), so the anchor does not cover what the journal holds now`,
    );
  }
  const memo = anchorMemo({ seq: data.anchoredSeq, root: anchored.hash });
  let tx;
  try {
    tx = await node.getTransaction(data.signature);
  } catch (e) {
    return failed(`could not read transaction ${data.signature} from devnet: ${errorText(e)}`);
  }
  if (tx === undefined) {
    return failed(
      `devnet holds no transaction ${data.signature}: it did not land, or the node no longer keeps it`,
    );
  }
  const v = verifyAnchorTx(tx, { signature: data.signature, payer: data.payer, memo });
  if (!v.ok) return { anchorSeq: a.seq, signature, problems: v.problems };
  return {
    status: 'verified',
    anchorSeq: a.seq,
    anchoredSeq: data.anchoredSeq,
    signature: data.signature,
    slot: v.slot,
    blockTime: v.blockTime,
    memo,
    explorer: explorerTx(data.signature),
  };
}

async function checkAnchor(
  target: Receipt,
  receipts: readonly Receipt[],
  chain: VerifyResult,
  node: DevnetReader,
): Promise<AnchorCheck> {
  // an anchor receipt is checked by its own transaction; any other by the anchors after it that cover it
  const candidates =
    target.kind === 'anchor'
      ? [target]
      : receipts.filter((r) => {
          const anchored = r.kind === 'anchor' ? r.data['anchoredSeq'] : undefined;
          return typeof anchored === 'number' && anchored >= target.seq;
        });
  if (candidates.length === 0) return { status: 'unanchored' };
  try {
    await requireDevnet(node);
  } catch (e) {
    return {
      status: 'failed',
      tried: candidates.map((a) => ({
        anchorSeq: a.seq,
        signature: typeof a.data['signature'] === 'string' ? a.data['signature'] : '',
        problems: [errorText(e).replace('Refusing to sign.', 'Nothing was read from it.')],
      })),
    };
  }
  const tried: AnchorTry[] = [];
  for (const a of candidates) {
    const r = await tryAnchor(a, receipts, chain, node);
    if ('status' in r) return r;
    tried.push(r);
  }
  return { status: 'failed', tried };
}

/** Verify one receipt of a journal. Throws InputError when the target cannot be found or read. */
export async function verifyReceipt(
  receipts: readonly Receipt[],
  o: VerifyOptions,
): Promise<ReceiptVerification> {
  const receipt = findTarget(receipts, o.target);
  const chain = verifyChain(receipts);
  const problems = lineProblems(receipt);
  let anchor: AnchorCheck;
  if (o.offline === true) anchor = { status: 'skipped' };
  else if (o.node === undefined) throw new InputError('verify needs a devnet node, or offline');
  else anchor = await checkAnchor(receipt, receipts, chain, o.node);
  const anchorOk = anchor.status === 'verified' || anchor.status === 'skipped';
  return { ok: chain.ok && problems.length === 0 && anchorOk, receipt, chain, problems, anchor };
}
