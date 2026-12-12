// Anchoring the journal's head on devnet and verifying a receipt with its anchor, as the CLI and the MCP server
// run them. The node is in memory (test/fixtures/solana/devnet.ts) and the key is made in the test; the checks
// in the journal are real fixture checks.
import { appendFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { anchorJournal, explorerTx, parseAnchorData } from '../src/app/anchor-journal.js';
import { priceCheck } from '../src/app/price-check.js';
import { verifyReceipt } from '../src/app/verify-receipt.js';
import { MAINNET_GENESIS_HASH } from '../src/chain/solana/network.js';
import { signerFromSecretText } from '../src/chain/solana/key-env.js';
import { anchorMemo } from '../src/chain/solana/memo.js';
import { DEFAULT_POLICY } from '../src/check/policy.js';
import { canonicalJson } from '../src/receipts/canonical.js';
import { Journal, readJournal } from '../src/receipts/journal.js';
import { nextReceipt, ZERO_HASH, type Receipt } from '../src/receipts/receipt.js';
import { DEMO_FIXTURES, fixtureRuntime, loadDemoFixtures } from '../src/runtime.js';
import { FAKE_BLOCK_TIME, fakeDevnet, throwawayKey } from './fixtures/solana/devnet.js';

const noSleep = (): Promise<void> => Promise.resolve();

/** A journal file with two fixture checks in it. */
async function journalWithChecks(): Promise<Journal> {
  const path = join(await mkdtemp(join(tmpdir(), 'cgpc-anchor-')), 'receipts.jsonl');
  const journal = await Journal.open(path);
  const runtime = fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES));
  for (const input of [
    { token: 'tesla-xstock', size: '50' },
    { token: 'solana', size: '500' },
  ]) {
    await priceCheck(input, { runtime, policy: DEFAULT_POLICY, journal });
  }
  return journal;
}

async function thrown(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    if (e instanceof Error) return e;
  }
  throw new Error('did not throw');
}

