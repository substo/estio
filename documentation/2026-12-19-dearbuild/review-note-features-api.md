# DearBuild 3.5b2 — Read feature choices for a saved Library note

The private [Product memory POST](../../app/api/build/product-memory/route.ts) adds one read. It uses the [existing matcher](review-note-features.md). The default memory switch stays off. This change adds no screen, setting or database schema.

## UI contract

Use the existing [Product memory session](../../app/(main)/dearbuild/product-memory.tsx) and [access boundary](../../app/(main)/dearbuild/access-boundary.tsx). Send JSON to `POST /api/build/product-memory` on the signed-in Estio origin. Use [OwnerMemoryRequest](../../lib/build/product-memory-api.ts) and the [browser contract](../../lib/build/review-note-features-api.ts).

```json
{"action":"suggest-review-note-features","eventId":"abcdef01-2345-4678-9abc-000000000001"}
```

- Send only the action and the exact lowercase UUID v4 from [owner history](review-history-api.md). Supply no selectors through headers or the URL. The existing 65,536-byte, strict UTF-8 and duplicate-key checks apply.
- Require HTTP 200. Parse the decoded JSON with `reviewNoteFeaturesFor(requestedEventId).parse(value)`. A missing or inaccessible note returns JSON `null`. Treat it as unavailable. Reject malformed or mismatched results.
- Each non-null response contains exactly `eventId`, `status`, `reason`, `partial` and `candidates`. The server returns at most 12 candidates in ascending permanent ID order. The entire JSON response fits in 32 KiB, including the event ID. Overflow produces `review` with `limit`, `partial: true` and no candidates.
- Each candidate contains only `id`, `revision`, `app` (Estio or both), `name`, `purpose`, `link`, `match` and `placement`. Render the current name and purpose as untrusted plain text. Their limits are 160 and 4,000 UTF-16 units. The evidence distinguishes owner descriptions from verified links, name or alias matches from weak or absent matches, and placement consistency from conflict or uncertainty.
- Load the original comment, goal and selection separately with `read-review-note`. The choices omit those fields, alias text, old names, authors, account and session details, tickets, source evidence, decisions and work.

| Status | Reasons | Owner action |
| --- | --- | --- |
| `suggestion` | `linked-name`, `linked-alias` | Inspect the sole candidate. Leave it unselected. |
| `choose` | `multiple-features` | Compare every purpose on the page. A strong match cannot resolve the choice. |
| `review` with complete results | `page-or-region`, `placement-uncertain`, `weak-text`, `competing-actions`, `changed-revision`, `no-feature` | Review the evidence. Keep the note unfiled while uncertain. |
| `review` with `partial: true` | `library-unavailable`, `incomplete-links`, `limit` | Explain that evidence is incomplete. Never promote a remaining candidate. |

Keep all choices unselected. Discard delayed results on refresh, selection change, close, denial or session change. Keep results in memory only. Exclude them from logs, storage, analytics, caches, prompts and shared snapshots. All handler responses use `Cache-Control: private, no-store`. Follow the [memory error contract](memory-api.md#errors-privacy-and-retry). Clear private state on 403 or upstream 401. Close the surface on 404. Treat failures as unavailable.

## Authority and limits

The handler pins the original administrator, Clerk session ID and request before streaming. It passes them to [withLibraryReviewNote](../../lib/build/review-note-history.ts) through the third argument. The [matcher](../../lib/build/review-note-features.ts) shares one repeatable-read snapshot with the saved note. Its standalone entry still accepts exactly one event ID.

The [history checks](review-history-api.md#authority-and-isolation) apply throughout. Only the original author with current Estio platform administrator and pilot OWNER access can read the choices. No active Location or Review ticket is required. Final shared locks protect the account, membership, origin and edition through commit. The reader rechecks the session after commit. Changes invisible to the request can escape detection.

A result describes the saved observation and the current inventory snapshot. It proves neither live placement nor publication. No association, correction, decision, receipt, task or agent action follows. Any future confirmation must recheck the owner, event, complete choices, revision and directed links. The picker, save transport and activation remain separate.

## Local verification

Base `c37c3e35e6216155e2c4652451d158292fa76bb4`. Tested staged tree `eea176d2fa7c43bef8ec984b45bccbcdffef20e5` before this report. All 181 focused tests passed with zero skips. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed.

- The [route fixture](../../lib/build/review-note-features-api.db.test.ts) called the actual POST in process with simulated Clerk and Next request state. It seeded synthetic saved notes and used the real scan, rename, approved alias and distinct-purpose review. A competing purpose required a choice. A stale link preserved the remaining candidate and marked the result partial.
- The fixture changed sessions, account ownership, membership and the memory switch during streaming. It also changed authority during note, graph and final lock waits. Pending reads failed privately. Fresh authorized reads succeeded. The fixture compared notes, nodes, edges, control, tickets, memory, jobs and conversations before and after reads.
- The [contract tests](../../lib/build/review-note-features-api.test.ts) rejected extra fields, mismatched IDs, invalid evidence, duplicate or unordered candidates and oversized results. Both browser bundles excluded Prisma, Clerk and server readers. The existing matcher, history service, memory actions and routing tests also passed.

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f` with a fresh script. Start with the [guarded archive](combined-checks.md) through the legacy client export. Use the staged Git tree or committed candidate. Keep both private Prisma copies, generation guards and EXIT cleanup. Append these commands to that script.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/review-history-api.ts","lib/build/review-note-features*.ts","lib/build/review-note-history*.ts","lib/build/review-authority.test.fixture.ts","lib/build/product-memory*.ts","lib/build/test-postgres.ts","lib/auth/dearbuild-product-routing.test.ts","app/api/build/product-memory/route.ts","app/(main)/dearbuild/product-memory.tsx","app/(main)/dearbuild/access-boundary.tsx"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-note-features-api,review-note-features-api.db,review-note-features.db,review-note-history.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,pending-decisions.db,briefing-work.db,subject-discussions.db,review-note-storage.db,operator-recheck.db,access}.test.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy,host-brand,estio-public-site-policy}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
grep -q '^# fail 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

The run used Node 26.6.0, private Prisma 6.19.2 clients and disposable PostgreSQL 17.10 on Unix sockets. It excluded the separate history transport migration, signed-in UI, live authentication, proxy behavior, shared databases, providers, workers, full builds and deployment.
