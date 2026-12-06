// Canonical JSON: one text for one value, so a hash over it is stable. Object keys are sorted, there is no
// whitespace, bigints are written as decimal strings, undefined fields are left out, and NaN or an infinity
// is refused (JSON has no spelling for them that would survive a round trip).

/**
 * Throws on a value with no canonical form: NaN, an infinity, undefined outside an object field, a function, a
 * symbol, a cycle, or anything that is not plain data (a Date, a Map, a class instance).
 */
export function canonicalJson(_value: unknown): string {
  throw new Error('not implemented');
}

/** sha256 of the UTF-8 text, as 64 lowercase hex characters. */
export function sha256Hex(_text: string): string {
  throw new Error('not implemented');
}
