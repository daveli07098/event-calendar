import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { prismaMock, setMockSession, mockSession, getMockSession, mockCalendar, mockEvent } from "../../../helpers";
import { geminiPool } from "@/lib/ai/models";

// vi.mock must live in this file (not helpers.ts) so Vitest hoists it above the
// route import below — see the comment in helpers.ts for why.
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(() => Promise.resolve(getMockSession())) }));

// Page fetch is fully stubbed — no network, no SSRF check against a real host.
const mockHtml = vi.fn<() => string>(() => "");
vi.mock("@/lib/safe-fetch", () => ({
  safeFetch: vi.fn(async () => ({ ok: true, status: 200, text: async () => mockHtml() })),
  assertPublicUrl: vi.fn(async () => {}),
  UnsafeUrlError: class UnsafeUrlError extends Error {},
}));

// AI is injected via the extraction cache: a cache hit short-circuits the whole
// provider cascade, so the "AI result" is whatever this returns and no AI call
// is ever attempted.
const mockAiResult = vi.fn<() => Record<string, unknown> | null>(() => null);
vi.mock("@/lib/ai/scrape-cache", () => ({
  scrapeCacheKey: vi.fn(() => "test-hash"),
  getScrapeCache: vi.fn(async () => {
    const result = mockAiResult();
    return result ? { result, provider: "test" } : null;
  }),
  saveScrapeCache: vi.fn(async () => {}),
  patchScrapeCache: vi.fn(async () => {}),
}));

vi.mock("@/lib/ai/quota", () => ({
  AI_DAILY_LIMIT: 500,
  checkRemainingAiLimit: vi.fn(async () => true),
  incrementAiLimit: vi.fn(async () => {}),
  remainingAiCalls: vi.fn(async () => 500),
  getResetAt: vi.fn(() => "2026-01-01T00:00:00.000Z"),
}));

import { POST } from "@/app/api/tickets/scrape/route";

const TIMABLE_URL = "https://timable.com/en/event/2814567";

/** Timable-style page: Schema.org Event with the instant in UTC + a venue block. */
function timableHtml(startDate: string, opts: { endDate?: string } = {}) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    name: "Test Live in Hong Kong",
    startDate,
    ...(opts.endDate ? { endDate: opts.endDate } : {}),
    location: {
      "@type": "Place",
      name: "Hong Kong Coliseum",
      address: {
        "@type": "PostalAddress",
        streetAddress: "9 Cheong Wan Road",
        addressLocality: "Hung Hom",
        addressCountry: "HK",
      },
    },
  };
  return `<!DOCTYPE html><html><head>
<title>Test Live in Hong Kong</title>
<meta property="og:title" content="Test Live in Hong Kong" />
<meta property="og:description" content="A live show." />
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head><body><p>Tickets available now.</p></body></html>`;
}

/** Timable Remix-only page (no JSON-LD): sections[] + ticketing[] in UTC. */
function timableRemixHtml(section: { startDatetime: string; endDatetime?: string }, ticketing: unknown[] = []) {
  const ctx = {
    state: {
      loaderData: {
        event: {
          __typename: "Event",
          name: "Test Live in Hong Kong",
          sections: [{ ...section, location: { name: "Hong Kong Coliseum" }, address: "9 Cheong Wan Road" }],
          ticketing,
        },
      },
    },
  };
  return `<!DOCTYPE html><html><head><title>Test Live in Hong Kong</title>
<meta property="og:title" content="Test Live in Hong Kong" /></head><body>
<script>window.__remixContext = ${JSON.stringify(ctx)};</script></body></html>`;
}

