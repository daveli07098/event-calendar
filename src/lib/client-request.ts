/**
 * Client-side fetch helpers that keep failure causes apart, so the UI can say
 * what actually went wrong instead of a catch-all "Network error":
 *  - fetch() itself rejected (offline, DNS, CORS)      → NetworkRequestError
 *  - the server answered non-OK with a non-JSON body
 *    (e.g. Vercel's 504 page after maxDuration)        → HttpResponseError
 *  - anything else (bad JSON on a 200, code errors)    → its own message
 */

export const NETWORK_ERROR_MESSAGE = "Network error — please try again";

/** fetch() rejected before any response arrived. */
export class NetworkRequestError extends Error {
  constructor(cause: unknown) {
    super(NETWORK_ERROR_MESSAGE, { cause });
    this.name = "NetworkRequestError";
  }
}

/** The server responded, but not with a readable JSON body. */
export class HttpResponseError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpResponseError";
    this.status = status;
  }
}

// DOMException isn't an Error subclass in every runtime — match on the name.
const isAbort = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";

/** fetch() that tags a transport-level rejection as NetworkRequestError (aborts pass through untouched). */
export async function clientFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (e) {
    if (isAbort(e) || init?.signal?.aborted) throw e;
    throw new NetworkRequestError(e);
  }
}

/**
 * Read a response body as JSON. A non-JSON body throws HttpResponseError naming
 * the status — on a non-OK response that is almost always a gateway timeout or
 * platform error page, not something the route itself returned.
 */
// Default `any` mirrors Response#json() so call sites stay drop-in replacements.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJson<T = any>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch (e) {
    if (isAbort(e)) throw e; // body read cancelled — the caller's abort handling owns it
    if (!res.ok) {
      throw new HttpResponseError(res.status, `The server took too long or failed (HTTP ${res.status}) — please try again`);
    }
    throw new HttpResponseError(res.status, `Unexpected response from the server (HTTP ${res.status}) — please try again`);
  }
}

/** User-facing message for a failed request; only a real fetch rejection reads as a network error. */
export function requestErrorMessage(e: unknown): string {
  if (e instanceof NetworkRequestError || e instanceof HttpResponseError) return e.message;
  if (e instanceof Error && e.message) return `Something went wrong: ${e.message}`;
  return "Something went wrong — please try again";
}
