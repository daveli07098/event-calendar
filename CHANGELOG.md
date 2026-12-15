## [2026-12-15] — Session: Event Explorer, Event Reminder, scheduled visits
### Added
- feat(events): "Schedule my visit" on multi-day events; the visit links back to its period via `Event.sourceEventId` ([26827c0])
- feat(home): Ticket sales, Reminders and Personal sections plus a "This week in Explorer" strip ([3d3ca84])
- feat(calendar): virtual 🔔 Event Reminder toggle shows bookmarks regardless of filters; visits hide their period ([26f3286])
### Changed
- feat(reminders): `event-reminders` renamed `event-explorer` (live DB renamed via `scripts/rename-explorer-calendar.ts --apply`); push and ICS only cover sales, personal and bookmarked events ([683a3d7])
- feat(reminders): a scheduled visit replaces its period event in push and the phone feed ([44c3acf])
### Fixed
- fix(home): Explorer strip no longer widens the phone layout to 786px ([0cf1667])
### Maintenance
- Migration `20261215000000_event_visit_source` applied to production; deployed to Vercel production

## [2026-12-15] — Session: mobile speed, quick filters, multi-day display
### Added
- feat(calendar): one-tap quick filter bar for categories and ticket sales, replacing the sidebar Category list ([78a53ba])
- feat(calendar): multi-day exhibitions show "Oct 30 – Jan 12 · day 47 of 75", tinted bars, clicked-day panel; venue-zone day keys ([8ff96ab])
### Changed
- feat(agenda): Upcoming looks 60 days ahead (14 shown, "Show more" for the rest) ([90ce356], [8ff96ab])
- feat(ai): OpenCode Go cascade deepseek-v4.1-flash → mimo-v2.6-flash → glm-5.3-flash → claude-haiku-5-5 ([c44caef])
- perf(calendar): FullCalendar, dialogs and World Cup extras load lazily; stable grid props; 3-day week and 2-per-cell month on phones; no drag-select on phones ([c48779a], [c5388b9])
- perf(shell): one preloaded font, navigation-preload service worker, memoized theme context, loading skeletons, safe-area insets ([db88039])
- perf(ui): lazy Event Section and Settings panels; 40px touch targets ([815d0cb], [8cea541])
### Fixed
- fix(mobile): event dialog no longer raises the keyboard on open, stacked dates, footer fits phones ([8cea541])
- fix(auth): proxy 307-redirects signed-out page requests (loading.tsx made page redirects stream as 200) ([2450ecc])

## [2026-10-27] — Session: OpenCode Go AI provider
### Added
- feat(ai): OpenCode Go as the primary text AI provider, Gemini kept for search grounding, images and fallback ([6058b8a])

## [2026-10-26] — Session: v2 personal home, shared ticket calendar, off-app reminders
### Added
- feat(db): v2 schema — site-shared calendar flag, feed token, push subscriptions/log, notes, countdowns ([3a30349], [835c29e])
- feat(agenda): Upcoming view — sales opening, today, tomorrow, next days; multi-day fairs collapse into a quiet Ongoing row ([8eeba97])
- feat(nav): calendar moves to /calendar, top nav on every page ([339ced8])
- feat(home): personal dashboard with agenda, countdown cards, bookmarks and quick capture ([2822fc6], [e2f09bf])
- feat(calendar): Upcoming is the default view, last view remembered, ?date=&event= deep links, long events sort below short ones ([7e112e4])
- feat(calendars): site-shared broadcast calendar every user joins as viewer ([81dfbe3])
- feat(reminders): private phone-calendar feed with alarms ([b84d0a9]) and web push via a 5-minute GitHub Actions trigger ([dd2c731]); Settings → Reminders card ([1537fbb])
### Fixed
- fix(ai): free-tier-only Gemini pool and a scrape time budget that reaches a working model ([bab579b])
- fix(tickets): Timable events without a time no longer import at 08:00; sale dates keep their time ([7aa89f4])
- fix(ics): semicolon escaping, UTF-8 line folding, URL sanitizing, exclusive all-day end, no public caching of the feed ([e16a13e])
- fix(push): all-day/long events reminded, failed sends retried, batched dispatch, constant-time secret, push-service allowlist ([c4b1e0f])
- fix(agenda): hydration-safe clock; site-calendar membership check no longer writes on every visit ([107a4bd])
- fix(events): all-day end dates stored exclusive everywhere — form, FullCalendar, Google/.ics import, feed ([d1e280b])
- fix(ui): mobile nav fits, theme switcher in the nav, themed top-center toasts, install banner clear of the + button, opaque theme menu, relative countdowns, sale times, note undo ([068d12f])
- fix(calendar): time-ordered days, readable dark list rows and long-event bars, one view switcher, sidebar a11y labels, Esc closes the drawer ([5ef6318])
- fix(events): reading an event requires calendar access; shareToken no longer leaks ([424913d])
- fix(dates): all-day events no longer spill into the next day; one long-event rule for agenda, feed and push ([a7f96c6])
- fix(push): page all subscribers, POST-only test push with cooldown, key validation, notes cap ([1f542e0])
- fix(push): send only the most imminent due reminder per event ([d37ed51])
- fix(ics-import): cap upload size, recurrence expansion and total events ([db935c9])
- fix(home): live clock, safe quick-capture and pin rollbacks, Now/Ended countdowns ([f43b0d8])
- fix(calendar): deep links don't stick, mini calendar follows, List shows multi-day once ([d8cd8fc], [3992ed3])
- fix(ui): nav height via CSS var, toasts at bottom, safer feed copy ([1124ec4])
- fix(shared): no Leave on site-wide calendars, broadcast-only share dialog ([991c6ab])
- fix(pwa): install banner no longer blocks dialog buttons ([f8a8381])

### Changed
- chore(theme): drop World Cup as the default skin and banner ([2d2b943])

## [2026-09-25] — Session: discount scanner for walled and JS-built shops
### Fixed
- fix(discounts): hk.puma.com now scans automatically — its promos live in inline script JSON that text extraction discarded; embedded promo strings are now read. Fanatics / adidas.com.hk and empty Puma scans fall back to a readable deal page (coupons.com, ShopBack HK), labelled "via …" with an out-of-date caveat ([2e2b9ae], [2f8b5af])
### Maintenance
- chore(ai): Gemini pool refreshed from live ListModels — gemini-3.8/3.7/3.6-flash and 3.5-flash-lite added; Search grounding is free only on 2.5 models now ([8e7aeb5])
### Added
- feat(discounts): one-click "Scan with Event Calendar" bookmarklet for bot-walled sites, confirmed before scanning ([d398cb9])

## [2026-09-25] — Session: venue seat maps, 3D upgrade
### Added
- feat(seats): ticket seat lines with lettered blocks, aisles (43段), theatre levels (堂座) and several tickets in one paste ([39d3aa0])
- feat(venues): per-venue seat maps in the DB, plan upload (image/PDF), AI vision drafting, validator and API ([dbb1cf7])
- feat(seats): seat maps for end-stage arenas, in-the-round venues and theatres; runtime configs; numeric stand rows and per-level row order ([1f63645])
- feat(seats): night-concert 3D view — individual seats, lightstick crowd, glowing stage and LED screens, labels, bloom, hover/select, fly-in to your seat ([0a3979e])
- feat(venues): Seat map panel on each venue — upload plan → AI draft → review with test seat → save/approve; your tickets at the venue with View seat; events project seats for approved venues ([1efcdaf])
- feat(venues): researched drafts for AsiaWorld-Expo Arena, 紅館, Macpherson, Xiqu Centre and EKCC, saved as drafts for review ([ee03b89])
### Maintenance
- chore(db): migration `20260924000000_add_venue_seat_maps` applied to the production database (additive, nullable)

## [2026-09-23] — Session: 3D venue view, discount scanner hardening
### Added
- feat(seats): **3D bowl model** — `buildBowl3D()` lifts the fractional 2D seat-map geometry into raked slabs, a stage box, the seat's block patch and a seat/eye/look-at camera; every invented metric is in `APPROXIMATE_BOWL` and the model always carries a schematic-simulation hedge; unconfirmed blocks (Kai Tak 101–110) get no seat or camera ([61e8809])
- feat(seats): **lazy 3D venue view with "From your seat"** — 2D/3D toggle in the event modal; three.js loads only when 3D is opened (own chunk, never server-side), render-on-demand, reduced-motion aware, full GPU cleanup, falls back to 2D without WebGL ([63cbf49])
### Fixed
- fix(seats): the 3D canvas grew every frame through a ResizeObserver loop, pushing the seat camera's aim off-screen; also reframed the bowl overview, gave tiers a readable rake with back walls, and made the seat highlight and marker visible. Checked visually in headless Chrome ([c6216e2])
- fix(discounts): an AI date like "Ongoing" made `Intl.DateTimeFormat` throw, and because results persist in localStorage the row crashed on every load. The route now keeps only real `YYYY-MM-DD` dates and the UI skips invalid ones ([5a0442b])
- fix(discounts): a scan aborted as *superseded* overwrote the newer scan with a false "Network error" ([5a0442b])
- fix(discounts): offers/items the model repeats are deduped server-side ([5a0442b])
- fix(discounts): "3.25折" matched as "25折" → 75% off; the 折 parser now needs a clean number boundary ([bd57925])
### Maintenance
- test(discounts): typed the superseding resolver so `tsc` passes ([6a4f2f2])
- docs: 3D bowl view section in `docs/event-section.md` ([23f6a57])
- refactor(seats): plan rects shared from `perimeter.ts` so 2D and 3D can't drift ([61e8809])

## [2026-09-20] — Session: Discount Sale — bot walls, server-rendered sources, account-backed source list
### Fixed
- fix(discounts): **the adidas 403 is not retryable and never was.** adidas.com, adidas.com.hk and fanatics.com sit behind Akamai's JavaScript-sensor challenge; tested across six header variants and two HTTP stacks, no server-side request reaches real content. Sending a full Chrome fingerprint turns the 403 into a *200 carrying the same block page*, which would be worse than failing — so those headers are deliberately not sent, and a Googlebot UA is never used as a fallback (it draws a harder block). Such sources now render as an amber "Can't scan" with the cause named and an Open-site link instead of a red Re-check that can only fail again ([1b96ee1], [5e173e4])
- fix(discounts): **the scanner was inventing offers out of navigation links.** The candidate-link list added for deep links let the model turn sale-menu entries into promotions — nike.com reported "Sale Shoes", "Student Discount" and "Military Discount" at high confidence with no number anywhere on the page. An offer now survives only if it carries a promo code, a digit or 折 in its own text, or digit-bearing evidence quoted from the page; when nothing survives and the headline has no percent or code, the scan honestly reports no discount ([1b96ee1])
- fix(discounts): `www.puma.com` 301-redirects to `about.puma.com`, the corporate site, so every scan was reading a page with no shop content and reporting "No discount found". The final URL after redirects is now checked and the mismatch is named, pointing at the regional store instead ([1b96ee1])
- fix(discounts): a JavaScript-rendered storefront returned almost no text and surfaced as a red failure with an unhelpful message. It now says what is actually wrong and reads amber, while keeping Re-check since another path on the same site may render server-side ([2e81b7e])
### Changed
- change(discounts): **default sources are now chosen by what the scanner can actually read**, not by brand. Measured readable characters after the app's own tag-stripping: Marathon Sports 91k, GigaSports 63k, Skechers HK 5.5k, against nike.com/hk at 76 and hk.puma.com at 36 — both JavaScript shells — and the global nike.com page at 2.3k of US stock. GigaSports runs the same platform as Marathon Sports and is the one working route to adidas markdowns ([e460674])
### Added
- feat(discounts): **scan a page you paste in.** Checked in a real browser: adidas.com, adidas.com.hk and fanatics.com refuse even genuine Chrome once it is automation-controlled ("A security issue was automatically detected" / "Access Denied"), so a headless renderer on the server would be blocked too — this is not a fetching problem and cannot be fixed from our side. hk.puma.com is not blocked at all but is purely client-rendered: a server fetch sees 36 characters where the rendered page carries "AUTUMN SPECIAL! 3件6折 | 滿$1500減$200" and "正價2件8折". The user's own browser can read all of them, so the scan endpoint now accepts pasted page content and runs the same extraction on it — pasted HTML keeps offer deep links, plain text works without them. No fetch, so no SSRF surface; the AI quota gate still applies. Verified end to end: pasting PUMA HK's page produced three offers with the headline correctly read as 40% off, since 3件6折 means paying 60% ([1daec53])
- feat(discounts): **custom sources live on the account instead of the browser.** They were localStorage-only, so they never followed the user to another device and a failed write was swallowed in silence. Added `User.discountSources` (nullable Json, migration `20260920000000_add_user_discount_sources`) with a validated, deduped, 50-capped `GET`/`PUT /api/discounts/sources`. The client renders its local copy first, loads from the server, migrates any local-only sources up once, and falls back to this-device-only storage with a visible note when the server is unreachable — a failed save now rolls back and says so ([66c3d60], [5e173e4])
- feat(discounts): source rows show a path hint beside the hostname so two sources on the same host stay distinguishable ([e460674])
### Maintenance
- `safeFetch` exposes the post-validation final URL for redirect detection; per-hop SSRF re-validation is unchanged and was independently verified against the guard's full threat model ([1b96ee1])
- test: 414 tests (was 379); lint unchanged at the 13/11 baseline

