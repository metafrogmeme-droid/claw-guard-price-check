// A narrow Solana JSON-RPC client over fetch: only the calls the devnet Memo anchor makes. No SDK.
// Reads return plain data; nothing here signs. `sendTransaction` takes bytes that were signed elsewhere, after
// the anchor guard. `simulateTransaction` is a read: the node runs the bytes against its own state and sends
// nothing.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// src/chain/solana/rpc.ts at 41326122, trimmed to the calls the anchor needs (the account and log reads of
// the perps adapter are left out). See PROVENANCE.md.

import type { TransactionReader } from './verify-anchor.js';

export interface SignatureStatus {
  readonly confirmed: boolean;
  readonly error?: string;
}

export interface SolanaRpc {
  getGenesisHash(): Promise<string>;
  getBalance(address: string): Promise<bigint>;
  getLatestBlockhash(): Promise<string>;
  sendTransaction(wire: Uint8Array): Promise<string>;
  getSignatureStatus(signature: string): Promise<SignatureStatus | undefined>;
}

/** What a node said about running a transaction without sending it. */
export interface SimulationResult {
  /** The failure as the node reports it (one word, or JSON as text). Undefined: the run ended without one. */
  readonly error?: string;
  /** The program log lines of the run. Empty when the node gave none. */
  readonly logs: readonly string[];
  /** Compute units the run used, when the node says. */
  readonly unitsConsumed?: number;
}

/**
 * The one read that runs a transaction: the node executes the bytes against its own state and sends nothing.
 * It is a port of its own, next to SolanaRpc, so that code which has to simulate says so in its type.
 */
export interface TransactionSimulator {
  /** `wire` is a whole transaction. Its signature is not checked, so it can be left as zeros. */
  simulateTransaction(wire: Uint8Array): Promise<SimulationResult>;
}

export class SolanaRpcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SolanaRpcError';
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const rec = (v: unknown): Readonly<Record<string, unknown>> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? (v as unknown[]) : []);
const text = (v: unknown, what: string): string => {
  if (typeof v !== 'string')
    throw new SolanaRpcError(`${what}: the node answered with something else than text`);
  return v;
};

/** A client for one RPC URL. `fetchFn` defaults to the global fetch (which tests replace with a rejecting one). */
export function httpRpc(
  url: string,
  fetchFn?: FetchLike,
  timeoutMs = 20_000,
): SolanaRpc & TransactionSimulator & TransactionReader {
  let id = 0;
  const call = async (method: string, params: readonly unknown[]): Promise<unknown> => {
    id += 1;
    const send: FetchLike = fetchFn ?? ((u, init) => globalThis.fetch(u, init));
    const res = await send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new SolanaRpcError(`${method}: HTTP ${String(res.status)}`);
    const body = rec(await res.json());
    if (body['error'] !== undefined && body['error'] !== null) {
      const e = rec(body['error']);
      throw new SolanaRpcError(`${method}: ${typeof e['message'] === 'string' ? e['message'] : 'RPC error'}`);
    }
    return body['result'];
  };
  return {
    getGenesisHash: async () => text(await call('getGenesisHash', []), 'getGenesisHash'),
    getBalance: async (address) => {
      const value = rec(await call('getBalance', [address, { commitment: 'confirmed' }]))['value'];
      if (typeof value !== 'number') throw new SolanaRpcError('getBalance: no value');
      return BigInt(value);
    },
    getLatestBlockhash: async () => {
      const value = rec(rec(await call('getLatestBlockhash', [{ commitment: 'confirmed' }]))['value']);
      return text(value['blockhash'], 'getLatestBlockhash');
    },
    sendTransaction: async (wire) =>
      text(
        await call('sendTransaction', [
          Buffer.from(wire).toString('base64'),
          { encoding: 'base64', preflightCommitment: 'confirmed' },
        ]),
        'sendTransaction',
      ),
    // The node runs the message that would be signed, at the commitment level its blockhash was read at.
    // Every option is written out, so that no default of the node is relied on. Both switches are off: the
    // signature is zeros and cannot be checked, and with a replaced blockhash the node would run other bytes
    // than the ones that get signed.
    simulateTransaction: async (wire) => {
      const answer = await call('simulateTransaction', [
        Buffer.from(wire).toString('base64'),
        { encoding: 'base64', commitment: 'confirmed', sigVerify: false, replaceRecentBlockhash: false },
      ]);
      const value = rec(rec(answer)['value']);
      const err = value['err'];
      // A node writes `err` in every answer, null for a clean run. An answer without it is not a clean run.
      if (err === undefined)
        throw new SolanaRpcError('simulateTransaction: the node answered without a result');
      const units = value['unitsConsumed'];
      return {
        ...(err === null ? {} : { error: typeof err === 'string' ? err : JSON.stringify(err) }),
        logs: list(value['logs']).filter((l): l is string => typeof l === 'string'),
        ...(typeof units === 'number' ? { unitsConsumed: units } : {}),
      };
    },
    // a read: the transaction's bytes as the node holds them, for verify to check itself
    getTransaction: async (signature) => {
      const answer = await call('getTransaction', [
        signature,
        { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 0 },
      ]);
      if (answer === null || answer === undefined) return undefined;
      const tx = rec(answer);
      const [data, encoding] = list(tx['transaction']);
      if (typeof data !== 'string' || encoding !== 'base64')
        throw new SolanaRpcError('getTransaction: no transaction bytes in the answer');
      const err = rec(tx['meta'])['err'];
      const slot = tx['slot'];
      const blockTime = tx['blockTime'];
      return {
        wire: new Uint8Array(Buffer.from(data, 'base64')),
        slot: typeof slot === 'number' ? slot : undefined,
        blockTime: typeof blockTime === 'number' ? blockTime : undefined,
        err: err === null || err === undefined ? undefined : JSON.stringify(err),
      };
    },
    getSignatureStatus: async (signature) => {
      const [status] = list(rec(await call('getSignatureStatuses', [[signature]]))['value']);
      if (status === null || status === undefined) return undefined;
      const s = rec(status);
      const level = s['confirmationStatus'];
      const err = s['err'];
      return {
        confirmed: level === 'confirmed' || level === 'finalized',
        ...(err === null || err === undefined ? {} : { error: JSON.stringify(err) }),
      };
    },
  };
}
