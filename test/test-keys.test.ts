// CI rule: no real key in tests (Q2). test-setup/stub-keys.ts runs before every test file and puts a stub in
// place of each key the project reads from the environment, so a real key exported in the shell that runs the
// tests (the Coingecko key, once the team has it) never reaches a test. A test that needs a key passes a stub.
import { describe, expect, it } from 'vitest';

import { STUB_KEYS } from '../test-setup/stub-keys.js';

describe('keys in tests', () => {
  it('are stubs for every key the project reads, whatever the shell holds', () => {
    expect(Object.keys(STUB_KEYS).sort()).toEqual([
      'COINGECKO_API_KEY',
      'COINGECKO_DEMO_API_KEY',
      'COINGECKO_PRO_API_KEY',
      'JUPITER_API_KEY',
      'PYTH_API_KEY',
      'SOLANA_ANCHOR_SECRET_KEY',
    ]);
    for (const [name, stub] of Object.entries(STUB_KEYS)) expect(process.env[name], name).toBe(stub);
  });

  it('say they are stubs, and look like no real Coingecko key', () => {
    for (const stub of Object.values(STUB_KEYS)) {
      expect(stub).toMatch(/^stub-/);
      // the gitleaks rule for a Coingecko key, in .gitleaks.toml
      expect(stub).not.toMatch(/\bCG-[A-Za-z0-9]{20,}\b/);
    }
  });
});
