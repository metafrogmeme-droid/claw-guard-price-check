// Which Coingecko API a run uses, read from the environment. The free Demo API is the default: a Demo key in
// COINGECKO_DEMO_API_KEY goes to api.coingecko.com in the x-cg-demo-api-key header, onchain requests included.
// The Pro API is used only when COINGECKO_API_PLAN is pro, with the key of COINGECKO_PRO_API_KEY.
// COINGECKO_API_KEY, the one name of earlier versions, still works for either plan. A key of one plan is never
// sent to the root of the other. Every key here is a stand-in made at run time; no network.
import { describe, expect, it } from 'vitest';

import { coingeckoClient, coingeckoConfig, type CoingeckoConfig } from '../src/coingecko/client.js';
import { GECKOTERMINAL_ROOT, rwaPath, tokenInfoPath } from '../src/coingecko/requests.js';
import { CoingeckoError } from '../src/coingecko/types.js';
import { liveRuntime } from '../src/runtime.js';
import { COINGECKO_CREDIT } from '../src/sourced.js';

const DEMO_ROOT = 'https://api.coingecko.com/api/v3';
const PRO_ROOT = 'https://pro-api.coingecko.com/api/v3';
const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB';

/** Stand-in keys that say which variable they sit in. */
const standIn = (what: string): string => ['stand', 'in', what, 'value'].join('-');
const DEMO_KEY = standIn('demo');
const PRO_KEY = standIn('pro');
const SHARED_KEY = standIn('shared');
const ALL_KEYS = {
  COINGECKO_DEMO_API_KEY: DEMO_KEY,
  COINGECKO_PRO_API_KEY: PRO_KEY,
  COINGECKO_API_KEY: SHARED_KEY,
};

const INFO = {
  data: {
    id: `solana_${TSLAX}`,
    type: 'token',
    attributes: { address: TSLAX, symbol: 'TSLAx', name: 'Tesla xStock', mint_authority: 'yes' },
  },
};

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
}

/** A fetch that answers every request with the same body (or status) and records what was sent. */
function recorder(status = 200, body: unknown = INFO) {
  const sent: Sent[] = [];
  const fetchFn = (url: string, init: RequestInit): Promise<Response> => {
    sent.push({
      url,
      method: init.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init.headers).entries()),
    });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { sent, fetchFn };
}

/** One onchain request and one request to the main root, as this config sends them. */
async function requests(config: CoingeckoConfig): Promise<Sent[]> {
  const api = recorder();
  const client = coingeckoClient({ config, fetchFn: api.fetchFn, sleep: () => Promise.resolve() });
  await client.tokenInfo('solana', TSLAX);
  // the body is not a stock: the request is what counts here
  await client.rwa('tesla-xstock').catch(() => undefined);
  return api.sent;
}

describe('the Demo API is the default', () => {
  it('COINGECKO_DEMO_API_KEY with no plan: the Demo root and header, onchain data from the same root', () => {
    for (const plan of [undefined, '', 'demo', ' Demo ']) {
      expect(coingeckoConfig({ COINGECKO_DEMO_API_KEY: ` ${DEMO_KEY} `, COINGECKO_API_PLAN: plan })).toEqual({
        plan: 'demo',
        key: DEMO_KEY,
        keyEnv: 'COINGECKO_DEMO_API_KEY',
        root: DEMO_ROOT,
        keyHeader: 'x-cg-demo-api-key',
        callsPerMinute: 90,
        onchain: { provider: 'coingecko', root: DEMO_ROOT, callsPerMinute: 90 },
        backoff: false,
      });
    }
  });

  it('sends read-only GETs to api.coingecko.com with the key in x-cg-demo-api-key only, credited to Coingecko', async () => {
    const config = coingeckoConfig({ COINGECKO_DEMO_API_KEY: DEMO_KEY });
    const api = recorder();
    const got = await coingeckoClient({ config, fetchFn: api.fetchFn }).tokenInfo('solana', TSLAX);
    expect(got.provenance).toMatchObject({ provider: 'coingecko', endpoint: tokenInfoPath('solana', TSLAX) });
    expect(got.credit).toEqual(COINGECKO_CREDIT);
    expect(got.credit?.text).toBe('Powered by Coingecko API');
    expect(api.sent).toEqual([
      {
        url: `${DEMO_ROOT}/onchain/networks/solana/tokens/${TSLAX}/info`,
        method: 'GET',
        headers: { accept: 'application/json', 'x-cg-demo-api-key': DEMO_KEY },
      },
    ]);
    const all = await requests(config);
    expect(all.map((r) => r.url)).toEqual([
      `${DEMO_ROOT}${tokenInfoPath('solana', TSLAX)}`,
      `${DEMO_ROOT}${rwaPath('tesla-xstock')}`,
    ]);
    for (const r of all) expect(r.url).not.toContain(DEMO_KEY);
  });
});

