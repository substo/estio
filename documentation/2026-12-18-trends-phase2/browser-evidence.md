# Studio Trends phase 2: browser evidence

18 December 2026 · Test: `studio/tests/trends-inbox-browser.test.ts` (8 tests) and `studio/tests/trends-inbox-static.test.ts` (7 tests). Run with `npx tsx --test studio/tests/trends-inbox-browser.test.ts`.

The release candidate that merges `f5a26297` and `46a65265` passed all eight browser tests and all seven static tests. The browser rerun used the existing synthetic fixtures at both widths.

## How it was tested

Playwright with installed Chrome (`channel: "chrome"`). `esbuild` bundles the real `TrendsView` (the server decision), `TrendsInbox`, the dialogs and `TrendsTopPicks`. Only the session reads (`getTrendsInboxAccess`, `listContenders`) and `next/link`, `next/image` and `next/navigation` are replaced by fixture modules. Every `/api/studio/trends/**` call is routed to an in-memory fake that records the method, path, query, body and `X-Studio-Tenant` header. All data is synthetic. No Next.js server, no `.env`, no Supabase, no remote database and no live site were used. Any request that leaves the fixture origin fails the test.

## Viewports and editions

| Width × height | Touch | Editions |
| --- | --- | --- |
| 1280 × 800 | no | Estio (location, "Paphos Homes"), Substo (brand, "Night Sky Studio") |
| 390 × 844 | yes (`isMobile`, `hasTouch`) | Estio, Substo |

Reduced motion is on, so scroll and dialog timing is deterministic.

## States checked

- Populated (New list, filters, facet selects, unseen dot with "New to you", state badge text, "Unknown creator", long handle and URL wrapping, chips). No rank or metric text. No Top picks region when none are supplied.
- Genuinely empty ("Paste or share a post link to start your team's inbox", user-opened Add dialog), filtered-empty ("No links match these filters" and Clear filters), caught up ("You're caught up").
- Disabled by the server: admin opt-in (settings POST body `{enabled:true, expectedVersion:3}` then `router.refresh()`), member ("Ask an admin to turn on Trends."), kill switch ("Trends is not available for this location|brand" and Back to Imported, no Trends tab), denied (not a member). Admin Turn off Trends (AlertDialog, data kept, `{enabled:false, expectedVersion:4}`).
- Keyboard: Tab to a card, Enter opens, first focus is Shortlist, Tab and Shift+Tab stay inside the dialog, Escape closes and focus returns to the card; Shortlist, Dismiss with reason, inline Undo, Import link and Open source by keyboard; the list keeps its order until Show updated list; 409 applies `current`, says "A teammate changed this. The latest state is shown." and reloads the card; the next action uses the new version. Seen is POSTed once per card.
- Intake: share prefill with tracking parameters removed and nothing saved until confirmed, destination text "Add to {name} Trends" and "the {location|brand} {name}", in-dialog errors (503 and unsupported platform), one idempotency key per dialog open and per link detail set, new card at the top, "Already in the inbox (New)." with focus on that card, share without a link.
- Filters and paging: platform, state radios (arrow keys), creator search (one request after typing stops), Clear filters, Load more with cursor; the address updates without a page load.
- Top picks (fixture only): buttons, arrow keys, Home and End, touch scrolling (`overflow-x: auto`), prev/next disabled at the ends, pick opens the same dialog.
- No horizontal overflow (`scrollingElement.scrollWidth <= innerWidth`) in every state above, and no dialog overflow.

## Idle network

After the first render at 1280 and 390 in both editions, and after all dialogs closed in both review flows, the test waits 5 s and compares the request count: zero requests were made. The window opens 600 ms after the last user action so the reload that action starts has finished. The page makes no API call on load (the first page is server-rendered). `setInterval` and `EventSource` are wrapped before the app loads: zero calls. The static test also bans `setInterval`, `EventSource`, `WebSocket`, `sendBeacon` and direct `fetch` in the Trends components.

## Screenshots

`estio-desktop-populated`, `estio-desktop-card-dialog`, `estio-desktop-empty`, `estio-desktop-share-intake` (all 1280 wide) and `substo-mobile-populated`, `substo-mobile-card-dialog`, `substo-mobile-caught-up`, `substo-mobile-trends-off-admin` (all 390 wide). Each `.png` is in this folder.

## Limits

- This is a fixture, not a signed-in Next.js navigation. Real routing, `router.refresh()`, server components with the real session, Clerk, cookies and the Origin check are not exercised. `router.refresh()` is counted by a stub.
- Filters update the address with `window.history.replaceState`, which Next.js 15 reads, so no second server render runs. This is not `router.replace`.
- The fake API mirrors the route contract (status codes, `{error, reason, linkReason?, current?}`); the real routes and SQL are proved by `scripts/test-studio-trends-inbox.sh` and the route-handler tests.
- Chrome on macOS only. No Safari, Firefox, screen reader or real phone share sheet. The share target needs an installed web app and was not run.
- The app shell, sidebar and theme are not part of the fixture. Dark mode was not checked.
