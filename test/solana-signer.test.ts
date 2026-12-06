// The ed25519 signer: keys are made in the test and never written anywhere.
//
// Ported from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)),
// test/solana-core.test.ts at 41326122 ("delegate signer"). See PROVENANCE.md.
import { generateKeyPairSync, verify } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { signerFromKeypairJson, signerFromSeed } from '../src/chain/solana/signer.js';
import { b58, key } from './fixtures/solana/wire.js';

function throwaway() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const seed = new Uint8Array(privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32));
  const pub = new Uint8Array(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32));
  return { seed, pub, publicKey };
}

describe('anchor signer', () => {
  it('derives the address from the seed and signs so that the public key verifies', () => {
    const { seed, pub, publicKey } = throwaway();
    const signer = signerFromSeed(seed);
    expect(signer.address).toBe(b58(pub));
    const message = key('some message');
    const signature = signer.sign(message);
    expect(signature).toHaveLength(64);
    expect(verify(null, message, publicKey, signature)).toBe(true);
    expect(() => signerFromSeed(new Uint8Array(31))).toThrow(/32 bytes/);
  });

  it('reads a keypair file (64 byte values) and refuses anything else without quoting it', () => {
    const { seed, pub } = throwaway();
    const file = JSON.stringify([...seed, ...pub]);
    expect(signerFromKeypairJson(file).address).toBe(b58(pub));
    const wrongPub = JSON.stringify([...seed, ...key('another public key')]);
    for (const bad of [
      'not json',
      '{}',
      '[1,2,3]',
      JSON.stringify([...seed, ...pub, 0]),
      JSON.stringify([...seed, ...pub].map((b, i) => (i === 3 ? 256 : b))),
      wrongPub,
    ]) {
      let message = '';
      try {
        signerFromKeypairJson(bad);
      } catch (e) {
        message = e instanceof Error ? e.message : String(e);
      }
      expect(message).toMatch(/^the keypair file/);
      expect(message).not.toContain(String(seed[0] ?? '') + ',' + String(seed[1] ?? ''));
    }
  });
});
