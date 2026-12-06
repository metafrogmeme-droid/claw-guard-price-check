// Exact decimal arithmetic for money and percentages. A value is a ratio of two bigints; nothing here ever turns
// a price or an amount into a floating-point number. Coingecko's decimal strings, raw token units and the
// owner's limits all become ratios, the rules compare ratios, and a ratio is printed only for people to read.

/** n / d, exactly. d is never zero; it may be negative until an operation normalises it. */
export interface Ratio {
  readonly n: bigint;
  readonly d: bigint;
}

/** A non-negative decimal written out in full, as Coingecko writes prices: no sign, no exponent. */
const DECIMAL = /^(\d+)(?:\.(\d+))?$/;
const MAX_PLACES = 64;
const MAX_TOKEN_DECIMALS = 255;

function norm(r: Ratio): Ratio {
  if (r.d === 0n) throw new RangeError('a ratio with a zero denominator');
  return r.d < 0n ? { n: -r.n, d: -r.d } : r;
}

/** The value of a decimal string, or undefined when the text is not a plain non-negative decimal. */
export function parseDecimal(text: string): Ratio | undefined {
  const m = DECIMAL.exec(text);
  if (m === null) return undefined;
  const fraction = m[2] ?? '';
  return { n: BigInt(`${m[1] ?? '0'}${fraction}`), d: 10n ** BigInt(fraction.length) };
}

/** A raw token amount in whole tokens: amount / 10^decimals. */
export function fromRaw(amount: bigint, decimals: number): Ratio {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_TOKEN_DECIMALS) {
    throw new RangeError(`token decimals must be a whole number from 0 to ${MAX_TOKEN_DECIMALS}`);
  }
  return { n: amount, d: 10n ** BigInt(decimals) };
}

/** An owner's limit, a finite non-negative JSON number, as the decimal it prints as (0.1 is exactly 1/10). */
export function fromLimit(value: number): Ratio {
  const r = Number.isFinite(value) && value >= 0 ? parseDecimal(String(value)) : undefined;
  if (r === undefined) throw new RangeError(`not a plain non-negative decimal: ${String(value)}`);
  return r;
}

export function add(a: Ratio, b: Ratio): Ratio {
  const x = norm(a);
  const y = norm(b);
  return { n: x.n * y.d + y.n * x.d, d: x.d * y.d };
}

export function sub(a: Ratio, b: Ratio): Ratio {
  const y = norm(b);
  return add(a, { n: -y.n, d: y.d });
}

export function mul(a: Ratio, b: Ratio): Ratio {
  const x = norm(a);
  const y = norm(b);
  return { n: x.n * y.n, d: x.d * y.d };
}

/** a / b. Throws RangeError when b is zero. */
export function div(a: Ratio, b: Ratio): Ratio {
  const x = norm(a);
  const y = norm(b);
  if (y.n === 0n) throw new RangeError('division by zero');
  return norm({ n: x.n * y.d, d: x.d * y.n });
}

/** -1, 0 or 1 as a is below, equal to or above b. */
export function cmp(a: Ratio, b: Ratio): number {
  const x = norm(a);
  const y = norm(b);
  const left = x.n * y.d;
  const right = y.n * x.d;
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** The value rounded half away from zero to `places` decimals, without trailing zeros: "0.6667", "-1", "50". */
export function toDecimal(r: Ratio, places: number): string {
  if (!Number.isInteger(places) || places < 0 || places > MAX_PLACES) {
    throw new RangeError(`places must be a whole number from 0 to ${MAX_PLACES}`);
  }
  const { n, d } = norm(r);
  const negative = n < 0n;
  const scale = 10n ** BigInt(places);
  const scaled = ((negative ? -n : n) * scale * 2n + d) / (2n * d);
  if (scaled === 0n) return '0';
  const digits = scaled.toString().padStart(places + 1, '0');
  const whole = digits.slice(0, digits.length - places);
  const fraction = digits.slice(digits.length - places).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction === '' ? '' : `.${fraction}`}`;
}