function makeReq(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/tickets/scrape", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("POST /api/tickets/scrape — venue-local schema times", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    mockAiResult.mockReturnValue(null);
    // Duplicate detection must find nothing — keeps the handler off any network path.
    prismaMock.calendar.findMany.mockResolvedValue([]);
    prismaMock.calendarMember.findMany.mockResolvedValue([]);
    prismaMock.event.findMany.mockResolvedValue([]);
    // One AI provider configured so the cache-injected extraction is used.
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GITHUB_TOKEN", "");
    vi.stubEnv("GROQ_API_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("pairs the AI's venue-local time with the venue timezone (JSON-LD in UTC)", async () => {
    // 12:00Z = 20:00 HKT — the AI reads the page's wall clock, so meta must agree.
    mockHtml.mockReturnValue(timableHtml("2027-05-07T12:00:00.000Z"));
    mockAiResult.mockReturnValue({
      title: "Test Live in Hong Kong",
      date: "2027-05-07",
      time: "20:00",
      endTime: "22:00",
      venue: "Hong Kong Coliseum",
    });

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.date).toBe("2027-05-07");
    expect(json.time).toBe("20:00");
    // The bug: sourceTimezone used to be "Z" while time was the local 20:00, so
    // add/route.ts stamped 20:00 as UTC (an 8 h error).
    expect(json.sourceTimezone).toBe("+08:00");
  });

  it("derives a venue-local time from the schema instant when the AI returns none", async () => {
    mockHtml.mockReturnValue(timableHtml("2027-05-07T12:00:00.000Z"));
    mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong" });

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.time).toBe("20:00"); // not the raw UTC "12:00"
    expect(json.date).toBe("2027-05-07");
    expect(json.sourceTimezone).toBe("+08:00");
  });

  it("rolls the date forward when the schema instant crosses midnight in the venue zone", async () => {
    // 2027-05-07T17:30Z = 2027-05-08 01:30 HKT
    mockHtml.mockReturnValue(timableHtml("2027-05-07T17:30:00.000Z"));
    mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong" });

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.date).toBe("2027-05-08");
    expect(json.time).toBe("01:30");
    expect(json.sourceTimezone).toBe("+08:00");
  });

  it("leaves a date-only schema startDate untouched (it is already a venue-frame date)", async () => {
    mockHtml.mockReturnValue(timableHtml("2027-05-07"));
    mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong" });

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.date).toBe("2027-05-07");
    expect(json.time).toBeNull();
  });

  it("treats a Remix UTC-midnight start (start == end) as date-only, not 08:00 HKT", async () => {
    mockHtml.mockReturnValue(
      timableRemixHtml({ startDatetime: "2027-05-07T00:00:00.000Z", endDatetime: "2027-05-07T00:00:00.000Z" }),
    );
    mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong", time: null });

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.date).toBe("2027-05-07");
    expect(json.time).toBeNull();
    expect(json.endTime).toBeNull();
  });

  it("keeps the sale window's time in saleDate / saleFirstDate from Remix ticketing[]", async () => {
    mockHtml.mockReturnValue(
      timableRemixHtml(
        { startDatetime: "2027-05-07T12:00:00.000Z" },
        [{
          location: { name: "Hopestar" },
          ticketingType: "public",
          startDatetime: "2027-03-01T04:00:00.000Z", // 12:00 HKT
        }],
      ),
    );
    mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong" });

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.saleFirstDate).toBe("2027-03-01 12:00");
    expect(json.saleDate).toBe("2027-03-01 12:00");
  });

  it("keeps the JSON-LD's own frame when the venue timezone can't be resolved", async () => {
    // Unmapped domain + no country hints → detectTimezoneFromUrl yields nothing, so
    // date/time/sourceTimezone all stay in the ISO string's frame (unchanged behaviour).
    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "Event",
      name: "Mystery Show",
      startDate: "2027-05-07T19:00:00+09:00",
      location: { "@type": "Place", name: "Some Hall" },
    };
    mockHtml.mockReturnValue(
      `<!DOCTYPE html><html><head><title>Mystery Show</title>` +
        `<meta property="og:title" content="Mystery Show" />` +
        `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` +
        `</head><body><p>Tickets available now.</p></body></html>`
    );
    mockAiResult.mockReturnValue({ title: "Mystery Show" });

    const res = await POST(makeReq({ url: "https://tickets.example.org/show/1" }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.date).toBe("2027-05-07");
    expect(json.time).toBe("19:00");
    expect(json.sourceTimezone).toBe("+09:00");
  });

  describe("recurring Remix sections (repeat + toThisDay + recurrence.weekday)", () => {
    function remixSections(sections: Record<string, unknown>[]) {
      const ctx = {
        state: { loaderData: { event: { __typename: "Event", name: "Test Live in Hong Kong", sections, ticketing: [] } } },
      };
      return `<!DOCTYPE html><html><head><title>Test Live in Hong Kong</title></head><body>
<script>window.__remixContext = ${JSON.stringify(ctx)};</script></body></html>`;
    }
    const slotKeys = (slots: Array<{ date: string; endDate: string | null; time: string | null; endTime: string | null }>) =>
      slots.map((x) => `${x.date}|${x.endDate}|${x.time}|${x.endTime}`);

    it("expands a Thu-Sun repeat into one run plus a separate single day", async () => {
      mockHtml.mockReturnValue(remixSections([
        {
          startDatetime: "2026-12-24T10:00:00.000Z", endDatetime: "2026-12-24T13:00:00.000Z",
          repeat: true, toThisDay: "2026-12-27T15:59:59.999Z",
          recurrence: { type: "custom", weekday: ["thursday", "friday", "saturday", "sunday"] },
        },
        { startDatetime: "2026-12-31T10:00:00.000Z", endDatetime: "2026-12-31T13:00:00.000Z" },
      ]));
      mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong" });

      const res = await POST(makeReq({ url: TIMABLE_URL }));
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(slotKeys(json.slots)).toEqual([
        "2026-12-24|2026-12-27|18:00|21:00",
        "2026-12-31|null|18:00|21:00",
      ]);
    });

    it("keeps weekly Saturday repeats as separate slots", async () => {
      mockHtml.mockReturnValue(remixSections([{
        startDatetime: "2027-01-02T10:00:00.000Z", endDatetime: "2027-01-02T13:00:00.000Z",
        repeat: true, toThisDay: "2027-01-16T15:59:59.999Z",
        recurrence: { type: "custom", weekday: ["saturday"] },
      }]));
      mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong" });

      const res = await POST(makeReq({ url: TIMABLE_URL }));
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(slotKeys(json.slots)).toEqual([
        "2027-01-02|null|18:00|21:00",
        "2027-01-09|null|18:00|21:00",
        "2027-01-16|null|18:00|21:00",
      ]);
    });

    it("splits weekday and weekend recurrence types with different closing times (real Ani-One POP data)", async () => {
      // Verbatim from timable.com event 6b1faa77e6f009cf4ab5c82c: both sections list all
      // seven weekday names — recurrence.type is what restricts the days.
      const allDays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
      mockHtml.mockReturnValue(remixSections([
        {
          startDatetime: "2026-12-15T16:00:00.000Z", endDatetime: "2026-12-16T13:30:00.000Z",
          repeat: true, toThisDay: "2026-12-25T15:59:59.999Z",
          recurrence: { __typename: "Event_Sections_Recurrence", type: "weekdays", weekday: allDays },
        },
        {
          startDatetime: "2026-12-19T16:00:00.000Z", endDatetime: "2026-12-20T14:30:00.000Z",
          repeat: true, toThisDay: "2026-12-27T15:59:59.999Z",
          recurrence: { __typename: "Event_Sections_Recurrence", type: "weekend", weekday: allDays },
        },
      ]));
      mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong" });

      const res = await POST(makeReq({ url: TIMABLE_URL }));
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(slotKeys(json.slots)).toEqual([
        "2026-12-16|2026-12-18|00:00|21:30",
        "2026-12-20|null|00:00|22:30",
        "2026-12-21|2026-12-25|00:00|21:30",
        "2026-12-26|2026-12-27|00:00|22:30",
      ]);
      expect(json.date).toBe("2026-12-16");
      expect(json.endDate).toBe("2026-12-27");
    });

    it("treats repeat without toThisDay as a single day", async () => {
      mockHtml.mockReturnValue(remixSections([{
        startDatetime: "2026-12-24T10:00:00.000Z", endDatetime: "2026-12-24T13:00:00.000Z",
        repeat: true, recurrence: { type: "custom", weekday: ["thursday", "friday"] },
      }]));
      mockAiResult.mockReturnValue({ title: "Test Live in Hong Kong" });

      const res = await POST(makeReq({ url: TIMABLE_URL }));
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(json.date).toBe("2026-12-24");
      expect(json.endDate ?? null).toBeNull();
      expect(json.slots ?? []).toEqual([]);
    });
  });
});

