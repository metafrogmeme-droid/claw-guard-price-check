// Small HTTP helpers shared by the read-only clients. Every client takes its fetch as an argument, so tests hand
// it recorded fixtures and CI needs no network.

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Seconds to wait from a Retry-After header: a whole number of seconds, or an HTTP date. Undefined when the
 * header is missing or unreadable. Never negative.
 */
export function retryAfterSeconds(_value: string | null, _nowMs: number): number | undefined {
  throw new Error('not implemented');
}