describe('anchor the journal head', () => {
  it('signs a memo of the head on devnet, waits for it, and writes an anchor receipt', async () => {
    const journal = await journalWithChecks();
    const head = journal.head;
    const node = fakeDevnet();
    const key = throwawayKey();
    const signer = signerFromSecretText(key.text);
    const a = await anchorJournal(journal, { rpc: node, signer, sleep: noSleep });
    expect(a.kind).toBe('anchored');
    if (a.kind !== 'anchored' || head === undefined) return;
    const memo = anchorMemo({ seq: head.seq, root: head.hash });
    expect(a).toMatchObject({ confirmed: true, anchoredSeq: 1, memo, payer: key.address });
    expect(a.explorer).toBe(explorerTx(a.signature));
    expect(a.explorer).toBe(`https://explorer.solana.com/tx/${a.signature}?cluster=devnet`);
    expect(a.receipt).toMatchObject({ seq: 2, kind: 'anchor', policyHash: ZERO_HASH, prevHash: head.hash });
    expect(a.receipt.data).toEqual({
      network: 'devnet',
      anchoredSeq: 1,
      anchoredHash: head.hash,
      memo,
      signature: a.signature,
      payer: key.address,
      status: 'confirmed',
    });
    expect(parseAnchorData(a.receipt)).toEqual(a.receipt.data);
    expect(await readJournal(journal.path)).toHaveLength(3);
    // nothing in the receipt or the result holds the key
    expect(JSON.stringify(a)).not.toContain(key.text);
    expect(node.calls).toEqual([
      'getGenesisHash',
      'getBalance',
      'getGenesisHash',
      'getLatestBlockhash',
      'sendTransaction',
      'getSignatureStatus',
    ]);
  });

  it('has nothing to anchor in an empty journal, nor right after an anchor', async () => {
    const node = fakeDevnet();
    const signer = signerFromSecretText(throwawayKey().text);
    const empty = await Journal.open(join(await mkdtemp(join(tmpdir(), 'cgpc-anchor-')), 'r.jsonl'));
    expect(await anchorJournal(empty, { rpc: node, signer, sleep: noSleep })).toEqual({
      kind: 'refused',
      reason: 'the journal is empty: run a check first. Nothing was signed or sent.',
    });
    const journal = await journalWithChecks();
    await anchorJournal(journal, { rpc: node, signer, sleep: noSleep });
    const again = await anchorJournal(journal, { rpc: node, signer, sleep: noSleep });
    expect(again).toMatchObject({ kind: 'nothing-new', head: { seq: 2, kind: 'anchor' } });
    expect(node.sent).toHaveLength(1);
  });

  it('refuses another cluster and an empty key account before signing anything', async () => {
    const signer = signerFromSecretText(throwawayKey().text);
    const mainnet = fakeDevnet();
    mainnet.genesis = MAINNET_GENESIS_HASH;
    const m = await anchorJournal(await journalWithChecks(), { rpc: mainnet, signer, sleep: noSleep });
    expect(m.kind).toBe('refused');
    expect(m.kind === 'refused' ? m.reason : '').toMatch(/mainnet.*Nothing was signed or sent/s);
    expect(mainnet.calls).toEqual(['getGenesisHash']);

    const broke = fakeDevnet();
    broke.balance = 0n;
    const b = await anchorJournal(await journalWithChecks(), { rpc: broke, signer, sleep: noSleep });
    expect(b).toEqual({
      kind: 'refused',
      reason: `the anchor key ${signer.address} holds no devnet SOL to pay the fee: get some from https://faucet.solana.com (devnet), or run: solana airdrop 1 ${signer.address} --url devnet. Nothing was signed or sent.`,
    });
    expect(broke.sent).toEqual([]);
  });

  it('reports a transaction that failed on devnet, and writes no receipt for it', async () => {
    const node = fakeDevnet();
    node.status = { confirmed: false, error: 'InstructionError' };
    const journal = await journalWithChecks();
    const a = await anchorJournal(journal, {
      rpc: node,
      signer: signerFromSecretText(throwawayKey().text),
      sleep: noSleep,
    });
    expect(a.kind).toBe('failed');
    expect(a.kind === 'failed' ? a.reason : '').toMatch(/failed on devnet: InstructionError/);
    expect(journal.receipts).toHaveLength(2);
  });

  it('writes an unconfirmed anchor receipt when devnet has not confirmed it in time, so verify can look later', async () => {
    const node = fakeDevnet();
    node.status = undefined;
    node.sendFails = 'connection reset';
    const sleeps: number[] = [];
    const journal = await journalWithChecks();
    const a = await anchorJournal(journal, {
      rpc: node,
      signer: signerFromSecretText(throwawayKey().text),
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      polls: 3,
      pollMs: 500,
    });
    expect(a).toMatchObject({ kind: 'anchored', confirmed: false, sendError: 'connection reset' });
    expect(sleeps).toEqual([500, 500, 500]);
    expect(a.kind === 'anchored' ? a.receipt.data['status'] : '').toBe('unconfirmed');
    // it did land: verify finds it
    const v = await verifyReceipt(journal.receipts, { node });
    expect(v.anchor.status).toBe('verified');
  });

  it('refuses when the balance cannot be read, and looks again when a status read fails', async () => {
    const signer = signerFromSecretText(throwawayKey().text);
    const node = fakeDevnet();
    node.getBalance = () => Promise.reject(new Error('node busy'));
    const r = await anchorJournal(await journalWithChecks(), { rpc: node, signer, sleep: noSleep });
    expect(r).toEqual({
      kind: 'refused',
      reason: `could not read the balance of the anchor key ${signer.address}: node busy. Nothing was signed or sent.`,
    });

    const flaky = fakeDevnet();
    let looks = 0;
    flaky.getSignatureStatus = () => {
      looks += 1;
      return looks === 1 ? Promise.reject(new Error('timeout')) : Promise.resolve({ confirmed: true });
    };
    const a = await anchorJournal(await journalWithChecks(), { rpc: flaky, signer, sleep: noSleep });
    expect(a).toMatchObject({ kind: 'anchored', confirmed: true });
    expect(looks).toBe(2);
  });

  it('reads an anchor receipt only when its data is whole', () => {
    const base = nextReceipt(undefined, {
      ts: '2026-12-12T18:00:00.000Z',
      kind: 'anchor',
      policyHash: ZERO_HASH,
      data: {
        network: 'devnet',
        anchoredSeq: 0,
        anchoredHash: 'ab'.repeat(32),
        memo: 'm',
        signature: 's',
        payer: 'p',
        status: 'confirmed',
      },
    });
    expect(parseAnchorData(base)).toBeDefined();
    for (const change of [
      { network: 'mainnet' },
      { anchoredSeq: -1 },
      { anchoredSeq: '0' },
      { anchoredHash: 'xyz' },
      { signature: 5 },
      { status: 'maybe' },
    ]) {
      expect(
        parseAnchorData({ ...base, data: { ...base.data, ...change } }),
        JSON.stringify(change),
      ).toBeUndefined();
    }
    expect(parseAnchorData({ ...base, kind: 'check' })).toBeUndefined();
  });
});

