// Tests for scripts/license-check.mjs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declaredLicense, findProblems, installedPackages, isDenied } from './license-check.mjs';

describe('isDenied', () => {
  it.each([
    'GPL-3.0-only',
    'GPL-2.0',
    'AGPL-3.0-or-later',
    'LGPL-2.1',
    'lgpl-3.0',
    'MIT AND LGPL-2.1',
    '(GPL-2.0 OR AGPL-3.0)',
    'GPLv2',
    'LGPLv3+',
  ])('refuses %s', (expression) => {
    expect(isDenied(expression)).toBe(true);
  });

  it.each([
    'MIT',
    'Apache-2.0',
    'ISC',
    'BSD-3-Clause',
    '0BSD',
    'BlueOak-1.0.0',
    'MPL-2.0',
    '(MIT OR GPL-3.0)',
    'GPL-2.0 OR MIT',
    'MIT AND Apache-2.0',
    'BUSL-1.1',
  ])('lets %s through', (expression) => {
    expect(isDenied(expression)).toBe(false);
  });
});

describe('declaredLicense', () => {
  it('reads the usual string field', () => {
    expect(declaredLicense({ license: ' MIT ' })).toBe('MIT');
  });

  it('reads the legacy object and array forms', () => {
    expect(declaredLicense({ license: { type: 'ISC' } })).toBe('ISC');
    expect(declaredLicense({ licenses: [{ type: 'MIT' }, 'Apache-2.0'] })).toBe('MIT OR Apache-2.0');
  });

  it('is undefined when nothing is declared', () => {
    expect(declaredLicense({})).toBeUndefined();
    expect(declaredLicense({ license: '' })).toBeUndefined();
    expect(declaredLicense({ licenses: [] })).toBeUndefined();
    expect(declaredLicense(null)).toBeUndefined();
  });
});

describe('findProblems', () => {
  it('reports GPL-family licences and missing licences, and nothing else', () => {
    expect(
      findProblems([
        { name: 'fine', version: '1.0.0', license: 'MIT' },
        { name: 'choice', version: '1.0.0', license: '(MIT OR GPL-3.0)' },
        { name: 'copyleft', version: '2.0.0', license: 'LGPL-3.0' },
        { name: 'silent', version: '0.1.0', license: undefined },
      ]),
    ).toEqual([
      { name: 'copyleft', version: '2.0.0', problem: 'licence LGPL-3.0' },
      { name: 'silent', version: '0.1.0', problem: 'declares no licence' },
    ]);
  });
});

describe('installedPackages', () => {
  let dir = '';
  /**
   * @param {string} storeEntry
   * @param {string} name
   * @param {Record<string, unknown>} manifest
   */
  const put = (storeEntry, name, manifest) => {
    const at = join(dir, storeEntry, 'node_modules', name);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'package.json'), JSON.stringify(manifest));
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'license-check-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('lists plain and scoped packages once each, sorted, and skips what it cannot read', () => {
    put('b@2.0.0', 'b', { name: 'b', version: '2.0.0', license: 'ISC' });
    put('b@2.0.0', 'a', { name: 'a', version: '1.0.0', license: 'MIT' });
    put('a@1.0.0', 'a', { name: 'a', version: '1.0.0', license: 'MIT' });
    put('@scope+c@3.0.0', '@scope/c', { name: '@scope/c', version: '3.0.0', license: 'GPL-3.0' });
    put('nameless@1.0.0', 'nameless', { version: '1.0.0' });
    mkdirSync(join(dir, 'broken@1.0.0', 'node_modules', 'broken'), { recursive: true });
    writeFileSync(join(dir, 'broken@1.0.0', 'node_modules', 'broken', 'package.json'), '{not json');
    mkdirSync(join(dir, 'empty@1.0.0', 'node_modules', 'no-manifest'), { recursive: true });
    mkdirSync(join(dir, 'no-modules@1.0.0'), { recursive: true });
    mkdirSync(join(dir, 'b@2.0.0', 'node_modules', '.bin'), { recursive: true });
    writeFileSync(join(dir, 'lock.yaml'), '');

    expect(installedPackages(dir)).toEqual([
      { name: '@scope/c', version: '3.0.0', license: 'GPL-3.0' },
      { name: 'a', version: '1.0.0', license: 'MIT' },
      { name: 'b', version: '2.0.0', license: 'ISC' },
    ]);
  });
});
