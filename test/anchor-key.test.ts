// The anchor key: from one env var only, as a JSON array of 64 byte values or the same bytes in base58, and
// never quoted in an error. Keys are made in the test and never written anywhere.
import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { encodeBase58 } from '../src/chain/solana/base58.js';
import { ANCHOR_KEY_ENV, anchorSignerFromEnv, signerFromSecretText } from '../src/chain/solana/key-env.js';
import { b58, key } from './fixtures/solana/wire.js';

function throwaway(): { seed: Uint8Array; pub: Uint8Array } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    seed: new Uint8Array(privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32)),
    pub: new Uint8Array(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)),
  };
}

/** The message of what `fn` throws, or '' when it does not throw. */
function thrown(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return e instanceof Error ? e.message : 'a throw that is not an Error';
  }
  return '';
}

describe('anchor key from the env var', () => {
  it('is read from SOLANA_ANCHOR_SECRET_KEY', () => {
    expect(ANCHOR_KEY_ENV).toBe('SOLANA_ANCHOR_SECRET_KEY');
  });

  it('takes a JSON array of 64 byte values or the same 64 bytes in base58', () => {
    const { seed, pub } = throwaway();
    const json = JSON.stringify([...seed, ...pub]);
    const text = encodeBase58(Uint8Array.from([...seed, ...pub]));
    expect(signerFromSecretText(json).address).toBe(b58(pub));
    expect(signerFromSecretText(text).address).toBe(b58(pub));
    expect(signerFromSecretText(` ${text}\n`).address).toBe(b58(pub));
    expect(anchorSignerFromEnv({ [ANCHOR_KEY_ENV]: json }).address).toBe(b58(pub));
    expect(anchorSignerFromEnv({ [ANCHOR_KEY_ENV]: text }).sign(key('message'))).toHaveLength(64);
  });

  it('refuses anything else and never quotes the value', () => {
    const { seed, pub } = throwaway();
    const bad = [
      encodeBase58(Uint8Array.from([...seed, ...key('another public key')])),
      encodeBase58(seed),
      encodeBase58(Uint8Array.from([...seed, ...pub, 1])),
      JSON.stringify([...seed, ...key('another public key')]),
      JSON.stringify([...seed]),
      `${encodeBase58(Uint8Array.from([...seed, ...pub]))}0`,
    ];
    for (const value of bad) {
      const message = thrown(() => anchorSignerFromEnv({ [ANCHOR_KEY_ENV]: value }));
      expect(message).toMatch(/SOLANA_ANCHOR_SECRET_KEY/);
      expect(message).not.toContain(value.slice(0, 16));
      expect(message).not.toContain(encodeBase58(seed).slice(0, 16));
    }
    expect(() => signerFromSecretText('[]')).toThrow();
    expect(() => signerFromSecretText('not a key')).toThrow();
  });

  it('says when the variable is not set, and reads no other variable', () => {
    const { seed, pub } = throwaway();
    const json = JSON.stringify([...seed, ...pub]);
    for (const env of [{}, { [ANCHOR_KEY_ENV]: '' }, { [ANCHOR_KEY_ENV]: '  ' }, { SOLANA_KEYPAIR: json }]) {
      expect(() => anchorSignerFromEnv(env)).toThrow(/SOLANA_ANCHOR_SECRET_KEY is not set/);
    }
  });
});