## [2026-09-07] — Session: Event Section review — discount deep links, venue detection, shell UX
### Fixed
- fix(discounts): **"低至3折" was shown as "30% OFF"** — the AI reported the 折 number as if it were percent off; N折 means paying N/10 of the price, so 3折 is up to 70% off and 85折 is 15% off. Normalised on the server (`src/lib/discounts/percent.ts`) so the badge is right regardless of what the model returns; "up to" is only added when 低至/最低 sits directly before the number, 10折 is treated as no discount, and evidence quotes are only consulted when the headline itself yields nothing ([16e479b])
- fix(layout): the theme-boot script (`next/script` `beforeInteractive`, placed under `<html>`) tripped React 19's "Cannot render a sync or defer `<script>` outside the main document" warning dozens of times per load, and a curl of the served HTML showed it was queued via `__next_s.push` inside `<body>` rather than hoisted into `<head>` — so it was not actually parser-blocking. Now a plain inline `<script>` inside an explicit `<head>`; verified on a production build that it sits before `<body>` with no queue wrapper. Warning gone in dev ([1084cd4])
- fix(venues): removing a venue from the **shared** `EventVenue` directory was one click, no confirmation, and the control was hover-only so it could not be reached on touch. Now behind `AlertDialog` and visible on small screens; same visibility fix for image deletion ([8aacb0d])
- fix(tickets): tab clicks never wrote `?section=`, so reload/back lost the tab; the mobile tab strip clipped the fifth tab with no affordance; no `aria-label` anywhere in the shell; Category Detection swallowed calendar-fetch failures and showed "Loading…" forever. All four addressed ([56c9d90])
### Added
- feat(discounts): **per-offer deep links.** Candidate links are extracted from the raw HTML (the promo menu lives in `<nav>`, which the text extractor strips) and passed to the AI as a numbered list; the model answers with an index per offer, the server maps index→href and refuses anything not on the page. Items are linked to product pages by name match, without AI. Verified live on marathonsports: the clearance offer now links to `/clearance-sale` ([16e479b], [26d83a4])
- feat(discounts): results persist per source in `localStorage` with a "Checked Nm ago" label and stale styling after 24h (a reload used to wipe every result); validity dates render as a chip and flow into "Add to calendar" with the deep link; scan status is announced via `aria-live`; error text is shown in full instead of behind a hover tooltip ([26d83a4])
- feat(venues): **ticket location detection.** `src/lib/venue-match.ts` matches event location text to the venue directory (EN/ZH normalisation, parenthesised nicknames such as 紅館, exact/alias before bounded containment so "PORTAL" does not match "Kowloon Portal Plaza"); `GET /api/venues/events` groups the caller's accessible events by venue with seat text, ticket URL, ticket-calendar flag and seat-map availability, and lists unmatched locations with placeholders ("Hong Kong", "TBD") filtered out. Match-only by design: the directory is shared across users, so nothing is auto-created and `Event.location` is never rewritten ([e7e26f2])
- feat(venues): each venue card shows upcoming / ticketed / past counts and a "Seat map" badge, expands to the event list with Ticket and Open-in-calendar links, and unmatched locations get a human-confirmed "Add to directory" action. The Import result card flags venues that have a seat map ([8aacb0d], [56c9d90])
### Maintenance
- docs: `docs/event-section.md` — scanner pipeline and contract, 折 table, venue matching rules and API shape, theme-boot rationale, test map
- test: 372 tests (was 286); lint unchanged at the 13/11 baseline

## [2026-07-26] — Session: full-project audit, mobile calendar fix, suite repair
### Fixed
- fix(calendar): phones were stuck in `dayGridMonth` with no way out — `isMobile` can only resolve after mount (matchMedia needs `window`; guessing during SSR would desync hydration) but FullCalendar reads `initialView` once at construction, so the mobile default never reached it, and the mobile `headerToolbar` shipped no view-switcher buttons either. The view is now driven imperatively via `getApi().changeView()` on breakpoint resolve/cross, guarded by a `lastBreakpointRef` so a deliberately-chosen view isn't reset by unrelated re-renders or same-side resizes. Mobile also gets a `footerToolbar` switcher (listWeek/dayGridMonth/timeGridDay) on its own row. Covered by 6 regression tests; verified meaningful (4 of 6 fail with the fix stripped) ([c526139])
- fix(calendar): the mobile CSS block was *shrinking* every toolbar button to ~26px at exactly the breakpoint where input is touch — now a 40px minimum, along with the mobile-only sidebar close button, mini-calendar month arrows and day cells, all enlarged on touch only so desktop density is unchanged. 40px is deliberate: past WCAG 2.5.8's 24px floor, while two toolbar rows at a full 44px would eat too much phone viewport ([c526139])
### Security
- fix(security): **IDOR — any user could overwrite any other user's event.** `tickets/update` accepts several event ids per request but authorized only `eventId`; `saleEventId`, `presaleEventId` and the `saleEventIds` values reached `prisma.event.update` with a bare `where: { id }`. Every id is now authorized up front in one batched query, so a partially-applied update isn't possible either. Deliberately reuses the app's existing write predicate (owner **or** collaborative-share editor) rather than an owner-only check, which would have broken legitimate shared editing — a test asserts a collaborative editor can still update ([1a2d3e4])
- fix(security): **SSRF — `tickets/refix` fetched a completely unvalidated URL**, taken from a user-settable event description, so storing `Ticket URL: http://169.254.169.254/…` made the server request cloud metadata. The guards on the two sibling scraping routes were also bypassable: no DNS resolution, no IPv6, no 169.254 block, and `fetch` follows redirects by default so an allowed URL could 302 to an internal target unchecked. New `src/lib/safe-fetch.ts` guards all three — protocol allowlist, DNS resolution rejecting private/loopback/link-local/CGNAT across v4 and v6 including IPv4-mapped forms, manual redirect handling that re-validates every hop, and a streamed 5 MB cap. `tickets/*` went from zero tests to 51 ([1a2d3e4])
- **Still open:** there is no rate limiting anywhere in the API, which compounds the credentials-login and password-change exposure. Needs a shared store (Upstash/Vercel KV) — a deployment decision, not a code one

### Added
- feat(calendar): hiding the `event-reminders` calendar now clears the category and location filters, which only narrow ticket-derived events — leaving them applied showed an empty calendar with no visible cause. Filters are snapshotted with the calendar list so a failed PUT restores both together, and the restore is skipped on load while the calendar is hidden (covers hiding it on one device and opening the app on another) ([90f7dea])
- feat(tickets): long AI scrapes are cancellable. There was no `AbortController` anywhere under `src/components/tickets`, so a hung 10-30s call left no recovery but a page reload — which also discarded the typed URL. Adds a Cancel button that preserves the URL, a 45s timeout with its own distinct message, a Retry action on the error card, and aggregate progress for the (still deliberately sequential) "Check all" ([b6253a3])

### Fixed
- fix(events): **the event modal silently destroyed data three ways** — delete fired immediately with no confirm or undo; toggling "All day" off recomputed start/end from the *current wall clock* rather than the user's times, so a mis-tap rewrote a real event; and Sync replaced the `event` prop, re-running the init effect and wiping unsaved edits. All three shared one cause (form state scattered across ~20 `useState`s plus a giant init effect), so they're fixed by extracting `useEventFormState`, which also gave the modal its first unsaved-changes guard. Undo re-POSTs and therefore does **not** preserve the original id — bookmarks and related-event links keyed on it aren't restored ([62592c9])
- fix(theme): the theme was applied in a post-mount effect, so every load for every user painted the default light theme and then flipped; OS-dark users saw a light→dark flash every visit. A `beforeInteractive` inline script now applies it during HTML parsing. Anti-drift is structural rather than disciplinary: the script embeds `applyThemeToDocument.toString()`, so there is no second implementation to keep in sync — verified against a production build that the minified function stays self-contained with no downlevel helper injected. Also fixes a stale-server-GET race that overwrote fresh theme choices, and a swallowed PUT failure ([dec42ec])
- fix(ui): ~8 mutations never checked `res.ok`, never rolled back, and never reported failure. Worst was `removeMember`, which dropped a collaborator from the list regardless of the response — a *failed access revocation* looked identical to a successful one. New `src/lib/mutate.ts` wrapper applied across calendar visibility, add/rename/delete/leave/duplicate/sync, share enable/disable and Google import ([d10712f])
- fix(ui): `WorldCupSection` had 16 raw colours and zero `dark:` variants, hardcoding `-400` shades as if always rendered dark. Retheme onto explicit light/dark `--wc-*` properties. Root cause of the wider class: no `--success` token existed, so every success message hand-rolls `green-500/600` — now added with contrast computed rather than eyeballed (5.19:1 light, 8.50:1 dark), which also caught the provisional-slot amber failing AA at 4.13:1 due to an opacity modifier ([52d8fe7])
- fix(reminders): reminders were tracked in `sessionStorage`, so they re-fired in every open tab and again after any reload. Moved to `localStorage` with `BroadcastChannel` cross-tab coordination and 24h pruning; lead time is now configurable instead of a hardcoded 10 minutes (settings UI to follow). Web push is deliberately not included ([0d61009])
- fix(worldcup): `LIVE_WINDOW_MS` was duplicated across two files and set to 2h, so a knockout match with extra time and penalties was marked "FT" while still being played — centralized, with a longer knockout window ([52d8fe7])

### Maintenance
- test: repaired the suite — was 59/75 with 6 of 9 files red, and 40 `tsc --noEmit` errors; now 81/81 across 10 files with tsc clean. Three independent causes: `tsconfig` never declared `vitest/globals` despite `test.globals: true` (36 errors, tests themselves fine); the route tests predated the calendar-sharing feature so mocks lacked `calendarMember` and the current `members`/`shareToken`/`shareMode` response shapes; and `worldcup-results.test.ts` still asserted 16 R32 matches after `VERIFIED_KNOCKOUT_TEAMS` was deliberately extended to the full 32-match bracket (73–104). `vi.mock` calls also moved out of the shared helper into each test file, since vitest hoists them per-file. No tests skipped, deleted, or weakened — ownership `where`-scoping expectations preserved, one error-message assertion now stricter, and no World Cup results invented ([d550ba6])
- docs: full-project audit (10 parallel review workers + 1 adversarial verifier) written up for review — 2 confirmed-exploitable vulnerabilities, build health, ~120 findings across UX, a11y, performance and design-system consistency. Report at `3-review/inbox/2026-07-26-event-calendar-full-audit.md` in the collaboration vault. **Open and unfixed:** the IDOR in `tickets/update` and the SSRF in `tickets/refix`