describe('the Pro API is optional and explicit', () => {
  it('COINGECKO_API_PLAN=pro with COINGECKO_PRO_API_KEY: the Pro root and header', async () => {
    const config = coingeckoConfig({ COINGECKO_API_PLAN: 'pro', COINGECKO_PRO_API_KEY: PRO_KEY });
    expect(config).toEqual({
      plan: 'pro',
      key: PRO_KEY,
      keyEnv: 'COINGECKO_PRO_API_KEY',
      root: PRO_ROOT,
      keyHeader: 'x-cg-pro-api-key',
      callsPerMinute: 450,
      onchain: { provider: 'coingecko', root: PRO_ROOT, callsPerMinute: 450 },
      backoff: false,
    });
    expect(await requests(config)).toEqual([
      {
        url: `${PRO_ROOT}${tokenInfoPath('solana', TSLAX)}`,
        method: 'GET',
        headers: { accept: 'application/json', 'x-cg-pro-api-key': PRO_KEY },
      },
      {
        url: `${PRO_ROOT}${rwaPath('tesla-xstock')}`,
        method: 'GET',
        headers: { accept: 'application/json', 'x-cg-pro-api-key': PRO_KEY },
      },
    ]);
  });

  it('COINGECKO_API_PLAN=pro without a pro key is an error that names the variables, never a value', () => {
    for (const env of [
      { COINGECKO_API_PLAN: 'pro' },
      { COINGECKO_API_PLAN: 'PRO', COINGECKO_PRO_API_KEY: '  ', COINGECKO_API_KEY: '' },
      // a Demo key is no pro key
      { COINGECKO_API_PLAN: 'pro', COINGECKO_DEMO_API_KEY: DEMO_KEY },
    ]) {
      let message = '';
      try {
        coingeckoConfig(env);
      } catch (e) {
        message = e instanceof Error ? e.message : String(e);
      }
      expect(message, JSON.stringify(Object.keys(env))).toBe(
        'COINGECKO_API_PLAN is pro, but no pro key is set: put the key in COINGECKO_PRO_API_KEY, or leave COINGECKO_API_PLAN empty to use the Demo API',
      );
      expect(message).not.toContain(DEMO_KEY);
    }
    expect(() => liveRuntime({ COINGECKO_API_PLAN: 'pro' })).toThrow(/COINGECKO_PRO_API_KEY/);
  });

  it('a plan other than demo, pro or empty is refused without quoting it', () => {
    const pasted = standIn('pasted');
    expect(() => coingeckoConfig({ COINGECKO_API_PLAN: pasted, ...ALL_KEYS })).toThrow(
      'COINGECKO_API_PLAN must be demo, pro or empty (empty means demo).',
    );
  });
});

