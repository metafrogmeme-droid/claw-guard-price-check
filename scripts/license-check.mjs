#!/usr/bin/env node
// license-check: fail if an installed package is under a GPL, AGPL or LGPL licence, or names no licence.
// Project rule: no GPL-family code, in the tree or in the dependencies.
//
// It reads the `license` field of every package pnpm installed (node_modules/.pnpm/*/node_modules/**).
// An SPDX choice ("MIT OR GPL-2.0") passes when one side is free of the family; a conjunction
// ("MIT AND LGPL-2.1") does not. This is a guard, not legal advice: it trusts what packages declare.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// No word boundary after the name: old packages write "GPLv2" or "LGPLv3+".
const FAMILY = /\b[AL]?GPL/i;

/**
 * The licence a package.json declares, as one SPDX-like string. Undefined when it declares none.
 * @param {unknown} pkg
 * @returns {string | undefined}
 */
export function declaredLicense(pkg) {
  if (pkg === null || typeof pkg !== 'object') return undefined;
  const p = /** @type {Record<string, unknown>} */ (pkg);
  const one = p['license'];
  if (typeof one === 'string' && one.trim() !== '') return one.trim();
  if (one !== null && typeof one === 'object') {
    const type = /** @type {Record<string, unknown>} */ (one)['type'];
    if (typeof type === 'string' && type.trim() !== '') return type.trim();
  }
  const many = p['licenses'];
  if (Array.isArray(many)) {
    const types = many
      .map((l) =>
        l !== null && typeof l === 'object' ? /** @type {Record<string, unknown>} */ (l)['type'] : l,
      )
      .filter((t) => typeof t === 'string' && t.trim() !== '');
    if (types.length > 0) return types.join(' OR ');
  }
  return undefined;
}

/**
 * True when the expression can only be used under a GPL-family licence.
 * @param {string} expression
 * @returns {boolean}
 */
export function isDenied(expression) {
  const flat = expression.replace(/[()]/g, ' ');
  const choices = flat.split(/\s+OR\s+/i);
  return choices.every((choice) => choice.split(/\s+AND\s+/i).some((term) => FAMILY.test(term)));
}

/**
 * @param {{ name: string, version: string, license: string | undefined }[]} packages
 * @returns {{ name: string, version: string, problem: string }[]}
 */
export function findProblems(packages) {
  /** @type {{ name: string, version: string, problem: string }[]} */
  const problems = [];
  for (const p of packages) {
    if (p.license === undefined) {
      problems.push({ name: p.name, version: p.version, problem: 'declares no licence' });
    } else if (isDenied(p.license)) {
      problems.push({ name: p.name, version: p.version, problem: `licence ${p.license}` });
    }
  }
  return problems;
}

/**
 * Every package under a pnpm store directory, once per name and version.
 * @param {string} storeDir node_modules/.pnpm
 * @returns {{ name: string, version: string, license: string | undefined }[]}
 */
export function installedPackages(storeDir) {
  /** @type {Map<string, { name: string, version: string, license: string | undefined }>} */
  const found = new Map();
  /** @param {string} dir */
  const visit = (dir) => {
    const manifest = join(dir, 'package.json');
    if (!existsSync(manifest)) return;
    /** @type {unknown} */
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    } catch {
      return;
    }
    const p = /** @type {Record<string, unknown>} */ (pkg ?? {});
    const name = p['name'];
    const version = p['version'];
    if (typeof name !== 'string' || typeof version !== 'string') return;
    found.set(`${name}@${version}`, { name, version, license: declaredLicense(pkg) });
  };
  for (const entry of readdirSync(storeDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const modules = join(storeDir, entry.name, 'node_modules');
    if (!existsSync(modules)) continue;
    for (const dep of readdirSync(modules, { withFileTypes: true })) {
      if (dep.name.startsWith('.')) continue;
      const depDir = join(modules, dep.name);
      if (dep.name.startsWith('@')) {
        for (const scoped of readdirSync(depDir, { withFileTypes: true })) visit(join(depDir, scoped.name));
      } else {
        visit(depDir);
      }
    }
  }
  return [...found.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));
}

function main() {
  const store = join(process.cwd(), 'node_modules', '.pnpm');
  if (!existsSync(store)) {
    console.error('license-check: node_modules/.pnpm not found. Run `pnpm install` first.');
    process.exitCode = 2;
    return;
  }
  const packages = installedPackages(store);
  const problems = findProblems(packages);
  for (const p of problems) console.error(`${p.name}@${p.version}: ${p.problem}`);
  if (problems.length > 0) {
    console.error(`license-check: ${String(problems.length)} package(s) need a look.`);
    process.exitCode = 1;
  } else {
    console.log(
      `license-check: ${String(packages.length)} installed packages, none under a GPL-family licence.`,
    );
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
