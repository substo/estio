# DearBuild 3.4a — Library Review note contract

The [shared TypeScript module](../../lib/build/review-note.ts) validates the original feedback and prepares a single submission. It has no application caller. Review stays disabled. [Implementation plan](../dearbuild-implementation-plan.md) · [Phase 3](phase-3.md) · [Library pin resolution](library-pin-resolution.md)

## Accepted notes

The Add source note below keeps the original leading space, line break and Unicode text.

```json
{
  "eventId": "93b50206-123d-468e-8cb1-41c563b52183",
  "comment": " Keep my notes when I add the video again.\nCafé ☕",
  "goal": "Keep one source and preserve the original notes.",
  "selection": {
    "kind": "element",
    "placement": {
      "key": "studio.library.add-source-empty",
      "version": 1,
      "routeTemplate": "/studio/library",
      "viewportClass": "narrow",
      "position": { "x": 0.25, "y": 0.75 }
    }
  }
}
```

A page selection covers the saved-source Library as a whole. It needs no goal.

```json
{
  "eventId": "733a20bf-eb23-4f85-9975-0cc241269e5f",
  "comment": "Keep the Library filters visible when I browse.",
  "selection": { "kind": "page", "routeTemplate": "/studio/library", "viewportClass": "wide" }
}
```

A region selects an area inside the saved-source Library root.

```json
{
  "eventId": "f9ff528f-e321-4cb0-a9eb-a7c55b6da2b3",
  "comment": "Give the search controls more room here.",
  "selection": {
    "kind": "region",
    "routeTemplate": "/studio/library",
    "viewportClass": "wide",
    "frame": "library-root-v1",
    "bounds": { "left": 20, "top": 30, "right": 590, "bottom": 155 }
  }
}
```

## Limits and meaning

| Field | Rule |
| --- | --- |
| `eventId` | One lowercase UUID v4, exactly 36 ASCII characters. The browser generates it for each new submission. |
| `comment`, optional `goal` | Each has at least one non-whitespace character and at most 4,000 UTF-16 code units. NUL and unpaired surrogates fail. Omit an absent goal. |
| Route and viewport | Use the literal `/studio/library`. Use `narrow` for `(max-width: 599px)` and `wide` otherwise. This class describes the capture viewport. |
| Element | Use one of the three declared Library keys at version 1. The [3.3b normalizer](library-pin-resolution.md) rounds ratios in `[0, 1]` to three decimal places. |
| Region | Use the `library-root-v1` frame. Each of its four edges is an integer from 0 to 1,000. Left precedes right. Top precedes bottom. |

The reviewer supplies `comment` and `goal` directly. Keep each string exactly as entered, including line endings, whitespace and Unicode composition. Render them as plain text. The picker supplies only the selected public metadata. The validator rejects every extra field, including DOM text, selectors, record IDs, form values, URLs, query parameters, identity or feature claims, release claims, images and screenshots.

`library-root-v1` is the current saved-source browse root's border box. Edge `0` is the physical left or top edge. Edge `1000` is the physical right or bottom edge. At capture, order the corners and check that both are inside that box. Use a single live measurement with viewport-relative CSS coordinates. Convert each edge with `round(1000 × distance from the frame origin / frame size)`. Reject an unavailable frame or a selection that collapses on the grid. Store the integer edges only.

Before a caller prepares a note, it must verify the live route and actual saved-source view. Imported and Watched channels qualify, including search results. Trends is outside this scope. For an element, follow the 3.3b resolver. For a region, show it again only when the caller can establish that the current frame and area still represent the original selection. Matching route, viewport class or proportions alone leave that question open. A view, content, layout or release change can make the area uncertain. Keep the note unattached and preserve the text whenever the target is uncertain. Require an explicit selection to reattach. A missing element or uncertain region must never become a page note automatically. Record later reattachment and classification as separate history.

## Preparation and transactional integration

Call `prepareLibraryReviewNote` once for an explicit new submission in a secure browser context. Pass only the draft fields. It validates the draft, generates the event ID with Web Crypto, and returns a frozen pair of strings, `eventId` and `body`. The body contains the copied, normalized selection and original prose. Keep it in authorized session memory. If the result of a write is uncertain, an explicit retry sends the same prepared `body` byte for byte. An edit or a different selection needs a new explicit submission and a new ID. Keep the earlier attempt intact while its outcome is uncertain.

The server calls `normalizeLibraryReviewNote` on decoded JSON. This validates the entire shape and returns a detached copy. The future HTTP reader must reject invalid UTF-8, duplicate JSON members, query parameters and oversized bodies before accepting a write. Use the existing [64 KiB request bound](review-endpoint.md#browser-contract-for-32c2) for the raw body, including JSON whitespace and escapes. Decoding loses duplicate-member evidence, so the body reader must retain enough input to check it. The contract handles shape and preparation only. Durable receipt, replay and authorization guarantees belong to the server.

In the next step, verify the original Review session, reviewer, project, edition and serving release independently of the payload. Bind the release to the actual authorized Library capture context. Recheck authority within the transaction. Bind the single event ID to the verified reviewer and project, the capture context and the exact original submission. Use transactional uniqueness to record the original note once and return the prior receipt for an authorized identical retry. Reject a changed payload even when element coordinate rounding would give the same placement. Keep an unresolved target unattached and keep the original note separate from approved guidance. A receipt grants no authority to implement, route work or accept a decision. [Review POST](review-endpoint.md) · [Owner memory API](memory-api.md)

## Offline evidence

All 36 focused tests passed with zero skips. They include the existing Library and picker suites and ten [contract tests](../../lib/build/review-note.test.ts). An esbuild browser bundle included only the contract and the 3.3b resolver. It measured 3,824 bytes minified. Offline Chrome used browser Web Crypto to prepare an empty-state Add source note. The server-side test decoded its body and preserved its text, ID and normalized placement. Chrome saw only the intercepted fixture document request. Strict targeted TypeScript and Git whitespace checks passed.

```zsh
python3 scripts/local-heavy-work.py status
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/review-note.test.ts tests/dearbuild-picker/{library-pin,picker}.browser.test.ts \
  lib/studio/library-search-policy.test.ts 'app/(main)/studio/_components/library-auto-enrich.test.ts'
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck \
  --esModuleInterop --target es2017 --module esnext --moduleResolution bundler lib/build/review-note{,.test}.ts
git diff --check
```

The tests cover synthetic capture, validation and serialization. Transactional persistence, receipt races, live authority and observed release context remain integration work.