describe('verify a receipt', () => {
  async function anchored(): Promise<{
    journal: Journal;
    node: ReturnType<typeof fakeDevnet>;
    signature: string;
  }> {
    const journal = await journalWithChecks();
    const node = fakeDevnet();
    const a = await anchorJournal(journal, {
      rpc: node,
      signer: signerFromSecretText(throwawayKey().text),
      sleep: noSleep,
    });
    if (a.kind !== 'anchored') throw new Error('not anchored');
    return { journal, node, signature: a.signature };
  }

  it('verifies the latest check: the chain, its line against its codes, and the devnet anchor that covers it', async () => {
    const { journal, node, signature } = await anchored();
    const v = await verifyReceipt(journal.receipts, { node });
    expect(v.ok).toBe(true);
    expect(v.receipt?.seq).toBe(1);
    expect(v.chain).toEqual({ ok: true, count: 3, head: journal.head?.hash, problems: [] });
    expect(v.problems).toEqual([]);
    expect(v.anchor).toEqual({
      status: 'verified',
      anchorSeq: 2,
      anchoredSeq: 1,
      signature,
      slot: 400_000_001,
      blockTime: FAKE_BLOCK_TIME,
      memo: anchorMemo({ seq: 1, root: journal.receipts[1]?.hash ?? '' }),
      explorer: explorerTx(signature),
    });
  });

  it('finds a receipt by its sequence number or its hash; an earlier check is covered by the later anchor', async () => {
    const { journal, node } = await anchored();
    const first = journal.receipts[0];
    for (const target of ['0', first?.hash ?? '']) {
      const v = await verifyReceipt(journal.receipts, { node, target });
      expect(v.ok, target).toBe(true);
      expect(v.receipt?.seq).toBe(0);
      expect(v.anchor).toMatchObject({ status: 'verified', anchoredSeq: 1 });
    }
    // an anchor receipt is verified by its own transaction
    const own = await verifyReceipt(journal.receipts, { node, target: '2' });
    expect(own.anchor).toMatchObject({ status: 'verified', anchorSeq: 2, anchoredSeq: 1 });
  });

  it('refuses a target it cannot find or read, and an empty journal', async () => {
    const { journal, node } = await anchored();
    for (const [target, message] of [
      ['7', /no receipt 7: the journal holds receipts 0 to 2/],
      ['ab'.repeat(32), /no receipt with hash abab/],
      ['last', /a receipt is named by its sequence number or its 64-character hash/],
    ] as const) {
      expect((await thrown(verifyReceipt(journal.receipts, { node, target }))).message).toMatch(message);
    }
    expect((await thrown(verifyReceipt([], { node }))).message).toMatch(/the journal is empty/);
  });

  it('offline: checks the chain and the line, and says the anchor was not looked at', async () => {
    const { journal, node } = await anchored();
    node.calls.length = 0;
    const v = await verifyReceipt(journal.receipts, { offline: true });
    expect(v.ok).toBe(true);
    expect(v.anchor).toEqual({ status: 'skipped' });
    expect(node.calls).toEqual([]);
  });

  it('a receipt no anchor covers yet is not verified', async () => {
    const journal = await journalWithChecks();
    const v = await verifyReceipt(journal.receipts, { node: fakeDevnet() });
    expect(v.ok).toBe(false);
    expect(v.anchor).toEqual({ status: 'unanchored' });
  });

  it('a changed receipt breaks the chain, and its anchor no longer matches', async () => {
    const { journal, node } = await anchored();
    const text = await readFile(journal.path, 'utf8');
    const changed = text.replace('"amount":"500000000"', '"amount":"5000000"');
    expect(changed).not.toBe(text);
    await writeFile(journal.path, changed);
    const v = await verifyReceipt(await readJournal(journal.path), { node, target: '1' });
    expect(v.ok).toBe(false);
    expect(v.chain.problems).toContainEqual({ seq: 1, problem: 'body hash does not match' });
    expect(v.anchor.status).toBe('failed');
  });

  it('a line that does not follow from its codes is not verified, even with every hash right', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'cgpc-verify-')), 'r.jsonl');
    const r: Receipt = nextReceipt(undefined, {
      ts: '2026-12-12T18:00:00.000Z',
      kind: 'check',
      policyHash: ZERO_HASH,
      data: { line: 'Allowed: within your limits', outcome: 'allowed', codes: ['LIQUIDITY_TOO_THIN'] },
    });
    await appendFile(path, `${canonicalJson(r)}\n`);
    const v = await verifyReceipt(await readJournal(path), { offline: true });
    expect(v.ok).toBe(false);
    expect(v.problems).toEqual([
      'receipt 0 says "Allowed: within your limits" (allowed), but its codes give "Blocked by your rule: LIQUIDITY_TOO_THIN" (blocked)',
    ]);
    const unknown = nextReceipt(undefined, {
      ...r,
      data: { line: 'x', outcome: 'allowed', codes: ['NOT_A_CODE'] },
    });
    expect((await verifyReceipt([unknown], { offline: true })).problems).toEqual([
      'receipt 0 holds codes the catalogue does not have: unknown rule code: NOT_A_CODE',
    ]);
  });

  it('a check receipt without a list of codes is not verified', async () => {
    const r = nextReceipt(undefined, {
      ts: '2026-12-12T18:00:00.000Z',
      kind: 'check',
      policyHash: ZERO_HASH,
      data: { line: 'Allowed: within your limits', outcome: 'allowed', codes: 'none' },
    });
    expect((await verifyReceipt([r], { offline: true })).problems).toEqual([
      'receipt 0 holds no list of codes',
    ]);
    await expect(verifyReceipt([r], {})).rejects.toThrow(/needs a devnet node, or offline/);
  });

  it('an anchor that devnet cannot be asked about, or that names a receipt after it, is not verified', async () => {
    const { journal, node } = await anchored();
    node.getTransaction = () => Promise.reject(new Error('node busy'));
    const busy = await verifyReceipt(journal.receipts, { node });
    expect(JSON.stringify(busy.anchor)).toMatch(/could not read transaction .* from devnet: node busy/);

    const [a, b, anchor] = journal.receipts;
    if (a === undefined || b === undefined || anchor === undefined) return;
    const ahead = nextReceipt(b, {
      ts: anchor.ts,
      kind: 'anchor',
      policyHash: ZERO_HASH,
      data: { ...anchor.data, anchoredSeq: 2 },
    });
    const v = await verifyReceipt([a, b, ahead], { node: fakeDevnet(), target: '2' });
    expect(JSON.stringify(v.anchor)).toMatch(/names receipt 2, which is not before it/);
    const torn = nextReceipt(b, {
      ts: anchor.ts,
      kind: 'anchor',
      policyHash: ZERO_HASH,
      data: { anchoredSeq: 1 },
    });
    const t = await verifyReceipt([a, b, torn], { node: fakeDevnet() });
    expect(JSON.stringify(t.anchor)).toMatch(/does not hold a whole devnet anchor/);
  });

  it('refuses an anchor devnet does not hold, one on another cluster, and a forged one', async () => {
    const { journal, node, signature } = await anchored();
    node.txs.delete(signature);
    const missing = await verifyReceipt(journal.receipts, { node });
    expect(missing.anchor).toMatchObject({ status: 'failed' });
    expect(JSON.stringify(missing.anchor)).toContain(`devnet holds no transaction ${signature}`);

    const other = await anchored();
    other.node.genesis = MAINNET_GENESIS_HASH;
    const wrongCluster = await verifyReceipt(other.journal.receipts, { node: other.node });
    expect(JSON.stringify(wrongCluster.anchor)).toMatch(/mainnet/);
    expect(other.node.calls.filter((c) => c === 'getTransaction')).toEqual([]);

    // devnet holds a transaction under that signature, but it anchors another root
    const forged = await anchored();
    const another = await anchored();
    const tx = [...another.node.txs.values()][0];
    if (tx !== undefined) forged.node.txs.set(forged.signature, tx);
    const f = await verifyReceipt(forged.journal.receipts, { node: forged.node });
    expect(f.ok).toBe(false);
    expect(f.anchor.status).toBe('failed');
  });

  it('an anchor receipt that names another hash than the journal holds is refused without asking devnet', async () => {
    const { journal, node } = await anchored();
    const [a, b, anchor] = journal.receipts;
    if (a === undefined || b === undefined || anchor === undefined) return;
    const rebuilt = nextReceipt(b, {
      ts: anchor.ts,
      kind: 'anchor',
      policyHash: ZERO_HASH,
      data: { ...anchor.data, anchoredHash: 'ef'.repeat(32) },
    });
    node.calls.length = 0;
    const v = await verifyReceipt([a, b, rebuilt], { node });
    expect(v.anchor).toEqual({
      status: 'failed',
      tried: [
        {
          anchorSeq: 2,
          signature: anchor.data['signature'],
          problems: [
            `anchor receipt 2 names hash ${'ef'.repeat(32)} for receipt 1, but the journal holds ${b.hash}`,
          ],
        },
      ],
    });
    expect(node.calls).not.toContain('getTransaction');
  });

  it('tries each anchor that covers the receipt until one verifies', async () => {
    const { journal, node, signature } = await anchored();
    // a second anchor of a later head, after a third check
    const runtime = fixtureRuntime(await loadDemoFixtures(DEMO_FIXTURES));
    await priceCheck({ token: 'solana', size: '500' }, { runtime, policy: DEFAULT_POLICY, journal });
    const second = await anchorJournal(journal, {
      rpc: node,
      signer: signerFromSecretText(throwawayKey().text),
      sleep: noSleep,
    });
    if (second.kind !== 'anchored') throw new Error('not anchored');
    node.txs.delete(signature);
    const v = await verifyReceipt(journal.receipts, { node, target: '0' });
    expect(v.ok).toBe(true);
    expect(v.anchor).toMatchObject({ status: 'verified', anchorSeq: 4, anchoredSeq: 3 });
  });
});
