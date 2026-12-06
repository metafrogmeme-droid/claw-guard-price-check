// The anchor key comes from one env var only, SOLANA_ANCHOR_SECRET_KEY, and is a throwaway devnet key. It is
// never read from a file in the repository, never logged, and an error about it never quotes it.
import { errorText } from '../../http.js';
import { decodeBase58, encodeBase58 } from './base58.js';
import { signerFromKeypairJson, signerFromSeed, type AnchorSigner } from './signer.js';

export const ANCHOR_KEY_ENV = 'SOLANA_ANCHOR_SECRET_KEY';

/**
 * A signer from the text of a secret key: a JSON array of 64 byte values (a Solana keypair file's content) or
 * the same 64 bytes in base58. The public half must match the seed.
 */
export function signerFromSecretText(text: string): AnchorSigner {
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) return signerFromKeypairJson(trimmed);
  const bytes = decodeBase58(trimmed);
  if (bytes === undefined) throw new Error('the key is neither a JSON array nor base58 text');
  if (bytes.length !== 64) throw new Error('the key is not 64 bytes');
  const signer = signerFromSeed(bytes.subarray(0, 32));
  if (signer.address !== encodeBase58(bytes.subarray(32))) {
    throw new Error('the public half of the key does not match its seed');
  }
  return signer;
}

/** The anchor signer from SOLANA_ANCHOR_SECRET_KEY. Throws, without quoting the value, when unset or malformed. */
export function anchorSignerFromEnv(env: Readonly<Record<string, string | undefined>>): AnchorSigner {
  const value = env[ANCHOR_KEY_ENV];
  if (value === undefined || value.trim() === '') {
    throw new Error(
      `${ANCHOR_KEY_ENV} is not set. Put a throwaway devnet key in it, never one that holds funds (see .env.example).`,
    );
  }
  try {
    return signerFromSecretText(value);
  } catch (e) {
    // the inner messages, and so the cause, are fixed text: nothing of the value is in them
    throw new Error(
      `${ANCHOR_KEY_ENV} is not a Solana secret key: ${errorText(e)}. Expected a JSON array of 64 byte values, or the same 64 bytes in base58.`,
      { cause: e },
    );
  }
}