describe("POST /api/tickets/scrape — duplicate-detection AI similarity model selection", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    mockHtml.mockReturnValue(timableHtml("2027-05-07T12:00:00.000Z"));
    // Served from cache — no AI call for the main extraction, so the only
    // Gemini traffic in these tests is the duplicate-detection similarity call.
    mockAiResult.mockReturnValue({
      title: "Test Live in Hong Kong",
      date: "2027-05-07",
      time: "20:00",
      venue: "Hong Kong Coliseum",
      // A populated category skips the classifySingleEvent() fallback call, so
      // the only Gemini fetch left is the duplicate-detection similarity call.
      category: "concert",
    });
    prismaMock.calendar.findMany.mockResolvedValue([mockCalendar({ id: "cal-1" })]);
    prismaMock.calendarMember.findMany.mockResolvedValue([]);
    // A same-day existing event triggers the AI similarity-scoring call.
    prismaMock.event.findMany.mockResolvedValue([
      mockEvent({ id: "evt-existing", title: "Existing Similar Event", startTime: new Date("2027-05-07T12:00:00.000Z"), location: null }),
    ]);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GITHUB_TOKEN", "");
    vi.stubEnv("GROQ_API_KEY", "");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sends the Gemini API key via the x-goog-api-key header, not the URL query string", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"0":0.95}' }] } }] }), { status: 200 })
    );

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(String(calledUrl)).not.toContain("key=");
    expect(String(calledUrl)).not.toContain("test-key");
    expect((calledInit as RequestInit).headers).toMatchObject({ "x-goog-api-key": "test-key" });
    // Model id comes from the pool's lite roster (not a hardcoded string).
    expect(geminiPool.lite()).toContain(String(calledUrl).match(/models\/([^:]+):/)?.[1]);

    const json = await res.json();
    expect(json.duplicateCandidates).toHaveLength(1);
    expect(json.duplicateCandidates[0].similarityScore).toBe(0.95);
  });

  it("skips AI similarity (exact-title fallback) when the request's AI budget is nearly spent", async () => {
    const req = makeReq({ url: TIMABLE_URL });
    // First Date.now() in the handler fixes the deadline; every later read is 50 s on,
    // leaving < 4 s of the 52 s request budget for the optional similarity call.
    const base = Date.now();
    let first = true;
    vi.spyOn(Date, "now").mockImplementation(() => {
      if (first) {
        first = false;
        return base;
      }
      return base + 50_000;
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(fetchMock).not.toHaveBeenCalled();
    // Titles differ, so the exact-title fallback finds no duplicate.
    expect(json.duplicateCandidates).toEqual([]);
    vi.restoreAllMocks();
  });

  it("falls through to the next pool model on a 429 and still resolves duplicate scores", async () => {
    const calledModels: string[] = [];
    fetchMock.mockImplementation(async (url: string) => {
      const model = String(url).match(/models\/([^:]+):/)?.[1] ?? "unknown";
      calledModels.push(model);
      if (calledModels.length === 1) {
        return new Response(
          JSON.stringify({
            error: { message: "Quota exceeded for quota metric 'GenerateRequestsPerDayPerProjectPerModel'" },
          }),
          { status: 429 },
        );
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"0":0.9}' }] } }] }), { status: 200 });
    });

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    // Two Gemini attempts, in the pool's lite-quota priority order.
    expect(calledModels).toEqual(geminiPool.lite());
    expect(json.duplicateCandidates).toHaveLength(1);
    expect(json.duplicateCandidates[0].similarityScore).toBe(0.9);
  });
});

