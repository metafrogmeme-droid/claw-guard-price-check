// Every value the project reads as a secret is scrubbed from any text an entry point prints: the API keys, the
// anchor key, and the RPC URL, which can carry a provider's key.
import { describe, expect, it } from 'vitest';

import { SECRET_ENV, scrubEnv } from '../src/secrets.js';

describe('secrets in the environment', () => {
  it('are the API keys, the anchor key and the RPC URL', () => {
    expect([...SECRET_ENV].sort()).toEqual([
      'COINGECKO_API_KEY',
      'JUPITER_API_KEY',
      'PYTH_API_KEY',
      'SOLANA_ANCHOR_SECRET_KEY',
      'SOLANA_RPC_URL',
    ]);
  });

  it('are scrubbed from text, each wherever it occurs; unset or empty ones change nothing', () => {
    const k = ['a', 'b', 'c'].join('-');
    const url = 'https://devnet.example/?api-key=x1';
    const env = { COINGECKO_API_KEY: k, SOLANA_RPC_URL: ` ${url} `, JUPITER_API_KEY: '', OTHER: 'node' };
    expect(scrubEnv(`${k} and ${url}, ${k}; node`, env)).toBe('[key] and [key], [key]; node');
    expect(scrubEnv('nothing here', {})).toBe('nothing here');
  });
});
