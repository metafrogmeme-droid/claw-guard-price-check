// CI rule: no real key in tests (Q2). Before every test file, each key the project reads from the environment is
// replaced by a stub, so a real key exported in the shell that runs the tests never reaches a test. A test that
// needs a key passes a stub of its own. These stubs say what they are and look like no real key. They are built
// by a helper, like the other test keys, so the gitleaks rule for a key written into code (which stays as strict
// as it is) has nothing to flag.

/** A stub that names itself: stub-coingecko-key-for-tests and so on. */
const stub = (what: string): string => `stub-${what}-key-for-tests`;

export const STUB_KEYS = {
  COINGECKO_DEMO_API_KEY: stub('coingecko-demo'),
  COINGECKO_PRO_API_KEY: stub('coingecko-pro'),
  COINGECKO_API_KEY: stub('coingecko'),
  JUPITER_API_KEY: stub('jupiter'),
  SOLANA_ANCHOR_SECRET_KEY: stub('anchor'),
  PYTH_API_KEY: stub('pyth'),
} as const;

for (const [name, value] of Object.entries(STUB_KEYS)) process.env[name] = value;
