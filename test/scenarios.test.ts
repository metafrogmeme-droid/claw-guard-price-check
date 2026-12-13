// The demo scenarios: each one names a swap whose answers were recorded together, live, in fixtures/demo.
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadFixtures } from '../src/fixtures/envelope.js';
import { DEMO_SLIPPAGE_BPS, findScenario, SCENARIOS } from '../src/fixtures/scenarios.js';
import { knownToken, rawAmount } from '../src/tokens.js';

const DEMO = join(import.meta.dirname, '..', 'fixtures', 'demo');

describe('demo scenarios', () => {
  it('are found by token and size as typed, and only so', () => {
    for (const s of SCENARIOS) expect(findScenario(s.token, s.size)).toBe(s);
    expect(findScenario('solana', '499')).toBeUndefined();
    expect(findScenario('SOL', '500')).toBeUndefined();
    expect(new Set(SCENARIOS.map((s) => s.name)).size).toBe(SCENARIOS.length);
  });

  it('each has its Jupiter order recorded: USDC in, at the demo slippage, for the size in whole USDC', async () => {
    const orders = await loadFixtures(DEMO, 'jupiter');
    const usdc = knownToken('USDC');
    for (const s of SCENARIOS) {
      const amount = rawAmount(s.size, usdc?.decimals ?? 0).toString();
      const line = orders.find((f) => f._fixture.note.includes(`(scenario ${s.name})`))?._fixture.request;
      expect(line, s.name).toMatch(
        new RegExp(
          `^GET /swap/v2/order\\?inputMint=${usdc?.mint ?? ''}&outputMint=[1-9A-HJ-NP-Za-km-z]+&amount=${amount}&slippageBps=${String(DEMO_SLIPPAGE_BPS)}$`,
        ),
      );
    }
  });
});