describe("POST /api/tickets/scrape — OpenCode first, Gemini fallback", () => {
  const fetchMock = vi.fn();
  const OPENCODE = "opencode.ai/inference/go/openai/v1/chat/completions";
  const extraction = {
    title: "Test Live in Hong Kong",
    date: "2027-05-07",
    time: "20:00",
    venue: "Hong Kong Coliseum",
    description: "A live concert at the Hong Kong Coliseum.",
    category: "concert",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    mockHtml.mockReturnValue(timableHtml("2027-05-07T12:00:00.000Z"));
    mockAiResult.mockReturnValue(null); // cache miss → the provider cascade runs
    prismaMock.calendar.findMany.mockResolvedValue([]);
    prismaMock.calendarMember.findMany.mockResolvedValue([]);
    prismaMock.event.findMany.mockResolvedValue([]);
    vi.stubEnv("OPENCODE_API_KEY", "oc-key");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GITHUB_TOKEN", "");
    vi.stubEnv("GROQ_API_KEY", "");
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("extracts with OpenCode and never calls Gemini when it succeeds", async () => {
    fetchMock.mockImplementation(async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(extraction) } }], usage: { total_tokens: 900 } }),
        { status: 200 },
      ),
    );

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.aiUsed).toBe("opencode:deepseek-v4.1-flash");
    expect(json.title).toBe("Test Live in Hong Kong");
    const urls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(urls[0]).toContain(OPENCODE);
    expect(urls.some((u) => u.includes("generativelanguage.googleapis.com"))).toBe(false);
  });

  it("falls back to Gemini when every OpenCode model fails", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes(OPENCODE)) {
        return new Response('{"error":{"message":"monthly limit reached"}}', { status: 429 });
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(extraction) }] } }] }),
        { status: 200 },
      );
    });

    const res = await POST(makeReq({ url: TIMABLE_URL }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const urls = fetchMock.mock.calls.map(([u]) => String(u));
    // All four default OpenCode models tried first, then Gemini.
    expect(urls.slice(0, 4).every((u) => u.includes(OPENCODE))).toBe(true);
    expect(urls[4]).toContain("generativelanguage.googleapis.com");
    expect(json.aiUsed).not.toMatch(/^opencode:/);
    expect(geminiPool.cascade()).toContain(json.aiUsed);
  });
});

