import {
  clientFetch,
  readJson,
  requestErrorMessage,
  HttpResponseError,
  NetworkRequestError,
  NETWORK_ERROR_MESSAGE,
} from "@/lib/client-request";

afterEach(() => vi.unstubAllGlobals());

describe("readJson", () => {
  it("returns the parsed body, including on a non-OK JSON error response", async () => {
    expect(await readJson(new Response(JSON.stringify({ a: 1 }), { status: 200 }))).toEqual({ a: 1 });
    expect(await readJson(new Response(JSON.stringify({ error: "bad url" }), { status: 400 }))).toEqual({ error: "bad url" });
  });

  it("turns a non-JSON 504 (platform timeout page after maxDuration) into an HTTP-status message", async () => {
    const res = new Response("An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT", { status: 504 });
    const err = await readJson(res).catch((e) => e);
    expect(err).toBeInstanceOf(HttpResponseError);
    expect(err.status).toBe(504);
    expect(requestErrorMessage(err)).toBe("The server took too long or failed (HTTP 504) — please try again");
  });

  it("reports a non-JSON 200 as an unexpected response, not a network error", async () => {
    const err = await readJson(new Response("<html>", { status: 200 })).catch((e) => e);
    expect(requestErrorMessage(err)).toMatch(/unexpected response from the server \(HTTP 200\)/i);
  });
});

describe("clientFetch", () => {
  it("tags a fetch() rejection as a network error", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    const err = await clientFetch("/api/x").catch((e) => e);
    expect(err).toBeInstanceOf(NetworkRequestError);
    expect(requestErrorMessage(err)).toBe(NETWORK_ERROR_MESSAGE);
  });

  it("passes aborts through untouched so callers can tell cancel/timeout apart", async () => {
    const abort = new DOMException("aborted", "AbortError");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(abort)));
    await expect(clientFetch("/api/x")).rejects.toBe(abort);
  });
});

describe("requestErrorMessage", () => {
  it("shows the real message for other errors", () => {
    expect(requestErrorMessage(new Error("boom"))).toBe("Something went wrong: boom");
  });
});
