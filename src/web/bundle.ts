// The browser bundle: esbuild, with node:crypto, node:path and node:fs/promises replaced by the shims in
// src/web/shims, and the demo set written next to it as fixtures.json. Used by scripts/build-web.ts and the tests.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { build } from 'esbuild';

import { DEMO_FIXTURES, loadDemoFixtures } from '../runtime.js';

const SHIMS = join(import.meta.dirname, 'shims');

export const BROWSER_ALIASES: Readonly<Record<string, string>> = {
  'node:crypto': join(SHIMS, 'crypto.ts'),
  'node:path': join(SHIMS, 'path.ts'),
  'node:fs/promises': join(SHIMS, 'fs.ts'),
};

/** Bundle one entry for the browser into `outfile`. */
export async function bundle(entry: string, outfile: string): Promise<void> {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    alias: { ...BROWSER_ALIASES },
    // the default fixture folder is a path on disk; the page reads fixtures.json instead
    define: { 'import.meta.dirname': '"."' },
    legalComments: 'none',
    logLevel: 'warning',
  });
}

/** The page's script and its demo set, into `dir` (web/ by default). */
export async function buildWeb(dir: string): Promise<void> {
  await bundle(join(import.meta.dirname, 'browser', 'client.ts'), join(dir, 'app.js'));
  await writeFile(join(dir, 'fixtures.json'), JSON.stringify(await loadDemoFixtures(DEMO_FIXTURES)));
}
