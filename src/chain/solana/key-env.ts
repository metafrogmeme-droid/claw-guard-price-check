// The anchor key comes from one env var only, SOLANA_ANCHOR_SECRET_KEY, and is a throwaway devnet key. It is
// never read from a file in the repository, never logged, and an error about it never quotes it.
import type { AnchorSigner } from './signer.js';

export const ANCHOR_KEY_ENV = 'SOLANA_ANCHOR_SECRET_KEY';

/**
 * A signer from the text of a secret key: a JSON array of 64 byte values (a Solana keypair file's content) or
 * the same 64 bytes in base58. The public half must match the seed.
 */
export function signerFromSecretText(_text: string): AnchorSigner {
  throw new Error('not implemented');
}

/** The anchor signer from SOLANA_ANCHOR_SECRET_KEY. Throws, without quoting the value, when unset or malformed. */
export function anchorSignerFromEnv(_env: Readonly<Record<string, string | undefined>>): AnchorSigner {
  throw new Error('not implemented');
}
