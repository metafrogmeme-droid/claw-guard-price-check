// Small HTTP helpers shared by the read-only clients. Every client takes its fetch as an argument, so tests hand
// it recorded fixtures and CI needs no network.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** delta-seconds, and an HTTP date in the one format senders must use (IMF-fixdate, RFC 9110). */
const DELTA_SECONDS = /^\d+$/;
const IMF_FIXDATE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * Seconds to wait from a Retry-After header: a whole number of seconds, or an HTTP date. Undefined when the
 * header is missing or unreadable. Never negative.
 */
export function retryAfterSeconds(value: string | null, nowMs: number): number | undefined {
  const text = value?.trim() ?? '';
  if (DELTA_SECONDS.test(text)) return Number(text);
  if (!IMF_FIXDATE.test(text)) return undefined;
  const at = Date.parse(text);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - nowMs) / 1000));
}

/**
 * A sliding window of calls: at most `limit` in any `spanMs`. The clients keep themselves under a provider's
 * limit with it, and send nothing while the window is full.
 */
export class SlidingWindow {
  readonly #times: number[] = [];

  constructor(
    readonly limit: number,
    readonly spanMs: number,
  ) {}

  /** Milliseconds until one more call fits; 0 when it fits now. */
  waitMs(nowMs: number): number {
    while (this.#times.length > 0 && (this.#times[0] ?? nowMs) <= nowMs - this.spanMs) this.#times.shift();
    if (this.#times.length < this.limit) return 0;
    return (this.#times[0] ?? nowMs) + this.spanMs - nowMs;
  }

  record(nowMs: number): void {
    this.#times.push(nowMs);
  }
}

/** What a read-only GET answered. `body` is the parsed JSON, or undefined when the body is not JSON. */
export interface JsonAnswer {
  readonly status: number;
  readonly retryAfter: string | null;
  readonly body: unknown;
}

/** One read-only GET that gives up after `timeoutMs`. Rejects only when no answer came. */
export async function getJson(
  fetchFn: FetchLike,
  url: string,
  headers: Readonly<Record<string, string>>,
  timeoutMs: number,
): Promise<JsonAnswer> {
  const res = await fetchFn(url, { method: 'GET', headers, signal: AbortSignal.timeout(timeoutMs) });
  const raw = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = undefined;
  }
  return { status: res.status, retryAfter: res.headers.get('retry-after'), body };
}

/** The message of a thrown value, for an error of our own. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'unknown error';
}

/** Text from outside (an answer, a reason) cut to a length that fits in one line of an error. */
export function brief(text: string, max = 120): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

/** `text` with every occurrence of `secret` replaced, so an error can never quote a key. */
export function scrub(text: string, secret: string | undefined): string {
  return secret === undefined || secret === '' ? text : text.split(secret).join('[key]');
}

/** `v` as a plain object, or undefined. */
export function record(v: unknown): Readonly<Record<string, unknown>> | undefined {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
}

/** `v` when it is text, else undefined. */
export function text(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}
