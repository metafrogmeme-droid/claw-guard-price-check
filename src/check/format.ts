// How a check writes its figures: money and shares as exact decimals, times as given, and text from other
// services quoted and escaped, so a token symbol can never pass for one of the gate's own lines or hide
// characters a terminal or a page would act on.
import { toDecimal, type Ratio } from './decimal.js';

/** The most characters of third-party text a figure or a reason shows. */
const MAX_QUOTED = 64;
const MAX_PLACES = 64;

/**
 * Characters JSON.stringify leaves as they are that a terminal or a page may hide or act on: DEL and the C1
 * controls, invisible format characters, line and paragraph separators, and bidirectional controls.
 */
const HIDDEN = /[\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/g;

/** Third-party text in double quotes, escaped as JSON escapes it and hidden characters as \uXXXX, cut short. */
export function quoted(text: string): string {
  const chars = Array.from(text);
  const cut = chars.length > MAX_QUOTED ? `${chars.slice(0, MAX_QUOTED).join('')}...` : text;
  return JSON.stringify(cut).replace(HIDDEN, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * The value written out in full when its denominator is a power of ten with at most 64 zeros (every price and
 * raw amount the gate reads, and their sums and products, are), else rounded to 64 places.
 */
export function exact(r: Ratio): string {
  const d = r.d.toString();
  return toDecimal(r, /^10*$/.test(d) ? Math.min(d.length - 1, MAX_PLACES) : MAX_PLACES);
}

/** A computed amount of money: to the millionth of a dollar. */
export const usd = (r: Ratio): string => `${toDecimal(r, 6)} USD`;

/** A price as Coingecko gives it: every digit. */
export const exactUsd = (r: Ratio): string => `${exact(r)} USD`;

/** A share already in percent: to four places. */
export const percent = (r: Ratio): string => `${toDecimal(r, 4)} %`;

/** A span of whole milliseconds in seconds. */
export const seconds = (ms: number): string => `${toDecimal({ n: BigInt(ms), d: 1000n }, 3)} s`;

/** A span of whole milliseconds in minutes. */
export const minutes = (ms: number): string => `${toDecimal({ n: BigInt(ms), d: 60_000n }, 1)} min`;

/** A span of whole milliseconds in hours. */
export const hours = (ms: number): string => `${toDecimal({ n: BigInt(ms), d: 3_600_000n }, 1)} h`;