## [2026-07-20] — Session: RPD-aware AI model cascade
### Added
- feat(ai): the Gemini cascade is now aware of free-tier DAILY quotas (RPD) — the binding limit in practice: calls are tiny (~3k tokens) and spread out, so RPM/TPM never spike, but the ~20 req/day caps on flagship flash models ran out (AI Studio showed 31/20 on 3.5-flash, 22/20 on 2.5-flash-lite). New `AiModelUsage` table (migration `20260720000000_add_ai_model_usage`) keeps one global per-model counter keyed to Google's Pacific-midnight reset; every cascade (scrape, aiExtractJson, classify, description, grounded World Cup) now orders models by remaining daily headroom — models under an 80% soft reserve first in priority order, past-reserve models as last resort, exhausted ones skipped — so load spreads DOWN the cascade before any model hits its wall, and no doomed 429 is burned at the head of every call. A per-DAY 429 from Google marks the model spent until Pacific midnight ("trust Google's verdict"); if every model reads exhausted the full list is returned as a fallback (stale counts must not disable AI entirely)
- feat(ai): scrape-extraction cache — AI results are stored in a new `AiScrapeCache` table keyed by sha256(prompt version + url + extracted page text) with a 30-day TTL (migration `20260720000001_add_ai_scrape_cache`). Sync re-scrapes every ticket page on each check; when the page content is unchanged the prompt would be identical (temperature 0), so the stored result is reused at ZERO Gemini requests and without touching the user's daily app quota — verified the timable page text extracts byte-identical across fetches a day apart. Any content change or `EXTRACT_PROMPT_VERSION` bump changes the hash → fresh AI call. Follow-up enrichments (classify-fallback category, AI-composed description) are patched into the cache entry so repeat scrapes skip those calls too
- feat(ai): the extraction prompt now REQUIRES `description` and `category` (never null, composed from extracted facts) — previously a single scrape could cost up to 3 requests (extract + classify fallback + description fallback); one elaborated call now returns everything, with the fallbacks kept as rare safety nets
### Fixed
- fix(ai): `gemma-4-26b-it` does not exist (ListModels: real id is `gemma-4-26b-a4b-it`) — that cascade rung 404'd on every call; corrected. The Groq fallback's `llama3-8b-8192` is decommissioned and its 8k context couldn't fit a CJK-heavy page anyway — swapped to `llama-3.3-70b-versatile` (128k ctx); OpenAI-compatible fallback `max_tokens` raised 2048 → 4096 so many-window events don't truncate
- fix(ai): `parseJsonLoose` now tries balanced `{…}` blocks LAST-first and repairs truncations properly (drops a dangling partial member, closes unterminated strings and nested `{`/`[` with matching brackets) — gemma-4-26b-a4b-it leaks its reasoning as text that ECHOES the prompt's JSON schema as the first balanced block before emitting the real object last; first-block-wins would have returned the schema echo as data
### Maintenance
- docs(ai): models.ts documents why tempting idle-quota models must NOT be added (verified by live calls): the Live models (`gemini-3.1-flash-live-preview`, `gemini-3.5-live-translate-preview`) only support `bidiGenerateContent` (WebSocket Live API), and `antigravity-preview-05-2026` 400s with "This model only supports Interactions API" despite ListModels advertising generateContent