describe('a key goes only to the root of its own plan', () => {
  it('plan pro: the pro key to the Pro root; the Demo key is not sent anywhere', async () => {
    const config = coingeckoConfig({ ...ALL_KEYS, COINGECKO_API_PLAN: 'pro' });
    expect(config).toMatchObject({ plan: 'pro', key: PRO_KEY, keyEnv: 'COINGECKO_PRO_API_KEY' });
    const sent = await requests(config);
    expect(sent).toHaveLength(2);
    for (const r of sent) {
      expect(r.url.startsWith(`${PRO_ROOT}/`)).toBe(true);
      expect(r.headers).toEqual({ accept: 'application/json', 'x-cg-pro-api-key': PRO_KEY });
      expect(JSON.stringify(r)).not.toContain(DEMO_KEY);
      expect(JSON.stringify(r)).not.toContain(SHARED_KEY);
    }
  });

  it('plan demo or none: the Demo key to the Demo root; the pro key is not sent anywhere', async () => {
    for (const plan of [undefined, 'demo']) {
      const config = coingeckoConfig({ ...ALL_KEYS, COINGECKO_API_PLAN: plan });
      expect(config).toMatchObject({ plan: 'demo', key: DEMO_KEY, keyEnv: 'COINGECKO_DEMO_API_KEY' });
      const sent = await requests(config);
      expect(sent).toHaveLength(2);
      for (const r of sent) {
        expect(r.url.startsWith(`${DEMO_ROOT}/`)).toBe(true);
        expect(r.headers).toEqual({ accept: 'application/json', 'x-cg-demo-api-key': DEMO_KEY });
        expect(JSON.stringify(r)).not.toContain(PRO_KEY);
        expect(JSON.stringify(r)).not.toContain(SHARED_KEY);
      }
    }
  });

  it('a pro key alone, without COINGECKO_API_PLAN=pro, is not used: the run is keyless', async () => {
    const config = coingeckoConfig({ COINGECKO_PRO_API_KEY: PRO_KEY });
    expect(config).toMatchObject({ plan: 'public', key: undefined, keyEnv: undefined, backoff: true });
    const sent = await requests(config);
    expect(sent.map((r) => r.url)).toEqual([
      `${GECKOTERMINAL_ROOT}/networks/solana/tokens/${TSLAX}/info`,
      `${DEMO_ROOT}${rwaPath('tesla-xstock')}`,
    ]);
    for (const r of sent) {
      expect(r.headers).toEqual({ accept: 'application/json' });
      expect(JSON.stringify(r)).not.toContain(PRO_KEY);
    }
  });
});

describe('COINGECKO_API_KEY still works', () => {
  it('alone it is a Demo key; with COINGECKO_API_PLAN=pro it is a pro key', async () => {
    const demo = coingeckoConfig({ COINGECKO_API_KEY: SHARED_KEY });
    expect(demo).toMatchObject({
      plan: 'demo',
      key: SHARED_KEY,
      keyEnv: 'COINGECKO_API_KEY',
      root: DEMO_ROOT,
      keyHeader: 'x-cg-demo-api-key',
    });
    expect((await requests(demo))[0]).toEqual({
      url: `${DEMO_ROOT}${tokenInfoPath('solana', TSLAX)}`,
      method: 'GET',
      headers: { accept: 'application/json', 'x-cg-demo-api-key': SHARED_KEY },
    });
    const pro = coingeckoConfig({ COINGECKO_API_KEY: SHARED_KEY, COINGECKO_API_PLAN: 'pro' });
    expect(pro).toMatchObject({
      plan: 'pro',
      key: SHARED_KEY,
      keyEnv: 'COINGECKO_API_KEY',
      root: PRO_ROOT,
      keyHeader: 'x-cg-pro-api-key',
    });
    expect((await requests(pro))[0]?.headers).toEqual({
      accept: 'application/json',
      'x-cg-pro-api-key': SHARED_KEY,
    });
  });

  it('the name of the plan wins over it; an empty one falls back to it', () => {
    expect(coingeckoConfig({ COINGECKO_API_KEY: SHARED_KEY, COINGECKO_DEMO_API_KEY: DEMO_KEY }).key).toBe(
      DEMO_KEY,
    );
    expect(
      coingeckoConfig({
        COINGECKO_API_KEY: SHARED_KEY,
        COINGECKO_PRO_API_KEY: PRO_KEY,
        COINGECKO_API_PLAN: 'pro',
      }).key,
    ).toBe(PRO_KEY);
    expect(coingeckoConfig({ COINGECKO_API_KEY: SHARED_KEY, COINGECKO_DEMO_API_KEY: ' ' })).toMatchObject({
      key: SHARED_KEY,
      keyEnv: 'COINGECKO_API_KEY',
    });
    expect(
      coingeckoConfig({
        COINGECKO_API_KEY: SHARED_KEY,
        COINGECKO_PRO_API_KEY: '',
        COINGECKO_API_PLAN: 'pro',
      }),
    ).toMatchObject({ plan: 'pro', key: SHARED_KEY, keyEnv: 'COINGECKO_API_KEY' });
  });
});

