// The JSON-RPC client, against a node that is a function. No network.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)), at 41326122:
// test/solana-core.test.ts ("JSON-RPC client") and test/solana-simulation-send.test.ts (the simulate call),
// trimmed with the client to the calls the anchor makes. See PROVENANCE.md.
import { describe, expect, it } from 'vitest';

import { httpRpc, SolanaRpcError } from '../src/chain/solana/rpc.js';

/** A node that answers each method from a table and records the requests. */
function node(answers: Readonly<Record<string, unknown>>, status = 200) {
  const requests: { method: string; params: unknown[] }[] = [];
  const fetchFn = (_url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
      id: number;
      method: string;
      params: unknown[];
    };
    requests.push({ method: body.method, params: body.params });
    const answer = answers[body.method];
    const payload =
      answer instanceof Error
        ? { jsonrpc: '2.0', id: body.id, error: { code: -32000, message: answer.message } }
        : { jsonrpc: '2.0', id: body.id, result: answer };
    return Promise.resolve(new Response(JSON.stringify(payload), { status }));
  };
  return { requests, rpc: httpRpc('https://node.example', fetchFn) };
}

describe('JSON-RPC client', () => {
  it('reads the genesis hash, a balance, the blockhash and a status, and sends', async () => {
    const { rpc, requests } = node({
      getGenesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
      getBalance: { value: 7 },
      getLatestBlockhash: { value: { blockhash: 'hash', lastValidBlockHeight: 1 } },
      sendTransaction: 'sent-signature',
      getSignatureStatuses: { value: [{ confirmationStatus: 'finalized', err: null }] },
    });
    expect(await rpc.getGenesisHash()).toBe('EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
    expect(await rpc.getBalance('addr')).toBe(7n);
    expect(await rpc.getLatestBlockhash()).toBe('hash');
    expect(await rpc.sendTransaction(Uint8Array.from([9, 9]))).toBe('sent-signature');
    expect(await rpc.getSignatureStatus('a')).toEqual({ confirmed: true });
    expect(requests.find((r) => r.method === 'sendTransaction')?.params[0]).toBe(
      Buffer.from([9, 9]).toString('base64'),
    );
  });

  it('answers undefined for a status the node does not have, and reports a failed one', async () => {
    const { rpc } = node({ getSignatureStatuses: { value: [null] } });
    expect(await rpc.getSignatureStatus('a')).toBeUndefined();
    const failed = node({
      getSignatureStatuses: { value: [{ confirmationStatus: 'processed', err: { e: 1 } }] },
    });
    expect(await failed.rpc.getSignatureStatus('a')).toEqual({ confirmed: false, error: '{"e":1}' });
  });

  it('turns RPC errors, HTTP errors and odd answers into errors', async () => {
    const { rpc } = node({
      getGenesisHash: new Error('node is behind'),
      getBalance: { value: 'seven' },
      getLatestBlockhash: { value: {} },
    });
    await expect(rpc.getGenesisHash()).rejects.toThrow(/getGenesisHash: node is behind/);
    await expect(rpc.getBalance('a')).rejects.toThrow(SolanaRpcError);
    await expect(rpc.getLatestBlockhash()).rejects.toThrow(/something else than text/);
    await expect(node({}, 503).rpc.getGenesisHash()).rejects.toThrow(/HTTP 503/);
    const noMessage = node({ getGenesisHash: 'x' });
    const bare = httpRpc('https://node.example', () =>
      Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: 1 } }))),
    );
    await expect(bare.getGenesisHash()).rejects.toThrow(/RPC error/);
    expect(await noMessage.rpc.getGenesisHash()).toBe('x');
  });

  it('uses the global fetch by default, which tests have disabled', async () => {
    await expect(httpRpc('https://api.devnet.solana.com').getGenesisHash()).rejects.toThrow(
      /network is disabled in tests/,
    );
  });

  it('has the reads, the one send and the one simulation the anchor and verify need, and nothing else', () => {
    expect(Object.keys(httpRpc('https://node.example')).sort()).toEqual([
      'getBalance',
      'getGenesisHash',
      'getLatestBlockhash',
      'getSignatureStatus',
      'getTransaction',
      'sendTransaction',
      'simulateTransaction',
    ]);
  });
});

describe('simulateTransaction', () => {
  const wire = Uint8Array.from([1, 2, 3, 250]);
  const value = { err: null, logs: null, accounts: null, unitsConsumed: 0, returnData: null };

  it('asks for a run of the base64 bytes at the confirmed level, with no signature check and the blockhash as written', async () => {
    const { rpc, requests } = node({
      simulateTransaction: {
        context: { slot: 7 },
        value: { ...value, logs: ['Program log: one', 7, 'Program log: two'], unitsConsumed: 1234 },
      },
    });
    expect(await rpc.simulateTransaction(wire)).toEqual({
      logs: ['Program log: one', 'Program log: two'],
      unitsConsumed: 1234,
    });
    expect(requests).toEqual([
      {
        method: 'simulateTransaction',
        params: [
          Buffer.from(wire).toString('base64'),
          { encoding: 'base64', commitment: 'confirmed', sigVerify: false, replaceRecentBlockhash: false },
        ],
      },
    ]);
  });

  it('reports a run that failed with the error of the node and its log lines', async () => {
    const custom = node({
      simulateTransaction: {
        context: { slot: 7 },
        value: { ...value, err: { InstructionError: [0, { Custom: 1 }] }, logs: ['Program log: no'] },
      },
    });
    expect(await custom.rpc.simulateTransaction(wire)).toEqual({
      error: '{"InstructionError":[0,{"Custom":1}]}',
      logs: ['Program log: no'],
      unitsConsumed: 0,
    });
    const named = node({
      simulateTransaction: { context: { slot: 7 }, value: { err: 'BlockhashNotFound', logs: null } },
    });
    expect(await named.rpc.simulateTransaction(wire)).toEqual({ error: 'BlockhashNotFound', logs: [] });
  });

  it('does not read an answer without a result as a clean run', async () => {
    for (const answer of [
      null,
      {},
      'ok',
      { context: { slot: 7 } },
      { context: { slot: 7 }, value: null },
      { context: { slot: 7 }, value: 'ok' },
      { context: { slot: 7 }, value: [] },
      { context: { slot: 7 }, value: { logs: [], unitsConsumed: 5 } },
    ]) {
      const { rpc } = node({ simulateTransaction: answer });
      await expect(rpc.simulateTransaction(wire)).rejects.toThrow(/^simulateTransaction: /);
    }
  });

  it('turns a refused request and an HTTP error into errors', async () => {
    const refused = node({
      simulateTransaction: new Error('invalid transaction: Transaction failed to sanitize accounts offsets'),
    });
    await expect(refused.rpc.simulateTransaction(wire)).rejects.toThrow(
      /^simulateTransaction: invalid transaction/,
    );
    await expect(node({ simulateTransaction: { value } }, 429).rpc.simulateTransaction(wire)).rejects.toThrow(
      /^simulateTransaction: HTTP 429$/,
    );
  });
});