## [2026-07-19] — Session: reference URL sync source & manual data ops
### Added
- feat(bookmarks): bookmark popover pagination — 8 rows per page in date order (upcoming soonest-first, ended on the tail pages) with a Prev/Next footer + page indicator, shown only when needed; reopening resets to page 1
- feat(events): "Additional Info / Reference 補充連結" URL field on events — new nullable `Event.referenceUrl` column (migration `20260718162000_add_event_reference_url`), editable in the event modal, saved through the events API. When set, Sync scrapes THAT page (e.g. a later-announced per-station ticketing site) instead of the description's Ticket URL, while the scraped ticket is re-anchored on the canonical Ticket URL so diff lookup, sale-event updates and related-event grouping stay intact; the diff route also accepts an `eventId` fallback anchor for events with a reference URL but no Ticket URL line ([8932cc5])
### Fixed
- feat(tickets): sale windows without an explicit close (a 1-day 預訂, a 公開發售 開始 row) now create/update their ⭐/🎫 reminder as a 1-day event (open → 23:59) instead of an arbitrary 2h/1h block; the Sync update path now also honours ranged windows' endDate/endTime, which it previously ignored ([d2c78c5])
- fix(tickets): same-day Timable sale windows (open and close on one day) show as a single on-sale moment in the ticket panel, not a redundant range ([e2f289c]); likewise open-ended 開始 rows whose Remix `endDatetime` is just the show day (Timable's "on sale until the event") are 1-day windows, not a range spanning months to the concert — only a close BEFORE the show (e.g. a lottery application window) counts as a real range
- fix(tickets): Timable sale windows now come from the page's Remix `ticketing[]` structured data (vendor name, 預訂/公開發售 type, exact HKT start–end) instead of the text-scan + AI guesswork — the 808 HI RECORDINGS scrape had shown "膠紙座" (the page's organizer channel) as the 預訂 vendor and dropped the Trip.com window entirely (the text scan's fixed vendor list missed hopestar/Trip.com and its date-only dedupe collapsed same-date vendors). When this complete source is present, AI platform/sale-window supplements are skipped ([99d0902])
- fix(tickets): the AI-prompt sentence splitter no longer severs domain-style vendor names mid-token ("Trip.com" → "Trip." + an orphaned sale row); prompt now also warns that a name beside 訂閱人數 subscriber counts is the organizer channel, not a sale vendor ([99d0902])
- fix(calendar): selecting the "Hong Kong" location chip no longer hides events whose location is written only in Chinese (e.g. "MOM Livehouse, 香港北角…") — the filter now matches title+location against the same `LOCATION_RULES` the sidebar counts use (shared `src/lib/location-tags.ts`), with substring match kept as fallback ([5239670])
- fix(ai): a stray trailing `}` in Gemini JSON-mode output (LLDream106 scrape) made the salvage parser return `{}` — the whole extraction (sale windows/prices/platforms) was silently dropped and Sync only showed meta-derived fields. `parseJsonLoose` now extracts the first balanced `{…}` block (string-aware brace scan); the scrape route's two inline parser copies now reuse it
- fix(ai): thinking-token starvation truncated AI extractions — gemini-3.5-flash spent ~1960 of the 2048 maxOutputTokens on hidden reasoning, leaving ~70 tokens of JSON (finishReason MAX_TOKENS); the salvaged fragment silently lost `saleDates`/`venueRuns` (title-only Pokémon RUN 30 scrape, missed 最速先行抽選 windows on Sync). Now `thinkingBudget: 0` for thinking-capable pool models (new `thinking` flag; Gemma skipped) + cap raised to 8192 — verified: RUN 30 → 9 venue runs, LLDream103 → 4 ranged lottery windows
### Maintenance
- data: LoveLive Link Live Dream ～103期卒業公演～ (Budokan, 2027-01-23/24) — appended 最速先行抽選 ticket info (prices / eplus / Day.1+Day.2 application windows) to the event description in the app's own field formats, and created two ⭐ sale-ticket reminder events spanning the JST application windows (Day.1: 10/14 12:00〜11/8 23:59, Day.2: 9/25 12:00〜11/8 23:59) — the AI scrape had missed the windows (page is server-rendered; extraction verified fine — model nondeterminism)
- data: Pokémon RUN 30 (2026–2027 APAC tour) — created 9 all-day station events (Philippines, Taichung, Kaohsiung, Singapore, New Taipei, Malaysia, Jakarta, Thailand, Hong Kong) on event-reminders, each with the full 📍 tour schedule and Ticket URL for related-event grouping; venues TBD for MY/TH to be filled via the new reference URL field

## [2026-07-17] — Session: event bookmarks
### Added
- feat(tickets): `artist` field end-to-end — the AI scrape now extracts the headlining performer/group (e.g. "Bruno Mars", not the tour name), shown as an editable "Artist 演出者" field in the ticket import UI, stored in a new `Event.artist` column (migration `20260717000001_add_event_artist`), and editable in the event modal
- feat(calendar): category emoji prepended to event titles on the calendar grid, list view and day panel (reuses the CATEGORY_LABELS emoji via `CATEGORY_EMOJI`) — events on the one-color ticket calendar are now tellable apart at a glance (🎵 concert vs 🖼️ exhibition …); World Cup matches keep their own ⚽/🔴 marker
- feat(calendar): 📍 venue shown on events — all-day/banner events (e.g. six same-titled Bruno Mars venue runs), the list view, and week/day cells display the first segment of the location so tour stops are distinguishable on the grid
### Fixed
- fix(tickets): the AI prompt now extracts sale windows as start–end RANGES directly — "FC最速先行：10月13日(火)17:00〜10月18日(日)23:59" becomes one entry with date/time (open) + endDate/endTime (close), instead of only the open moment. Flows into the ranged display, ranged sale-reminder events, and year repair
- fix(tickets): repair AI-guessed years on sale dates — JP pages print sale windows without a year ("6月29日(月) 12:00〜"), so the AI invented one (2025 for a Jan-2027 tour). Deterministic fix bumps the year while the date is >60 days past and stays before the event (2025-06-29 → 2026-06-29); garbage dates (a 0570-… phone number parsed as year 570) are dropped. Prompt now also tells the model how to infer year-less sale dates
- fix(tickets): sale windows sharing one label (e.g. a lottery's open + close rows both titled オフィシャル1次抽選先行) merge into a single ranged window "2026-06-29 12:00 – 2026-07-11 23:59" — shown as a range in the ticket UI and created as ONE sale-reminder event spanning the application period instead of two duplicate reminders
- fix(tickets): multi-day date ranges (venue runs, multi-night runs) now end at 23:59 of the last day in the source timezone instead of a default noon UTC — the calendar banner always covers the full range
- fix(bookmarks): the "Bookmarked" sidebar section now always shows (with a how-to hint when empty) instead of being hidden until the first bookmark — it was undiscoverable
### Changed
- feat(tickets): "View calendar" after adding a ticket now deep-links to the created event (`/?event=<id>&date=…`) — the calendar opens on the event's month with its detail modal up, instead of landing on today
- feat(bookmarks): moved the bookmark list from the sidebar to an always-visible 🔖 button in the calendar header (next to the theme switcher, mobile too) — opens a popover with the upcoming count on the badge; clicking an entry jumps to and opens the event. Replaces the sidebar section
- feat(bookmarks): quick 🔖 toggle on each day-panel event row — bookmark/unbookmark straight from the day popup without opening the event modal
- feat(bookmarks): per-user event bookmarks — new `EventBookmark` join table (a join table rather than a flag on Event, so bookmarking an event on a shared calendar never affects other members), with migration `20260717000000_add_event_bookmark`
- feat(bookmarks): bookmark toggle in the event modal header (🔖 next to the title) — available to read-only viewers of shared calendars too, since a bookmark is per-user and doesn't modify the event; optimistic UI with revert on API failure
- feat(bookmarks): "Bookmarked" sidebar section on the homepage listing bookmarked events across ALL calendars (not just the visible month) — upcoming events first with their date, past events sink to the bottom crossed out with an "Ended" badge; clicking an entry opens the event modal and navigates the calendar to its date
- feat(bookmarks): API — `PUT /api/events/[id]/bookmark` (idempotent set/unset, read-access required) and `GET /api/events/bookmarks` (compact list with calendar name/color; hides bookmarks on calendars the user has since left)

## [2026-06-29] — Session: verified World Cup results & knockout scoring
### Added
- feat(worldcup): verified results source-of-truth (`src/lib/worldcup-results.ts`) — transcribed group A–L scorelines that ALWAYS override AI-grounded scores, both on refresh (POST) and at read time (GET). Fixes wrong AI scores; corrected standings flow through `resolveKnockout`, so the Round-of-32 schedule now auto-resolves to the real qualified teams (e.g. Germany vs Paraguay, Portugal vs Croatia)
- feat(worldcup): separate refresh buttons per stage — "Refresh group scores" on the Group Stage tab and "Refresh knockout scores" on the Road to Trophy tab (`?scope=group|knockout` on the API; a scoped refresh never drops the other stage's cached data)
- feat(worldcup): the knockout refresh now also **renames the calendar events** to real teams — R32 placeholders ("C組冠軍 vs F組亞軍") resolve immediately from the official map, and later rounds rename as winners are confirmed. A fixed `KNOCKOUT_FEEDERS` map is the bracket tree's source of truth, so renaming a title never breaks the structure. Runs on the button and the daily cron
- feat(worldcup): winner propagation — clicking "Refresh scores" advances the bracket. `propagateKnockout` fills each later-round slot ("M73勝者") with the team that actually won its feeder once that match is scored (penalty `winner` honoured), so the graph fills round-by-round as results land. The refresh also resolves and fetches scores for each newly-decided round, not just R32
- feat(worldcup): knockout bracket now shows scores and dims the losing side (winner gets the trophy + bold score, loser fades) — `getKnockoutScore`/`knockoutWinner` keyed by FIFA match number, with penalty-winner support; empty until matches are played (no fabricated scores)
- feat(worldcup): the score-refresh (B) now also fetches knockout Round-of-32 scores via AI — R32 fixtures are resolved to real teams from the standings, sent to the grounded model (numbered 1000+matchId), stored in the snapshot's `knockout[]`, and rendered in the bracket. Verified results (A) always override the AI snapshot (`mergeVerifiedKnockout`, applied in GET + POST). Deeper rounds resolve via the verified file until winner-propagation exists
- feat(worldcup): daily background score refresh (layer A) — `GET /api/worldcup/cron` runs the shared refresh engine server-side and writes the snapshot straight to the DB (live, no redeploy), scheduled 07:00 UTC = 15:00 HKT via `vercel.json`. Guarded by `CRON_SECRET`; target account via `WORLDCUP_CRON_USER_EMAIL`. Verified results still override the AI scores. Docs: `docs/worldcup-scores.md`
- refactor(worldcup): extract the refresh pipeline into `src/lib/worldcup-refresh.ts` (`refreshWorldCupScores(uid)`) so the manual POST and the cron share one code path
- chore(worldcup): reusable `.claude/workflows/worldcup-2026-results.js` — a multi-agent fetch→adversarial-verify→synthesize workflow that pulls group + knockout results from Wikipedia (re-run on later matchdays to refresh)
- chore(worldcup): `scripts/apply-worldcup-knockout-teams.ts` — rewrites R32 knockout calendar-event titles from placeholder slots to the real teams from `VERIFIED_KNOCKOUT_TEAMS` (so the calendar/search match the bracket); idempotent, dry-run by default (`--apply` to write, `--email` to target a user). Later rounds keep their "M73勝者" placeholders
- test(worldcup): cover the verified-override merge (verified beats AI, standings recompute) and the knockout winner/score helpers
### Changed
- feat(worldcup): the AI score prompt now points the model at the zh-yue knockout page (https://zh-yue.wikipedia.org/wiki/2026年FIFA世界盃淘汰賽) as the preferred knockout-results source; the Road to Trophy tab shows the "Updated · via <model>" badge too (previously only the Group Stage tab)
- feat(worldcup): sharper AI score prompt — explicitly handles knockout ("KO M<n>") matches and asks for the penalty-shootout `winner` after a draw; the refresh now captures that `winner` into the snapshot so AI-sourced knockout results propagate winners up the bracket (not just verified ones)
- refactor(worldcup): the scores API merges verified results over the AI snapshot in both GET and POST via `mergeVerifiedGroups`
### Fixed
- fix(worldcup): correct the M75/M76 penalty winners — 德國 lost 3–4 to 巴拉圭 and 荷蘭 lost 2–3 to 摩洛哥 (I had both backwards). Winners now propagate correctly (M90 = 加拿大 vs 巴拉圭). Confirmed against the zh-yue knockout page
- fix(worldcup): correct the Round-of-32 calendar schedule — kickoff times + venues were attached to the old match-number mapping (e.g. 科特迪瓦/挪威 and 法國/瑞典 had their times & venues swapped). New `VERIFIED_KNOCKOUT_SCHEDULE` (UTC kickoff + venue per match, from the SI schedule) is applied to the events by `apply-worldcup-knockout-teams.ts` (now also sets startTime/endTime/location). Not wired to the refresh button, per request
- fix(worldcup): add the verified Round-of-32 results played so far (M73 南非 0–1 加拿大, M74 巴西 2–1 日本, M75 德國 1–1 巴拉圭 4–3 pens, M76 荷蘭 1–1 摩洛哥 3–2 pens) to `VERIFIED_KNOCKOUT_SCORES`. The AI refresh was returning null for these, so scores never showed and winners couldn't advance; the verified layer now drives scores → dim-loser → winner propagation (M90 = 加拿大 vs 德國) → event renaming, deterministically
- fix(worldcup): lay out the knockout bracket by the real feeder tree instead of by match number — `buildBracket` now derives each match's vertical order and left/right half from the bracket tree (parsed from the "M73勝者" links, rooted at the Final), so matches that meet are adjacent and the two halves are the actual semifinal sub-trees (e.g. M81–84 now sit in the same half as M73–77). Matches the official wiki layout; falls back to match-number order when no tree is present
- fix(worldcup): correct the Round-of-32 bracket map — the seed's per-match-number slot mapping (from the EN article) put the wrong pairing under each number, so the R16 matchups were wrong. Added `VERIFIED_KNOCKOUT_TEAMS` (official zh-yue bracket, keyed by match number) that overrides the resolved R32 teams in the display and in AI score lookups (`getKnockoutTeams`). The R16→Final feeder tree was already correct
- fix(worldcup): correct four group J/K/L scorelines that were transcribed from the wrong AI snapshot — re-fetched from Wikipedia (K 剛果民主共和國 vs 烏茲別克 0-1 → 3-1, flipping the third-place qualifier from Uzbekistan to DR Congo; J 阿爾及利亞-奧地利 2-2 → 3-3; J 約旦-阿根廷 1-2 → 1-3; L 克羅地亞-加納 1-0 → 2-1)
- fix(worldcup): tournament-progress bar fill now aligns with the stepper dots (`(liveIdx + 0.5 + stageFrac)/n`) so an in-progress stage fills through its own dot — previously the fill stopped short of the live "R32" dot

## [2026-06-22] — Session: cross-page UI/UX polish
### Added
- feat(auth): reusable `PasswordInput` with an inline show/hide toggle (aria-labelled, keyboard-reachable, never submits the form) — wired into login, register and the Settings "Change Password" fields; register also shows a live "Passwords match" hint
### Changed
- a11y(forms): inline error/status messages on login, register, Settings, Google-connect and join are now `role="alert"` so screen readers announce them
- feat(ui): subtle, consistent entrance animation (fade + slide/zoom) across the standalone pages — login, register, Google-connect steps, join, 404 and error boundary — gated by `prefers-reduced-motion`
- feat(join): invite page now uses lucide icons (broken-link / check / spinner) instead of ad-hoc emoji, matching the rest of the app; join button shows a spinner while loading/joining
- feat(meta): browser-tab titles via a layout `title.template` ("<Page> · Event Calendar"); added Settings metadata and aligned the tickets title to the template
### Fixed
- fix(auth): `PasswordInput` now honours `disabled` — the show/hide toggle greys out and stops responding in lockstep with the field instead of staying clickable
- fix(auth): login's "Sign in" and "Continue with Google" buttons disable each other while either is pending, preventing a double auth attempt
- fix(google-connect): show a "No calendars found on your Google account" message instead of a blank list when the account has none

## [2026-06-21] — Session: World Cup theme rename & match-day UI
### Added
- feat(app): friendly 404 (`not-found.tsx`) and a root error boundary (`error.tsx`, Next 16 `unstable_retry`) with try-again / back-to-calendar actions ([0296e1c])
- feat(calendar): actionable empty state in the day detail panel — icon + "Nothing planned" copy + an inline "Create event" button ([2714012])
- feat(worldcup): the tournament progress bar's in-progress segment fills by how far "today" is through that stage's fixture day-span (grows across the ~2-week group stage), with a "Day X of Y" badge + per-step caption ([7cb17f3])
- feat(worldcup): browser-tab flair under the World Cup theme — favicon swaps to ⚽ and the tab title shows the live match or next-kickoff countdown (restored when the theme is off) ([f8b5289])
- feat(worldcup): decorative pennant bunting strip under the banner (gently swaying triangular flags) for a stadium feel ([f8b5289])
- feat(worldcup): pulsing "LIVE" badge + gleaming trophy on the Event Section's World Cup nav item during the tournament window ([cad6a1b])
- feat(sidebar): Location and Category filters stay compact as they grow — a reusable `TagFilter` shows the first 8 chips and tucks the rest behind a "+N more" / "Show less" toggle, always keeping the active chip visible ([9916f57])
- feat(worldcup): live tournament stage tracker in the World Cup section header — a shimmering progress bar plus a Groups → R32 → R16 → QF → SF → Final stepper derived from fixture kickoffs (past stages fill, the in-progress stage pulses with an "in progress" badge, upcoming stages dim); gentle gleam on the header trophy ([719859c])
- feat(worldcup): live match-day banner strip — countdown to the next kickoff (or a pulsing "LIVE" chip during a match), a "today" match count, and the supported team's next fixture; plus slow-drifting pitch stripes over the banner. New `use-worldcup-matches` hook + `WorldCupBannerExtras` ([bacaba4])
- feat(worldcup): themed calendar match cells — World Cup fixtures show flagged team names and a ⚽ marker (🔴 + gentle pulse on match day) across month/week/list views ([bacaba4])
- feat(mascot): national-flag "MATCH DAY" pennant when the supported team plays today, and a confetti burst on the GOAL cheer ([bacaba4])
- feat(theme): pitch-stripe swatch with a ⚽ for the World Cup option in the theme switcher; shared `src/lib/team-flags.ts` (team name → flag emoji) ([bacaba4])
### Changed
- refactor(theme): rename the event theme label "Football" → "World Cup" (id stays `worldcup`, so no data/storage migration); sharpened description ([bacaba4])
- chore(a11y): all new World Cup animations (pitch drift, match pulse, confetti) respect `prefers-reduced-motion` ([bacaba4])
### Fixed
- feat(event-modal): a "Swap" button appears beside the end-before-start error to auto-correct the date order; the modal footer stacks on mobile (secondary actions wrap, primary Cancel/Save right-align) instead of overflowing one row ([e7b6bad])
- fix(ux): keyboard focus ring on mini-calendar dates; full location on hover in the day panel; clearer active search-result highlight with always-visible ↑↓/↵/esc hints; event modal now shows the device's real timezone instead of a hardcoded "UTC" ([251fb81])

## [2026-06-20] — Session: World Cup best-thirds, candidate labels & mobile
### Added
- feat(worldcup): official best-third slot table (THIRD_PLACE_SLOTS — match→group-set from the 2026 knockout bracket); the Road to Trophy now labels an unresolved third-place slot with all its possibilities, e.g. "A/B/C/D/F組第三名", with a tooltip naming the candidate groups ([89905dc])
- feat(worldcup): "Best Third-Placed Teams" block atop Group Stage — all 12 third-placed teams ranked (Pts → GD → GF) with the top 8 highlighted and a cut-off line ([89905dc])
- feat(worldcup): early-clinch detection (clinchedPositions) — a team that has mathematically locked a group position before its group finishes is flagged with a green check ("clinched Nth — can't be caught"), and the Road to Trophy confirms those winner/runner-up slots early ([6b00e52])
- feat(worldcup): "?" help tooltip on Best Third-Placed Teams explaining the Pts → GD → GF order and the fair-play / FIFA-ranking tie-break ([af9f088])
- feat(calendar): stronger, theme-agnostic "today" highlight — primary inset ring on the cell plus a filled date-number pill ([af9f088])
### Changed
- refactor(worldcup): group standings now use the 2026 FIFA tiebreaker order — head-to-head (pts/GD/GF) precedes overall goal difference, and drawing of lots is removed ([6b00e52])
### Fixed
- fix(worldcup): best-third candidate groups are taken from the official table by match number, so they're correct even when the imported fixture title encodes the set wrongly or generically ([89905dc])
- fix(tickets): Event Section is now usable on mobile — nav is a horizontal scrollable strip on small screens (vertical sidebar on md+), the body stacks, and the header wraps ([9a435bb])

## [2026-06-15] — Session: AI model pool, scrape reliability & token cuts
### Added
- feat(scrape): parseRemixEvent() reads structured event data from a Remix app's window.__remixContext (Timable etc., which ship no JSON-LD) — venue, end date/time and slots are now extracted deterministically with zero tokens, folded into extractMeta behind JSON-LD/OG ([154c4f2])
- feat(scrape): AI-composed descriptions — when the page yields only a keyword/tag dump (isKeywordSoup) or nothing, a small gated lite-model call writes one clean sentence from the trusted facts; main prompt also asks for a real sentence, never a tag list ([154c4f2])
### Changed
- refactor(ai): consolidated four drifting per-feature Gemini model arrays into one shared pool (src/lib/ai/models.ts) with a ModelPool class exposing .cascade()/.grounded()/.lite(); client.ts, scrape, classify and World Cup all derive their lists from it ([9441526])
- perf(worldcup): score refresh now grounds only kicked-off, not-yet-final fixtures and reuses cached finals (was all 72 every click) — far fewer tokens, no quota spend when nothing changed ([602c600])
### Fixed
- fix(scrape): request timeouts (30s) on the Gemini/OpenAI-compatible calls and timeout/abort errors now classed transient, so a stalled model falls through to the next provider instead of hanging the cascade or bailing to OG-meta ([154c4f2])

## [2026-06-13] — Session: World Cup polish (deep-link, bracket zoom, rally friends)
### Added
- feat(worldcup): the "View matches" banner CTA now opens the World Cup section directly (/tickets?section=worldcup) ([64cfbeb])
- feat(worldcup): Road to Trophy bracket fits the whole tree to the viewport by default, with enlarge/minimise (+/−) and Fit-to-width controls ([64cfbeb])
- feat(worldcup): finished group matches (past kickoff) are colour-distinguished — a score pill when known, an FT badge otherwise; upcoming matches show kickoff time ([64cfbeb])
- feat(mascot): the ball juggle pops roughly twice as high; seldom "rally" mode where the mascot waves a team-coloured flag, beats a drum and cycles support chants ([ca617ab])
- feat(mascot): 1–2 supporting friends pop in to cheer during a rally, then vanish in a Pokémon-style white flash when it ends ([ca617ab])
### Fixed
- fix(banner): announcement reappears on every refresh/login (dismissal is in-memory only) ([b0425a9])

## [2026-06-13] — Session: World Cup hub, mascot kit & timezone
### Added
- feat(worldcup): World Cup tab in the Event Section — group standings (rank/P/W/D/L/GD/Pts) + fixtures and a two-sided "Road to Trophy" knockout bracket converging on the centre Final, all parsed deterministically from existing calendar events ([410f7a1])
- feat(worldcup): "Refresh scores (AI)" button — Gemini grounded with Google Search fetches live group-stage scores; standings computed server-side; results mapped to fixtures by number so name/order/locale drift can't zero the table; cached in a global WorldCupScores singleton ([410f7a1])
- feat(worldcup): per-match "add to calendar" button with a calendar picker (group fixtures + bracket matches) ([410f7a1])
- feat(ai): callGeminiGrounded — Gemini call with google_search grounding, reusing the existing geo-bypass proxy/base-URL and lenient JSON parsing ([410f7a1])
- feat(mascot): mascot now paces and chases a ball (arc kicks, wall bounces) and periodically juggles it up and down; draggable with persisted position; wears the kit of the user's supported team ([3809d39])
- feat(theme): first-run TeamPicker dialog to choose the team you support (mascot wears its kit), changeable in Settings; favouriteTeam + display timezone (default GMT+8) added to the theme with a timezone selector ([7a80f5b], [3809d39])
### Fixed
- fix(banner): the World Cup announcement now reappears on every refresh/login — dismissal is in-memory only instead of persisted to localStorage ([b0425a9])

## [2026-06-13] — Session: World Cup football mascot
### Added
- feat(theme): pixel-art football mascot peeking from the bottom-left corner while the ⚽ Football event theme is active — idle bob, cheers "GOAL!" on click, decorative (pointer-events-none) ([e97758d])

## [2026-06-13] — Session: richer evidence-backed discount detection
### Added
- feat(discounts): deal detection now extracts confidence, categories on sale, every distinct offer (discount %, promo code, min spend, audience), and evidence — short exact quotes from the page proving WHY a deal was flagged ([ab3a79a])
- feat(discounts): redesigned deal card — discount headline + confidence badge, copy-to-clipboard promo codes, "N days left" countdown, category chips, per-offer breakdown, and a collapsible "Why this was flagged" evidence section ([ab3a79a])
### Changed
- feat(discounts): add-to-calendar event description now includes offers and categories ([ab3a79a])

## [2026-06-13] — Session: reliable discount detection (no headless browser)
### Fixed
- fix(ai): Gemini extraction set to temperature 0 — discount detection was flip-flopping (clear sale page returning hasDiscount true then false) because of the default high temperature; the promo text is already in the static HTML, so no headless browser is needed ([6bb0e5b])
- fix(ai): parseJsonLoose recovers the outermost JSON object when the model prepends a text preamble ([6bb0e5b])

## [2026-06-13] — Session: bypass Gemini geo-block (proxy / base-URL)
### Added
- feat(ai): GEMINI_BASE_URL (reverse-proxy override) and AI_PROXY_URL (forward http(s) proxy, falls back to HTTPS_PROXY/ALL_PROXY) to route around Gemini's regional block ("User location is not supported", HTTP 400 in HK); uses undici's version-matched fetch when proxying ([c2e9aa1])
### Changed
- chore(ai): drop two Gemini model ids that 404 on the v1beta generateContent endpoint, trimming wasted cascade hops ([c2e9aa1])
### Fixed
- fix(theme): ThemeSwitcher dropdown crash — labels wrapped in DropdownMenuGroup ([c3d8828])

## [2026-06-13] — Session: PWA install prompt, theme indicator, scan logging
### Added
- feat(pwa): installable app — manifest (standalone, theme color, SVG + maskable icons), minimal network-passthrough service worker (prod-only registration), and a mobile "Add to Home Screen" prompt (Android one-tap via beforeinstallprompt; iOS Safari manual steps; dismissible with 14-day cooldown) ([f0b82a9])
### Changed
- feat(theme): top-right ThemeSwitcher now mirrors the current selection exactly — event-theme emoji+label when active, else accent swatch+name — matching Settings ([61fbcd2])
### Fixed
- fix(theme): ThemeSwitcher dropdown labels wrapped in DropdownMenuGroup — base-ui requires GroupLabel inside a Group; opening the menu previously crashed the calendar page ([c3d8828])
- fix(discounts): detailed backend logging for scan failures — full AI provider cascade per attempt, fetch blocks (403), and thin content — so failures are diagnosable in the server console ([61fbcd2])

## [2026-06-13] — Session: Event themes + customizable site banner
### Added
- feat(theme): event themes — seasonal accent skins (extensible registry), ships ⚽ Football/World Cup; top-right ThemeSwitcher with light/dark/system + event picker; defaults everyone to the World Cup skin ([cbd8cd9])
- feat(banner): dismissible site banner announcing live events — World Cup preset with stadium image + gradient fallback; full editor in Settings → Site Banner (toggle, preset, live preview, title/subtitle/image/CTA) ([cbd8cd9])
### Changed
- refactor(calendar): FullCalendar height is now container-based (height=100%) so the banner never causes overflow ([cbd8cd9])

## [2026-06-13] — Session: Discount Sale section + shared AI module
### Added
- feat(discounts): Discount Sale tab in Event Section — scans Nike, adidas, Puma and Marathon Sports HK (plus custom sources) for active sales via AI; discount preview cards with add-to-calendar and calendar picker ([07b7be6])
- feat(ai): shared `src/lib/ai` module — provider cascade (Gemini → Groq → Copilot), per-user daily quota, HTML→text extraction ([07b7be6])
### Changed
- refactor(tickets): scrape route now uses the shared AI quota module — one daily budget across all AI features ([07b7be6])
- fix(ai): cascade failures surface the root-cause error (e.g. "User location is not supported") instead of the last fallback provider's ([07b7be6])

## [2026-06-13] — Session: UI/UX enhancement pass + agent bootstrap
### Added
- feat(sidebar): collapsible My Calendars / Location / Category sections with persisted state; active filter shown as a clearable chip when collapsed ([6f565d0])
### Changed
- feat(sidebar): anchor Location/Category filter sections to the sidebar bottom above the nav links ([0a14dbf])
- feat(sidebar): unified scroll container — long filter chip lists no longer squeeze the calendar list off-screen on short viewports; larger touch targets for chips and mini-calendar days on mobile ([6f565d0])
### Added
- feat(calendar): empty-state hint banner with create/import guidance; "no events match filters" variant ([0189a61])
- chore(prisma): seed config wiring (ts-node), `prisma/seed.ts` scaffold and `prisma/testConnection.ts` helper ([c850c29])
### Fixed
- fix(calendar): pin date/time formatting to en-US across mini calendar, reminders, day panel and related-events list — UI no longer mixes OS locale (zh) with English ([0189a61])
- fix(calendar): surface toast feedback for all event mutations (create/update/delete/duplicate/drag/resize/load failures); failed saves keep the modal open so input isn't lost ([0189a61])
### Changed
- feat(a11y): aria-labels + tooltips on icon-only buttons; mini-calendar days are real buttons with full-date labels; capitalized toolbar buttons ([0189a61])
### Maintenance
- chore: session-wrap changelog workflow added to CLAUDE.md / AGENTS.md ([94bd5a0])

## [2026-06-02] — Session: EventModal date-range blocking
### Fixed
- fix(calendar): EventModal — block saves when the end date/time is before the start date/time, and surface an inline validation message so invalid ranges cannot be submitted ([ca5c01c])

## [2026-06-02] — Session: My Calendar day-panel fallback
### Fixed
- fix(calendar): DayDetailPanel — ignore malformed or reversed event end times and fall back to the effective one-hour duration used by FullCalendar, so My Calendar events with bad stored `endTime` values still appear in the right-hand day schedule ([4252cb6])

## [2026-06-02] — Session: DayDetailPanel filtering and default date sync
### Fixed
- fix(calendar): DayDetailPanel — refined filtering logic to use interval overlap (timed) and exclusive end-date handling (all-day), ensuring events precisely at day boundaries (like 1 AM) appear correctly in the side panel ([9bd7f3b])
- fix(calendar): default creation date — update floating action button to prioritize the "focused" date from DayDetailPanel as the default for new events, defaulting to 10 AM local time on that day ([9bd7f3b])

## [2026-06-01] — Session: World Cup knockout stage
### Added
- feat(worldcup): `scripts/seed-worldcup-knockout.ts` — seeds all 32 FIFA World Cup 2026 knockout stage matches (Round of 32 through Final, matches 73–104) into the existing "world cup" calendar with Chinese placeholder team names; idempotent (skips already-seeded match IDs) ([8a07a26])
- feat(worldcup): `src/app/api/events/worldcup-sync/route.ts` — POST endpoint that fetches Wikipedia knockout stage page, queries Gemini 2.5 Flash to resolve real team names for a given match ID, then updates the event title + description in DB ([8a07a26])
- feat(worldcup): "更新球隊" button in EventModal — appears on events with `World Cup Match ID:` in description; calls `/api/events/worldcup-sync` and refreshes the event inline; error/success message shown in footer ([8a07a26])

## [2026-06-01] — Session: EventModal prop contract restore
### Fixed
- fix(calendar): restore EventModal prop compatibility with CalendarView by adding `initialRange` and `initialData` back to `EventModalProps`, and reinitialize modal form state from edit/copy/range context so production type-check passes (`initialRange` no longer errors during Next.js build) ([20877ab])

## [2026-05-31] — Session: World Cup calendar timezone display fix
### Fixed
- fix(calendar): DayDetailPanel, CalendarView — use `toLocaleDateString('en-CA')` instead of `slice(0,10)` (UTC) for day filtering; events like `2026-06-12T19:00Z` (= HKT June 13 03:00) now appear on the correct local day ([38f08fb])
- fix(calendar): `isMultiDayTimed` check now uses local dates so 2-hour matches crossing UTC midnight (same HKT day) render as timed dots instead of multi-day all-day banners ([38f08fb])

## [2026-05-25] — Session: World Cup 2026 calendar seed
### Added
- chore(seed): `scripts/seed-worldcup.ts` — creates "world cup" calendar for dave22dave22@gmail.com and bulk-inserts all 72 FIFA World Cup 2026 group stage matches (Groups A–L, Chinese team names, UTC start times, 2h duration, category: sports) ([bfce272])

## [2026-05-24] — Session: Timable HK date detection fix
### Fixed
- fix(scrape): `extractTextSlots` now returns a single date-range slot (previously required ≥2), allowing the text-extracted concert date to take precedence over a wrong AI date on Timable HK pages; also improved AI prompt to clarify that vendor sections (Klook, 膠紙座 + "開始") are sale-open dates, not show dates ([2ace0cc])
- fix(scrape): when text-slot extraction overrides the AI's event date, the AI's discarded date is rescued back as a `saleDates` entry (labelled with the first detected platform, e.g. "Klook") if it is earlier than the confirmed concert date ([d7896ef])- fix(scrape): Strategy D — non-AI regex extraction of `{platform} YYYY年MM月DD日 … 開始` patterns from stripped HTML, capturing per-platform sale-open dates (with time) as `schemaSaleDates`; also adds `klook`/`accupass` to `extractTextFromHtml` keyword priority so those sections always reach the AI ([0c26b5e])
## [2026-05-18] — Session: venueRuns reliability + endDate detection
### Fixed
- fix(tickets): `extractDateFromText` now detects Japanese date ranges (`2026年7月17日〜9月6日`) and returns `endDate`; single-venue exhibitions no longer show empty end date (9c77793)
- fix(tickets): `extractDateFromText` returns `{ date, endDate, time }` — `textDate.endDate` added as 3rd fallback in ticket build (after AI + JSON-LD meta) (9c77793)
- fix(tickets): `parseJpDateRange` promoted to module level; shared between `extractDateFromText` and `extractVenueRunsFromHtml` (9c77793)
### Maintenance
- chore(agents): Obsidian vault routing added to `.github/copilot-instructions.md`, `AGENTS.md`, `CLAUDE.md` — vault: `/Users/daveli/git/obsidian-ai-collab-vault` (8e0dec3)

## [2026-05-17] — Session: Country detection + category sync
### Added
- feat(tickets): HTML-based venue run extractor for Japanese 【bracket】 pattern (HTML primary, AI fallback) (1bd4fd7)
- feat(tickets): multi-venue tour detection (`venueRuns`) — AI extracts per-venue date ranges for touring events; TicketSection shows venue run picker (analogous to slot picker); each selected run added as a separate event; tour schedule note appended to description (31453fe)
- feat(category): add `crane` (🕹️ Crane Game) category — arcade UFO catcher / prize merchandise collaborations (5730356)
- feat(category): add `kuji` (🎲 Ichiban Kuji / 一番くじ) category — lottery-style merchandise raffle events; added to types, classify prompt, scrape AI prompt, and diff label map (34e075f)
- feat(tickets): `src/lib/detect-country.ts` — domain map + TLD → country, AI fallback for unknown domains (3f4fb8d)
- feat(tickets): country appended to `location` field on scan & sync (e.g. `東武動物公園, 埼玉県, Japan`) (3f4fb8d)
- feat(tickets): category change now surfaces in Sync diff preview and is applied on confirm (3f4fb8d)
- feat(tickets): AI prompt extended with `country` field as fallback when domain detection misses (3f4fb8d)
- docs: `docs/country-category-detection.md` explaining detection priority, flow, and how to extend (3f4fb8d)
### Changed
- fix(tickets): `add/route.ts` — replaced HK-only `enrichLocationWithHK` with shared `enrichLocationWithCountry` covering JP, TW, KR, SG, UK, AU and more (3f4fb8d)

## [2026-05-15] — Session: timezone bug fix + category in scan preview
### Added
- feat(tickets): show and edit AI-detected category in scan preview — AI-detected category is pre-filled from the scrape result and user can change it before adding; the chosen value is passed through to the add route so events are saved with the correct category (cc9f7da)
- fix(tickets): category trigger now shows emoji + label (e.g. "🏪 Pop-up / Café") matching the dropdown items, instead of the raw value ("popup"); renamed `popup` category label from "Pop-up Store" to "Pop-up / Café" (694bb63) — both the Classify tab and the scrape route now use the same prompt, model cascade, and category list (including `ticket`); scrape falls back to the shared classify logic when the main AI prompt doesn't return a category (4a29a2f)
### Fixed
- fix(calendar): mini calendar today highlight now uses client-side `useEffect` date instead of SSR UTC date — Vercel runs UTC so HK users (UTC+8) saw yesterday's date highlighted before 08:00 local time (ae68df3)
- fix(tickets): sync apply saved sale events at wrong time due to double timezone bug: `EventModal` sent `-getTimezoneOffset()` but `update` route expected raw `getTimezoneOffset()`; also `parseLocalToUTC` used `new Date()` which picks up the server's local timezone — replaced with `Date.UTC()` so conversion is server-timezone-agnostic. Result: noon HKT sale events now correctly stored as 04:00 UTC and display as 12:00 HKT (dfb9361)

## [2026-05-14] — Session: classify UI + sidebar enhancements
### Added
- feat(api): `GET/POST /api/events/tag-location` — rule-based location tagging: detects country (Hong Kong, Japan, Korea, Singapore, etc.) from event title+location and prepends it (c8a018a)
- feat(classify): Category Detection section now has 3 buttons: **Classify Category** (AI), **Tag Location** (rule-based, no quota), **Classify All** (both in parallel); separate result banners for each (c8a018a)
- feat(sidebar): **Location filter** chips — country tags derived from events, sorted by frequency; clicking filters the calendar view (c8a018a)
- feat(sidebar): **Mini calendar click** — clicking any date navigates the main calendar to that month/date (c8a018a)
- fix(modal): location badge now shows all known countries (Japan, South Korea, Taiwan, Singapore, etc.) by checking if location starts with a known country prefix — previously only "Hong Kong" was detected (f94cc06)
- fix(tag-location): `onlyUntagged` now uses `startsWith(tag)` instead of `includes(tag)` to skip already-tagged events — prevents double-tagging on repeated runs (f94cc06)


### Fixed
- fix(scrape): Timable (and similar) pages embed `location` on ALL JSON-LD event blocks — sale windows were misclassified as concert nights. Now also checks event `name` for sale keywords (優先/訂票/presale/priority/member/visa/etc.) before treating a block as a concert night. This fixes The Weeknd HK 2026 showing May 18 (presale) as the concert date instead of Oct 30-31 (b48164d)
- fix(scrape): `isSaleWindow` now also matches ticketing platform names (`購票通`/`cityline`/`大麥網`/`damai`/etc.) — previously named sale events like "購票通 Cityline" had no sale keywords so were misclassified as concert nights, causing wrong concert date (eabe519)
- fix(scrape): `utcToLocalStrings` now handles timezone-naive ISO strings (e.g. `"2026-05-14T12:00:00"` with no Z/±) — previously Node.js treated them as UTC and adding +8h gave 20:00 instead of 12:00 (eabe519)
 — previously "2026-05-14T04:00:00Z" (12:00 noon HKT) showed as "04:00"; now correctly shows "12:00". Added `utcToLocalStrings()` helper + initialize `sourceTz` early from URL domain so both Strategy A and Strategy B extraction use local time (29129ee)


### Fixed
- fix(modal): category select trigger now shows emoji + label (e.g. "🎵 Concert") instead of raw value "concert" (28157fc)
- feat(types): added `ticket` category ("🎟️ Ticket Sale") to `EVENT_CATEGORIES` and `CATEGORY_LABELS` (5201ac4)
### Fixed
- fix(db): `prisma.config.ts` `datasource.url` set to `DIRECT_URL` (port 5432) — correct Prisma 7 API for bypassing Supabase PgBouncer during migrations (`directUrl` was removed in v7) (c347d90)
- fix(db): `prisma.config.ts` simplified — removed non-functional `datasource.directUrl` override from `defineConfig` (b5abf15)
- fix(db): `prisma.config.ts` now loads `.env.local` before `.env` so Supabase URLs are picked up (cce61ae)

## [2026-05-12] — Session: Event Section + Category Detection UI
### Changed
- feat(events): "Ticket Section" renamed to "Event Section" — page title, header, and sidebar link (1372810)
- feat(events): `/api/events/classify` POST now accepts optional `calendarIds[]` to restrict classification to specific calendars (security-checked against user's accessible set) (1372810)
### Added
- feat(events): "Category Detection" left-nav section added to Event Section — calendar multi-select (sale-ticket excluded, event-reminders pre-selected), only-unclassified toggle, Run Classification button, live result + updated category distribution panel (1372810)

## [2026-05-12] — Session: event categories
### Added
- feat(events): `category` field (`String?`) added to `Event` Prisma model; migration `20260511180724_add_event_category` applied (2e95583)
- feat(types): `EVENT_CATEGORIES`, `EventCategory`, `CATEGORY_LABELS` exported from `src/types/index.ts` (2e95583)
- feat(scrape): AI prompt now extracts `category` during ticket import — Gemini picks one of 11 categories from title/venue cues (2e95583)
- feat(api): `POST /api/events/classify` — AI batch-classifies all (or only unclassified) events in batches of 30 via Gemini (2e95583)
- feat(api): `GET /api/events/classify` — returns category counts and unclassified count (2e95583)
- feat(settings): "Event Categories" card with **Classify Unclassified Events** + **Re-classify All** buttons (2e95583)
- feat(sidebar): category filter chips (Concert, Exhibition, Theatre, Anime, Pop-up …) toggled per-click; active filter highlights in primary colour; "Clear" link resets (2e95583)
- feat(modal): Category dropdown selector in EventModal — persists with event save/edit (2e95583)

## [2026-05-12] — Session: venue image upload
### Added
- feat(venues): Vercel Blob storage for venue images — upload multiple photos per venue, delete individual images (5273ea7)
- feat(venues): `imageUrls String[]` field added to `EventVenue` Prisma model; migration applied (5273ea7)
- feat(venues): `POST /api/venues/[id]/images` — multipart upload, validates type (jpeg/png/webp/gif) + size (≤5 MB), stores under `venues/{id}/{timestamp}-{random}.ext` (5273ea7)
- feat(venues): `DELETE /api/venues/[id]/images` — removes image from Vercel Blob and DB array (5273ea7)
- feat(venues): VenueSection card layout with collapsible image gallery grid and per-image delete (5273ea7)

## [2026-05-12] — Session: sync creates new sale reminders
### Fixed
- feat(sync): `Sync` in EventModal now **creates** new sale-ticket calendar events when the re-scraped page contains a sale window that didn't exist before — previously these were silently skipped (ad753a6)
- feat(sync): existing sale windows with updated dates are still updated in-place (ad753a6)
- feat(sync): after applying a sync, the Related Events panel in the modal refreshes immediately so newly-created sale reminder events appear without reopening (ad753a6)
- feat(sync): a notice is shown when sync created new reminders: "✓ Synced — N new sale reminder(s) created" (ad753a6)

## [2026-05-12] — Session: smarter duplicate detection + merge UX
### Changed
- feat(tickets): duplicate detection window tightened from ±36 h to ±12 h (6b72b76)
- feat(tickets): when AI (Gemini Flash Lite) is available, title similarity is scored 0–1 in a single batch call; only candidates ≥ 0.85 are shown. Without AI, falls back to exact title match (6b72b76)
- feat(tickets): each duplicate candidate is now a checkbox — tick to select merge target; score % shown per candidate (6b72b76)
- feat(tickets): primary action button switches to "Update existing event" when a merge target is selected; event with score ≥ 0.9 is auto-selected on scan (6b72b76)

## [2026-05-12] — Session: multi-day events + duplicate merge
### Added
- feat(calendar): multi-day timed events (endDate > startDate) now display as all-day spanning banners in month/week view — popup stores, opera runs, multi-week exhibitions no longer appear as a single dot on the start day (3e31bfa)
- feat(tickets): "Merge URL" button in duplicate warning — appends the new ticket URL as an additional `Ticket URL:` line in the existing event, and merges any new platforms/prices not already present (3e31bfa)
### Fixed
- feat(modal): EventModal "Ticket Link" section now shows ALL ticket URLs in the description (via `matchAll`) — events merged from multiple sources display all links (3e31bfa)

## [2026-05-12] — Session: AI resilience + duplicate detection
### Fixed
- fix(ai): network-level errors (`UND_ERR_SOCKET`, `fetch failed`, `ECONNREFUSED`, `ETIMEDOUT`) now fall through to the next AI provider in the cascade instead of stopping — Gemini socket drops no longer abort all AI extraction (3670bd8)
### Added
- feat(tickets): scrape route now checks user's calendar for events on the same day with a similar title and returns `duplicateCandidates[]` in the response (3670bd8)
- feat(ui): amber warning banner shown in the ticket review card when a similar event already exists in the calendar (3670bd8)

## [2026-05-11] — Session: HK location enrichment for ticket imports
### Fixed
- feat(location): new imports from HK ticketing domains (timable.com, cityline.com, hkticketing.com, urbtix.hk, etc.) now automatically append ", Hong Kong" to the event location when not already present (8efe466)
- feat(location): PUT /api/events backfills existing ticket-imported events missing "Hong Kong" in location — scans description for "Ticket URL:", checks HK domain, updates location in bulk (8efe466)
- feat(ui): "Fix Locations" button added to Venue Settings section — triggers backfill with one click (8efe466)

## [2026-05-11] — Session: multi-slot sale dedup
### Fixed
- fix(tickets): when adding a multi-slot event, sale-ticket calendar events (presale, priority, public sale) are now created only once — tied to the first slot — instead of once per slot, eliminating duplicate sale reminders (b2c5e56)

## [2026-05-10] — Session: scraper end time + sale date accuracy
### Fixed
- fix(tickets): `extractMeta` now extracts end time from JSON-LD concert event's `endDate` field — single-night shows (e.g. "20:00–22:30") now populate the END TIME field in the form instead of leaving it blank (f31cc05)
- fix(tickets): POST handler sanitizes concert date from all sale-window fields after build — AI hallucinating `saleFirstDate = concert date` is now silently corrected (f31cc05)
- fix(tickets): EXTRACT\_PROMPT significantly strengthened: explicit examples of ALL sale window types (VIP priority, credit card, ticketing-platform, fan club, public sale), strict rule that saleFirstDate must be before performance date, clearer endTime extraction instruction (f31cc05)

## [2026-05-10] — Session: ticket slot end time extraction
### Fixed
- fix(tickets): `extractTextSlots` now parses optional end time from Chinese date-range patterns ("2026年8月6至16日 7:30 PM – 10:10 PM") — end time 22:10 is captured and shown in slot label (3a33c78)
- fix(tickets): multiple time rows for the same date range (matinee 14:30–17:10 + evening 19:30–22:10) are merged into one slot — time = earliest start (14:30), endTime = latest end (22:10) — matches user expectation of "2 slots" for Cats/Timable pages (3a33c78)
- fix(tickets): `buildSlotLabel` now includes `–endTime` in the chip label when present: `Aug 6–16 · 14:30–22:10` (3a33c78)
- fix(tickets): text slot extraction now always runs (not gated on `!dateConfident`) so it can supplement endTimes on JSON-LD-derived slots even when JSON-LD only has the matinee block with location (3a33c78)

## [2026-05-10] — Session: ticket scraper sale windows + platforms
### Fixed
- fix(tickets): Strategy A now uses JSON-LD event `name` as the sale-window label (e.g. "DBS 信用卡預訂") instead of generic positional "Priority Sale" (c071adc)
- fix(tickets): Strategies A (sale-window events) and B (offers.validFrom) are now **merged** instead of one overriding the other — all sale windows appear for pages like Timable football that use both (c071adc)
- fix(tickets): POST merge now unions AI saleDates + meta saleDates instead of AI winning outright; meta labels (from event names) survive when AI only returns a subset (c071adc)
- fix(tickets): Ticket platforms (快達票, Cityline, etc.) are now extracted from JSON-LD offer.seller.name and offer.url, with HTML text-scan fallback — no longer purely AI-dependent (c071adc)
- fix(tickets): "Buy Tickets 立即購票" section renamed to "Platforms 售票平台" and rendered as pill badges (c071adc)

## [2026-05-10] — Session: calendar UX + location tags + venue cleanup
### Added
- feat(calendar): "+N more" link now opens DayDetailPanel instead of FC default popover (19b1e4e)
- feat(events): location region badge (e.g. "Hong Kong") shown in EventModal label and DayDetailPanel event cards, derived from location string (19b1e4e)
- feat(calendar): HK region badge rendered on every event chip across all views — list (listWeek), month grid (dayGridMonth), week/day time grid, and all-day events (f7a1652)
### Fixed
- fix(venues): GET /api/venues now filters out 地點待定 TBD placeholder entries and deduplicates "X, Y" rows where "X" already exists (19b1e4e)
- fix(venues): PUT import skips 地點待定 entries; cleanup deletes existing TBD venues and merges "X, Y" duplicates (19b1e4e)

## [2026-05-10] — Session: event navigation + seating plan propagation
### Changed
- fix(events): clicking a calendar event now opens the DayDetailPanel (day schedule) first instead of jumping straight to the edit modal; user picks the event from the list (ca7b26d)
- fix(events): clicking a related event from the event modal now navigates to that date and opens the event detail modal directly (works across months — fetches via new GET /api/events/:id) (ca7b26d)
### Added
- feat(api): GET /api/events/[id] — fetch a single event by id (ca7b26d)
- feat(events): saving an event with a Seating Plan URL automatically propagates it to all other events that share the same Ticket URL (ca7b26d)

## [2026-05-10] — Session: seating plan + related event navigation
### Added
- feat(modal): Seating Plan 座位圖 section — URL input with live image preview, clickable to open full image in new tab, drag-and-drop URL from browser; stored as `Seating Plan: URL` line in description (e91ed32)
### Fixed
- fix(modal): clicking a Related Event now closes the modal and navigates the calendar to that event's date, opening the DayDetailPanel (day schedule view) first instead of jumping straight into the edit modal; works for out-of-range events (e.g. Oct 21 concert from May sale event) since navigation uses the `startTime` already in the related-event list (e91ed32)

## [2026-05-10] — Session: venue dedup + text-based slot extraction
### Fixed
- fix(venues): import now splits `"Venue Name, Address"` location strings — uses name as key, address as field; no more duplicate rows (4ccb368)
- fix(venues): PUT import runs a cleanup pass that finds existing `"Name, Address"` style venues, updates address on the clean-name entry, and deletes the malformed duplicate (4ccb368)
- fix(scrape): add `extractTextSlots()` — parses Chinese date-range patterns directly from page text when JSON-LD event blocks have no `location` field (e.g. Timable football events); produces correct multi-slot output even without JSON-LD concert blocks (4ccb368)

## [2026-05-10] — Session: date extraction accuracy fix
### Fixed
- fix(scrape): add `dateConfident` flag to MetaFallback — when date came from JSON-LD concert blocks (events with location), prefer it over AI result (which can confuse ticket-sale dates with performance dates) (15b2dbe)
- fix(scrape): AI prompt now has CRITICAL instruction — "date" = performance date, NEVER a sale/presale date (15b2dbe)

## [2026-05-10] — Session: multi-slot classification fix
### Fixed
- fix(scrape): reclassify location-less JSON-LD events within concert date range as slots, not sale windows (4e1d8d8)
- fix(scrape): expand multi-day JSON-LD events (e.g. Jun 13–14 block) into individual nights in `groupIntoSlots` so consecutive-day merging produces correct "Jun 13–14 · 19:30" label (4e1d8d8)
- fix(scrape): remove unused `months` variable in `extractDateFromText` (4e1d8d8)

## [2026-05-10] — Session: venue import from events
### Added
- feat(venues): PUT /api/venues imports venue names from user's existing event locations/descriptions (e98d716)
- feat(venues): "Import" button in VenueSection UI with loading state (e98d716)
### Fixed
- fix(venues): regenerate Prisma client so EventVenue model is available (e98d716)

## [2026-05-10] — Session: multi-slot, venue directory, sync diff
### Added
- feat(tickets): slot picker for multi-night events (f37dd18)
- feat(tickets): Venues sidebar section with add/delete (f37dd18)
- feat(tickets): EventVenue Prisma model + API (f37dd18)
- feat(tickets): EventModal Sync now diffs before applying (f37dd18)
- docs: multi-slot-event-rules.md decision table (f37dd18)
### Changed
- feat(tickets): removed Re-fix Times button (f37dd18)

## [2026-05-10] — Session: UI improvements
### Added
- feat(ui): calendar favicon SVG (9189426)
- feat(ui): always-visible search bar on desktop (9189426)
- feat(ui): quota reset time displayed in user's local timezone (9189426)

## [2026-05-10] — Session: multi-day events & scraper fixes
### Fixed
- fix(calendar): DayDetailPanel shows spanning events on day 2+ (2da4cab)
- fix(scrape): AI prompt now extracts endDate for multi-night concerts (2da4cab)

# Changelog

All notable changes to this project will be documented in this file.
Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [2026-05-09] — Session: Related Events + Quota Persistence + Scraper Fixes
- feat(modal): Sync button, search in FC toolbar, openEventId API fallback ([d0ecada])
- feat(search): event search dialog (Cmd+K) with keyboard navigation, no AI quota ([f19fafa])
### Fixed
- fix(quota): `remaining` was read before `incrementAiLimit` — badge always showed pre-scan count; now reads after increment ([d02893e])
- fix(quota): fallback to in-memory if DB columns not yet migrated (prevents 500 crash) ([fc3c9d3])
- fix(scrape): `ReferenceError: name is not defined` in AI provider catch block ([2e3b1e3])
- fix(diff): missing `/**` comment opener caused ECMAScript parse error in diff/route.ts ([d75c0a1])
- fix(tickets): AI quota now DB-persisted (`aiQuotaDate`/`aiQuotaCount` on User); survives dev hot-reloads and server restarts ([d75c0a1])
- fix(scrape): JSON-LD location as plain string now used directly as venue (fixes empty venue on timable multi-night events like IVE) ([d75c0a1])
### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(tickets): `GET /api/events/related` endpoint — finds events sharing the same Ticket URL across calendars ([d75c0a1])
- feat(events): EventModal shows "Related Events 相關活動" panel above description when concert ↔ ticket-sale events share a Ticket URL ([d75c0a1])
- feat(events): clicking a related event chip in EventModal switches the modal to that event ([d75c0a1])
### Changed
- feat(tickets): "Extracted by" replaced with a styled badge (blue=AI, grey=og-meta, amber=error) showing exact model name ([ab9fc90])

## [2026-05-02] — Session: Quota + Venue + Diff context
### Fixed
- fix(tickets): quota badge now fetches on mount via GET /api/tickets/scrape; always visible regardless of extractMethod ([cadbf6a])
- fix(tickets): venue field now falls back to data.location for events where AI sets location instead of venue (e.g. ZUTOMAYO) ([cadbf6a])
- fix(tickets): diff context panel now shows stored sale windows (label + date + time) for all ticket events ([cadbf6a])
### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(tickets): GET /api/tickets/scrape endpoint returns current AI quota without running a scrape ([cadbf6a])

## [2026-05-02] — Session: Quota
### Changed
- chore(quota): raise AI daily scrape limit from 100 to 250 per user ([eb2d428])

## [2026-04-27] — Session: Ticket Section
### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(tickets): AI-powered Ticket Section page for auto-importing event URLs ([b226c5a])
  - `/tickets` page — paste any ticket/event URL; AI extracts title, date, time, venue, description
  - `/api/tickets/scrape` — server-side HTML fetch (SSRF-protected) + AI extraction with 4 provider tiers:
    1. `GEMINI_API_KEY` — Google Gemini 1.5 Flash (free: 1M tokens/day)
    2. `GITHUB_TOKEN` — GitHub Copilot Chat API (OpenAI-compatible proxy)
    3. `GROQ_API_KEY` — Groq / Llama 3 (free tier)
    4. OG/Schema.org + JSON-LD fallback (no key required)
  - `/api/tickets/add` — auto-creates a `ticket-reminders` calendar (orange) on first use, then adds extracted event
  - Sidebar nav updated with Ticket icon → `/tickets` link

## [2026-04-27] — Session: Google sync + account management
### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(calendar): per-calendar Google sync button + unlink Google account ([bcf01e7])
  - `POST /api/calendars/[id]/sync` — re-runs full Google Calendar event import for a linked calendar; only owner can trigger; returns count of synced events
  - `GET /api/google/account` — returns 200/404 to tell the UI if Google is linked
  - `DELETE /api/google/account` — unlinks Google OAuth; clears `googleCalendarId` on all user calendars; permanent but reversible via reconnect
  - RefreshCw icon button per Google-linked calendar row in Settings (spins while syncing, shows synced count in alert)
  - GoogleCalendarImport card: persistent "Google Account linked / No Google Account linked" footer with Unlink / Connect buttons; replaces old static text + error-only reconnect button

## [2026-04-27] — Session: ICS export + Google account management
### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(calendar): ICS export + Google account reconnect and deduplication ([61872bf])
  - `GET /api/calendars/[id]/export` — RFC 5545 compliant ICS download (works in Google Calendar, Apple Calendar, Outlook)
    - Proper line folding at 75 chars, text escaping, UTC datetimes
    - All-day events use `VALUE=DATE` with exclusive DTEND
    - Auth-gated: owner + members can export
  - FileDown button (per owned calendar in Settings) → instant `.ics` download
  - `allowDangerousEmailAccountLinking: true` on Google provider — prevents duplicate user records when same email is used for credentials + Google OAuth
  - `signIn` callback deduplication — if a Google sign-in would create/use an OAuth-only user but a credentials user with the same email exists, the Google Account is transferred to the credentials user (one canonical identity)
  - "Reconnect Google Account" button appears in Google Calendar Import card when token fetch fails — triggers fresh Google OAuth flow → updates stored tokens

## [2026-04-27] — Session: Event creation animation
### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(calendar): spring bounce animation for newly created events ([195bc39])
  - `newEventId` state tracks the just-created event for 2 s
  - `eventClassNames` callback adds `fc-event-new` to the FC event wrapper
  - `@keyframes eventBirth` — spring bounce scale-in with slight rise (cubic-bezier spring curve)
  - `@keyframes eventShine` — white ring expands outward and fades on event appear

---

## [2026-04-26] — Session: Auto-commit rules + feature commits

### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(calendar): event reminder toasts + browser notifications (10-min warning + "starting now") with slide animations ([8e0d71c])
- feat(calendar): `EventReminder` component with progress bar and auto-dismiss ([8e0d71c])
- feat(calendars): `/api/calendars/[id]/duplicate` — duplicate a calendar with all its events ([8e0d71c])

### Fixed
- fix(events): `+` in timezone offset parsed as space causing `Invalid Date` in Prisma query ([8e0d71c])
- fix(events): removed duplicate `PUT`/`DELETE` exports in `/api/events/[id]/route.ts` ([8e0d71c])
- fix(share): block collaborative→broadcast downgrade; auto-promote viewers on broadcast→collaborative upgrade ([8e0d71c])

### Changed
- feat(calendar): read-only event modal for broadcast viewers — dimmed form, amber banner, Close-only button ([8e0d71c])
- feat(calendar): `Megaphone` icon for broadcast-owned calendars in sidebar; `Users` for collaborative ([8e0d71c])
- feat(calendar): drag/resize blocked client-side for non-writable calendars ([8e0d71c])
- feat(calendars): Duplicate button in settings "My Calendars" section ([8e0d71c])
- fix(share-dialog): layout overhaul — separate header/body sections, `pr-12` to avoid close-button overlap, `max-h-[70vh]` scroll ([8e0d71c])

### Added (previous entries)
- feat(calendars): `/api/calendars/[id]/share` — generate share links with view/collaborative modes ([b1fdb74])
- feat(calendars): `ShareCalendarDialog` — UI for generating and copying share links; share action in sidebar context menu ([b1fdb74])
- feat(events): Event edit/delete in `EventModal`; CalendarView and settings improvements ([7aa72ec])

### Maintenance
- chore(instructions): Make auto-commit mechanical — file edited or logical unit complete = commit, remove "more work coming" loophole ([39689ef])
- chore(instructions): Restructure CHANGELOG to use dated session blocks with commit SHAs ([aa563c1])
- chore(instructions): Fix stale tech stack reference and clarify auto-commit trigger ([308fbfc], [c8b8aa3])

---

## [2026-04-26] — Session: Agent instructions + build fixes

### Fixed
- fix(events): Remove duplicate `POST` export in `/api/events/route.ts` — caused Turbopack build error "name POST is defined multiple times" ([72f7cc9])
- fix(auth): Stale-session safeguard in `page.tsx` — auto signs out + redirects to `/login` when JWT user ID no longer exists in DB (e.g. after a DB reset) ([72f7cc9])

### Maintenance
- chore(instructions): Update `.github/copilot-instructions.md` — fix stale tech stack (PostgreSQL, custom calendar UI instead of SQLite/FullCalendar); clarify auto-commit rule ([308fbfc])
- chore(instructions): Change commit trigger from session-end to feature/fix completion — event-driven, not time-driven ([c8b8aa3])

---

## [2026-04-25] — Session: PostgreSQL migration + calendar features

### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(db): Switch to PostgreSQL via `@prisma/adapter-pg`; `prisma.ts` uses `PrismaPg` driver adapter ([72f7cc9])
- feat(db): Prisma migration `20260425172814_add_user_theme_settings` — theme/appearance columns on User model ([72f7cc9])
- feat(calendars): Calendar sharing — `ShareCalendarDialog`, `/api/calendars/[id]/share`, `/api/calendars/[id]/members` routes; `CalendarMember` model; view/collaborative share modes ([72f7cc9])
- feat(calendars): ICS import — `/api/ics/import` route; `ICSImport` settings component ([72f7cc9])
- feat(calendars): `/api/join/[token]` route and `/join/[token]` page for calendar share invite acceptance ([72f7cc9])
- feat(events): `accessibleCalendarIds` helper — GET /api/events returns owned + shared calendar events; POST guards write access via `canWriteToCalendar` ([72f7cc9])
- feat(events): Day detail panel (`DayDetailPanel`) — click a day cell to see a filtered event list ([72f7cc9])
- feat(settings): `/api/user/settings` route for persisting user preferences to DB ([72f7cc9])
- feat(auth): Default "My Calendar" auto-created on `createUser` event (Google OAuth) and on `/api/auth/register` ([72f7cc9])
- feat(appearance): Calendar theme — dark/light/system mode, 6 accent colours, 4 border-radius presets, comfortable/compact density; persisted to localStorage ([6283225])
- feat(google): Post-login Google Calendar sync flow — prompt → multi-select calendar picker → bulk import → results; `/google/connect` page; `/api/google/sync/bulk` route ([9ba46ab])
- feat(auth): Email/password registration and login with bcryptjs; Credentials provider in NextAuth v5; JWT session strategy; `/register` page ([b83db1c])
- feat(testing): Vitest test suite — 49 tests across 7 suites (API routes, lib, components) ([a08ac86])
- feat(infra): Docker multi-stage build, `docker-compose.yml` with PostgreSQL service, `.dockerignore` ([a2d6eaa])

### Fixed
- fix(infra): Prisma env loading and middleware renamed to `proxy.ts` to avoid Next.js middleware conflicts ([710c202])

### Documentation
- docs: Rewrite getting-started guide; add `dev.sh` quickstart script ([5a297a1])

### Changed
- refactor(auth): NextAuth switched from database to JWT session strategy (required for Credentials provider); Google login redirects to `/google/connect` for new users ([b83db1c])

---

## [2026-04-24] — Session: Agent bootstrap

### Maintenance
- chore: Bootstrap Copilot agent files with session-wrap changelog workflow ([30d2bce])
- chore: VS Code settings — enable/configure Copilot sidecar ([54255ca], [d172a80])


## [2026-05-09] — Session: mobile responsive
### Added
- fix(mobile): DayDetailPanel as bottom-sheet on mobile ([605f755])
- feat(mobile): sidebar drawer, list view on mobile, hamburger FC toolbar button ([3dc8a4b])
- feat(url): event URL anchor (?event=id&date=YYYY-MM-DD); gotoDate on open ([100cef3])
