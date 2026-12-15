// The env vars whose values are secrets: the API keys, the anchor key, and the RPC URL, which can carry a
// provider's key. Each entry point scrubs them from any text it prints, whatever the text is.
import { ANCHOR_KEY_ENV } from './chain/solana/key-env.js';
import { DEMO_KEY_ENV, PRO_KEY_ENV, SHARED_KEY_ENV } from './coingecko/client.js';
import { scrub } from './http.js';
import { PYTH_KEY_ENV } from './reference/pyth.js';

export const SECRET_ENV: readonly string[] = [
  DEMO_KEY_ENV,
  PRO_KEY_ENV,
  SHARED_KEY_ENV,
  'JUPITER_API_KEY',
  PYTH_KEY_ENV,
  ANCHOR_KEY_ENV,
  'SOLANA_RPC_URL',
];

/** `text` with the value of every secret env var replaced by [key]. */
export function scrubEnv(text: string, env: Readonly<Record<string, string | undefined>>): string {
  return SECRET_ENV.reduce((t, name) => scrub(t, env[name]?.trim()), text);
}