describe('a key the API does not accept', () => {
  it('names the variable the key came from, and never the key', async () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ COINGECKO_DEMO_API_KEY: DEMO_KEY }, /check COINGECKO_DEMO_API_KEY$/],
      [{ COINGECKO_API_KEY: SHARED_KEY }, /check COINGECKO_API_KEY$/],
      [{ COINGECKO_PRO_API_KEY: PRO_KEY, COINGECKO_API_PLAN: 'pro' }, /check COINGECKO_PRO_API_KEY$/],
    ];
    for (const [env, words] of cases) {
      for (const body of [{}, { status: { error_code: 10002, error_message: 'x' } }]) {
        const api = recorder(401, body);
        const error = await coingeckoClient({ config: coingeckoConfig(env), fetchFn: api.fetchFn })
          .tokenInfo('solana', TSLAX)
          .then(
            () => undefined,
            (e: unknown) => e,
          );
        expect(error).toBeInstanceOf(CoingeckoError);
        const message = (error as Error).message;
        expect(message).toMatch(words);
        for (const key of [DEMO_KEY, PRO_KEY, SHARED_KEY]) expect(message).not.toContain(key);
      }
    }
  });

  it('says which variable a key of the other plan belongs in', async () => {
    const cases: [number, string][] = [
      [
        10010,
        'the key belongs to a paid plan; put it in COINGECKO_PRO_API_KEY and set COINGECKO_API_PLAN to pro',
      ],
      [
        10011,
        'the key is a Demo key; put it in COINGECKO_DEMO_API_KEY and set COINGECKO_API_PLAN to demo, or leave it empty',
      ],
    ];
    for (const [code, words] of cases) {
      const api = recorder(401, { status: { error_code: code, error_message: 'x' } });
      await expect(
        coingeckoClient({
          config: coingeckoConfig({ COINGECKO_DEMO_API_KEY: DEMO_KEY }),
          fetchFn: api.fetchFn,
        }).tokenInfo('solana', TSLAX),
      ).rejects.toThrow(words);
    }
  });
});

describe('what a live run says about its Coingecko plan', () => {
  const PYTH = { PYTH_API_KEY: standIn('pyth') };

  it('says Demo API or Pro API and the variable the key came from, never the key', () => {
    const cases: [Record<string, string>, string][] = [
      [{ COINGECKO_DEMO_API_KEY: DEMO_KEY }, 'Coingecko: Demo API, with the key in COINGECKO_DEMO_API_KEY'],
      [{ COINGECKO_API_KEY: SHARED_KEY }, 'Coingecko: Demo API, with the key in COINGECKO_API_KEY'],
      [
        { COINGECKO_PRO_API_KEY: PRO_KEY, COINGECKO_API_PLAN: 'pro' },
        'Coingecko: Pro API, with the key in COINGECKO_PRO_API_KEY',
      ],
      [
        { COINGECKO_API_KEY: SHARED_KEY, COINGECKO_API_PLAN: 'pro' },
        'Coingecko: Pro API, with the key in COINGECKO_API_KEY',
      ],
    ];
    for (const [env, note] of cases) {
      const notes = liveRuntime({ ...env, ...PYTH }).notes;
      expect(notes).toEqual([note]);
      for (const key of [DEMO_KEY, PRO_KEY, SHARED_KEY]) expect(notes.join('\n')).not.toContain(key);
    }
  });

  it('keyless: names the Demo key variable; a pro key left unused is said, by name only', () => {
    expect(liveRuntime(PYTH).notes).toEqual([
      'Coingecko: no key (COINGECKO_DEMO_API_KEY is empty), so the keyless public API with backoff, and onchain data from GeckoTerminal',
    ]);
    const unused = liveRuntime({ ...PYTH, COINGECKO_PRO_API_KEY: PRO_KEY }).notes;
    expect(unused).toEqual([
      'Coingecko: no key (COINGECKO_DEMO_API_KEY is empty), so the keyless public API with backoff, and onchain data from GeckoTerminal',
      'Coingecko: COINGECKO_PRO_API_KEY is set but not used, because COINGECKO_API_PLAN is not pro',
    ]);
    expect(unused.join('\n')).not.toContain(PRO_KEY);
    // a pro key next to a Demo key, with no plan named: the Demo API, and the same word about the pro key
    expect(liveRuntime({ ...PYTH, ...ALL_KEYS }).notes).toEqual([
      'Coingecko: Demo API, with the key in COINGECKO_DEMO_API_KEY',
      'Coingecko: COINGECKO_PRO_API_KEY is set but not used, because COINGECKO_API_PLAN is not pro',
    ]);
  });
});
