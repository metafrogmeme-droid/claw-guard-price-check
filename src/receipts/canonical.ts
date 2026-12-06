// Canonical JSON: one text for one value, so a hash over it is stable. Object keys are sorted, there is no
// whitespace, bigints are written as decimal strings, undefined fields are left out, and NaN or an infinity
// is refused (JSON has no spelling for them that would survive a round trip).
//
// Adapted from claw-guard-perps-public (MIT, Copyright (c) 2026 Patrick Baur (RUNECLAW)), canonicalJson in
// src/gate/policy.ts at 41326122: non-finite numbers, cycles and values that are not plain data are refused
// instead of written as null or as their fields. See PROVENANCE.md.
import { createHash } from 'node:crypto';

/**
 * Throws on a value with no canonical form: NaN, an infinity, undefined outside an object field, a function, a
 * symbol, a cycle, or anything that is not plain data (a Date, a Map, a class instance).
 */
export function canonicalJson(value: unknown): string {
  return write(value, new Set());
}

/** `open` holds the objects being written around this one, to find a cycle. */
function write(value: unknown, open: Set<object>): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError(`canonical JSON has no form for the number ${value}`);
      return JSON.stringify(value);
    case 'bigint':
      return JSON.stringify(value.toString());
    case 'object':
      return value === null ? 'null' : container(value, open);
    case 'undefined':
    case 'function':
    case 'symbol':
      throw new TypeError(`canonical JSON has no form for a value of type ${typeof value}`);
  }
}

function container(value: object, open: Set<object>): string {
  if (open.has(value)) throw new TypeError('canonical JSON has no form for a cycle');
  open.add(value);
  try {
    if (Array.isArray(value)) {
      const items = Array.from(value as unknown[], (item) => {
        if (item === undefined) throw new TypeError('canonical JSON has no form for undefined in a list');
        return write(item, open);
      });
      return `[${items.join(',')}]`;
    }
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError('canonical JSON takes plain data only: objects, lists, text, numbers and bigints');
    }
    const fields = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${write(v, open)}`);
    return `{${fields.join(',')}}`;
  } finally {
    open.delete(value);
  }
}

/** sha256 of the UTF-8 text, as 64 lowercase hex characters. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
