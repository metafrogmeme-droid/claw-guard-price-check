// Devnet only. The Memo program id is the same on devnet and mainnet, so the genesis hash the RPC answers with
// is the only thing that tells the clusters apart. The URL proves nothing and is never looked at.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// test/solana-network.test.ts at 41326122 (the genesis and URL cases; the perps venue cases are left out).
// See PROVENANCE.md.
import { describe, expect, it } from 'vitest';

import {
  assertDevnetGenesis,
  DEVNET_GENESIS_HASH,
  MAINNET_GENESIS_HASH,
  requireDevnet,
  SolanaNetworkError,
  TESTNET_GENESIS_HASH,
} from '../src/chain/solana/network.js';
import { httpRpc } from '../src/chain/solana/rpc.js';
import { b58, key } from './fixtures/solana/wire.js';

describe('genesis hash', () => {
  it('pins the three hashes (checked against public nodes on 6 Dec 2026)', () => {
    expect(DEVNET_GENESIS_HASH).toBe('EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
    expect(MAINNET_GENESIS_HASH).toBe('5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
    expect(TESTNET_GENESIS_HASH).toBe('4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY');
  });

  it('lets devnet through', () => {
    expect(() => {
      assertDevnetGenesis('EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG');
    }).not.toThrow();
  });

  it('refuses mainnet and testnet by name', () => {
    expect(() => {
      assertDevnetGenesis(MAINNET_GENESIS_HASH);
    }).toThrow(SolanaNetworkError);
    expect(() => {
      assertDevnetGenesis(MAINNET_GENESIS_HASH);
    }).toThrow(/mainnet/);
    expect(() => {
      assertDevnetGenesis(TESTNET_GENESIS_HASH);
    }).toThrow(/Solana testnet/);
  });

  it.each([
    ['a local validator', b58(key('localnet'))],
    ['an empty answer', ''],
    ['devnet in other letter case', 'etwtrabzayq6imfeykouru166vu2xqa1wcawoxpkrzbg'],
    ['devnet with a space', ' EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'],
    ['no answer', undefined],
    ['a number', 5],
  ])('refuses %s', (_name, hash) => {
    expect(() => {
      assertDevnetGenesis(hash);
    }).toThrow(/not on Solana devnet/);
  });
});

/** A JSON-RPC endpoint that answers getGenesisHash with `genesis` and counts every other method. */
function endpoint(genesis: string) {
  const methods: string[] = [];
  const urls: string[] = [];
  const fetchFn = (url: string, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      id: number;
      method: string;
    };
    methods.push(body.method);
    urls.push(url);
    return Promise.resolve(
      new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: genesis }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { methods, urls, fetchFn };
}

describe('the URL is ignored', () => {
  it('refuses a URL that says devnet when the node answers with the mainnet genesis hash', async () => {
    const e = endpoint(MAINNET_GENESIS_HASH);
    await expect(requireDevnet(httpRpc('https://api.devnet.solana.com', e.fetchFn))).rejects.toThrow(
      /mainnet/,
    );
    expect(e.methods).toEqual(['getGenesisHash']);
  });

  it('accepts any URL when the node answers with the devnet genesis hash', async () => {
    const e = endpoint(DEVNET_GENESIS_HASH);
    await expect(
      requireDevnet(httpRpc('https://rpc.example/mainnet-beta', e.fetchFn)),
    ).resolves.toBeUndefined();
    expect(e.urls).toEqual(['https://rpc.example/mainnet-beta']);
  });

  it('refuses an unknown cluster and a node that does not answer', async () => {
    await expect(
      requireDevnet(httpRpc('https://api.devnet.solana.com', endpoint(b58(key('x'))).fetchFn)),
    ).rejects.toThrow(/devnet/);
    const down = (): Promise<Response> => Promise.reject(new Error('connect refused'));
    await expect(requireDevnet(httpRpc('https://api.devnet.solana.com', down))).rejects.toThrow(
      /connect refused/,
    );
  });
});