// Real Timable data (sections[] / ticketing[] / JSON-LD trimmed to the fields the
// parser reads), captured 2026-12 from the live pages.
describe("POST /api/tickets/scrape — real Timable pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    // Cache hit with no date/time/platform fields: the structured page data must
    // carry the result, and no AI provider is ever reached.
    mockAiResult.mockReturnValue({ title: "From AI", category: "concert", description: "A show." });
    // Hermetic: any outbound request (AI, classify) fails the test loudly.
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unexpected network call in test"))));
    prismaMock.calendar.findMany.mockResolvedValue([]);
    prismaMock.calendarMember.findMany.mockResolvedValue([]);
    prismaMock.event.findMany.mockResolvedValue([]);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GITHUB_TOKEN", "");
    vi.stubEnv("GROQ_API_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function remixPage(event: Record<string, unknown>, jsonLd?: Record<string, unknown>) {
    const ctx = { state: { loaderData: { event: { __typename: "Event", ...event } } } };
    return `<!DOCTYPE html><html><head><title>${String(event.name)}</title>
<meta property="og:title" content="${String(event.name).replace(/"/g, "&quot;")}" />
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` : ""}
</head><body><script>window.__remixContext = ${JSON.stringify(ctx)};</script></body></html>`;
  }

  const ARENA = { location: { name: "亞洲國際博覽館 ARENA" }, address: "香港新界大嶼山航展道1號" };
  const LN = "https://www.livenation.hk/en/event/2026-27-babymonster-world-tour-%ec%b6%a4-choom-in-hong-kong-hong-kong-tickets-edp1696758";
  const CL = "https://www.cityline.com/Events.html";
  const babymonster = {
    name: 'BABYMONSTER "CHOOM" 世界巡迴演唱會 2027 香港站',
    sections: [
      { ...ARENA, startDatetime: "2027-01-08T12:00:00.000Z", endDatetime: "2027-01-08T15:00:00.000Z", repeat: false, toThisDay: null },
      {
        ...ARENA,
        startDatetime: "2027-01-09T10:00:00.000Z",
        endDatetime: "2027-01-09T13:00:00.000Z",
        repeat: true,
        toThisDay: "2027-01-10T15:59:59.999Z",
        recurrence: { type: "daily", weekday: ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] },
      },
    ],
    ticketing: [
      { startDatetime: "2026-09-22T03:00:00.000Z", endDatetime: "2026-09-22T15:59:00.000Z", ticketingType: "memberOrder", website: LN, location: { name: "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票" } },
      { startDatetime: "2026-09-23T03:00:00.000Z", endDatetime: "2026-09-23T15:59:00.000Z", ticketingType: "creditCard", website: LN, location: { name: "滙豐Mastercard 優先訂票 HSBC Mastercard" } },
      { startDatetime: "2026-09-23T03:00:00.000Z", endDatetime: "2026-09-23T15:59:00.000Z", ticketingType: "preOrder", website: LN, location: { name: "Trip.com 搶先訂票 Trip.com Presale" } },
      { startDatetime: "2026-09-24T03:00:00.000Z", endDatetime: "2026-09-24T15:59:00.000Z", ticketingType: "memberOrder", website: LN, location: { name: "Live Nation 會員優先訂票 Live Nation Members Presale" } },
      { startDatetime: "2026-09-25T03:00:00.000Z", endDatetime: "2027-01-09T10:01:00.000Z", ticketingType: "public", website: CL, location: { name: "購票通 Cityline" } },
      { startDatetime: "2026-09-24T03:00:00.000Z", endDatetime: "2027-01-09T10:01:00.000Z", ticketingType: "public", website: CL, location: { name: "購票通 Cityline" } },
      { startDatetime: "2026-09-29T04:00:00.000Z", endDatetime: "2027-01-08T12:01:00.000Z", ticketingType: "public", website: CL, location: { name: "購票通 Cityline" } },
    ],
  };

  it("BABYMONSTER: platforms are the sellers (Live Nation, Trip.com, Cityline), not presale window labels", async () => {
    mockHtml.mockReturnValue(remixPage(babymonster));
    const json = await (await POST(makeReq({ url: "https://timable.com/hk/zh/event/6a015d84b4b2e9056dd5dcc3/BABYMONSTER" }))).json();

    expect(json.ticketPlatforms).toEqual(["Live Nation", "Trip.com", "Cityline"]);
    // Window labels keep the page wording — the diff matches stored sale events by them.
    expect(json.saleDates.map((w: { label: string }) => w.label)).toContain("Trip.com 搶先訂票 Trip.com Presale 預訂");
    expect(json.slots).toEqual([
      { date: "2027-01-08", endDate: null, time: "20:00", endTime: "23:00", label: expect.any(String) },
      { date: "2027-01-09", endDate: "2027-01-10", time: "18:00", endTime: "21:00", label: expect.any(String) },
    ]);
  });

  it("Art Central 2027: a fullDay run is Mar 24–28 with no time — not Mar 23 00:00 → Mar 28 00:00", async () => {
    // JSON-LD dates are Timable's UTC calendar dates of the local-midnight instant
    // (Mar 24 00:00 HKT = 2027-03-23T16:00Z → "2027-03-23"); the page says 3月24至28日 (5 天).
    mockHtml.mockReturnValue(remixPage(
      {
        name: "Art Central 香港藝術展會 2027",
        sections: [{
          location: { name: "中環海濱" },
          address: "香港中環龍和道9號",
          startDatetime: "2027-03-23T16:00:00.000Z",
          endDatetime: "2027-03-23T16:00:00.000Z",
          fullDay: true,
          repeat: true,
          toThisDay: "2027-03-28T15:59:59.999Z",
          recurrence: { type: "daily", weekday: ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] },
        }],
        ticketing: [],
      },
      {
        "@context": "https://schema.org",
        "@type": "Event",
        name: "Art Central 香港藝術展會 2027",
        startDate: "2027-03-23",
        endDate: "2027-03-28",
        location: { "@type": "Place", name: "中環海濱", address: { "@type": "PostalAddress", streetAddress: "香港中環龍和道9號", addressLocality: "中區", addressCountry: "HK" } },
      },
    ));
    const json = await (await POST(makeReq({ url: "https://timable.com/hk/zh/event/69cdd817937c58d034e96a43/ArtCentral" }))).json();

    expect(json.date).toBe("2027-03-24");
    expect(json.endDate).toBe("2027-03-28");
    // No clock time: add/route.ts stores a date-only multi-day range through 23:59 of the last day.
    expect(json.time).toBeNull();
    expect(json.endTime).toBeNull();
    expect(json.slots).toEqual([]);
  });
});

describe("POST /api/tickets/scrape — BABYMONSTER sale windows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    mockAiResult.mockReturnValue({ title: "From AI", category: "concert", description: "A show." });
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unexpected network call in test"))));
    prismaMock.calendar.findMany.mockResolvedValue([]);
    prismaMock.calendarMember.findMany.mockResolvedValue([]);
    prismaMock.event.findMany.mockResolvedValue([]);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GITHUB_TOKEN", "");
    vi.stubEnv("GROQ_API_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // Real ticketing[] rows from the saved page (ids/descriptions trimmed).
  const LN = "https://www.livenation.hk/en/event/2026-27-babymonster-world-tour-%ec%b6%a4-choom-in-hong-kong-hong-kong-tickets-edp1696758";
  const CL = "https://www.cityline.com/Events.html";
  const row = (start: string, end: string, type: string, website: string, name: string) =>
    ({ startDatetime: start, endDatetime: end, ticketingType: type, website, location: { name } });
  const page = () => {
    const ctx = { state: { loaderData: { event: {
      __typename: "Event",
      name: 'BABYMONSTER "CHOOM" 世界巡迴演唱會 2027 香港站',
      sections: [
        { location: { name: "亞洲國際博覽館 ARENA" }, startDatetime: "2027-01-08T12:00:00.000Z", endDatetime: "2027-01-08T15:00:00.000Z" },
        { location: { name: "亞洲國際博覽館 ARENA" }, startDatetime: "2027-01-09T10:00:00.000Z", endDatetime: "2027-01-09T13:00:00.000Z", repeat: true, toThisDay: "2027-01-10T15:59:59.999Z", recurrence: { type: "daily" } },
      ],
      ticketing: [
        row("2026-09-22T03:00:00.000Z", "2026-09-22T15:59:00.000Z", "memberOrder", LN, "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票"),
        row("2026-09-23T03:00:00.000Z", "2026-09-23T15:59:00.000Z", "creditCard", LN, "滙豐Mastercard 優先訂票 HSBC Mastercard"),
        row("2026-09-23T03:00:00.000Z", "2026-09-23T15:59:00.000Z", "preOrder", LN, "Trip.com 搶先訂票 Trip.com Presale"),
        row("2026-09-24T03:00:00.000Z", "2026-09-24T15:59:00.000Z", "memberOrder", LN, "Live Nation 會員優先訂票 Live Nation Members Presale"),
        row("2026-09-25T03:00:00.000Z", "2027-01-09T10:01:00.000Z", "public", CL, "購票通 Cityline"),
        row("2026-09-24T03:00:00.000Z", "2027-01-09T10:01:00.000Z", "public", CL, "購票通 Cityline"),
        row("2026-09-29T04:00:00.000Z", "2027-01-08T12:01:00.000Z", "public", CL, "購票通 Cityline"),
      ],
    } } } };
    return `<!DOCTYPE html><html><head><title>BABYMONSTER</title></head><body><script>window.__remixContext = ${JSON.stringify(ctx)};</script></body></html>`;
  };

  it("keeps the three Cityline public sales as three dated windows, never one Sep 24 → Sep 29 range", async () => {
    mockHtml.mockReturnValue(page());
    const json = await (await POST(makeReq({ url: "https://timable.com/hk/zh/event/6a015d84b4b2e9056dd5dcc3/BABYMONSTER" }))).json();

    expect(json.saleDates).toEqual([
      { date: "2026-09-22", time: "11:00", endDate: null, endTime: null, label: "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 會員優先發售" },
      { date: "2026-09-23", time: "11:00", endDate: null, endTime: null, label: "滙豐Mastercard 優先訂票 HSBC Mastercard 信用卡優先發售" },
      { date: "2026-09-23", time: "11:00", endDate: null, endTime: null, label: "Trip.com 搶先訂票 Trip.com Presale 預訂" },
      { date: "2026-09-24", time: "11:00", endDate: null, endTime: null, label: "Live Nation 會員優先訂票 Live Nation Members Presale 會員優先發售" },
      { date: "2026-09-24", time: "11:00", endDate: null, endTime: null, label: "購票通 Cityline 公開發售 2026-09-24" },
      { date: "2026-09-25", time: "11:00", endDate: null, endTime: null, label: "購票通 Cityline 公開發售 2026-09-25" },
      { date: "2026-09-29", time: "12:00", endDate: null, endTime: null, label: "購票通 Cityline 公開發售 2026-09-29" },
    ]);
  });
});
