# Owner corrections for a Library comment

**20 December 2026 · Local storage only.** Candidate `2d129292` includes `25c748ac`. The [storage contract](../2026-12-19-dearbuild/review-note-association-storage.md) describes the migration and recovery procedure. No page or endpoint can save an association yet.

## What an owner correction preserves

One original comment says “Import video” and gives the goal “Keep my notes”. The fixture links two confirmed features to the same Library page. The owner can change where the comment belongs without rewriting the original.

| Revision | Feature | Classification | Result |
| --- | --- | --- | --- |
| 0 | Unfiled | None | The original observation exists on its own. |
| 1 | Import video | Idea | The first choice and its evidence remain available. |
| 2 | Search saved sources | Request | The correction records a different intended outcome. |
| 3 | Unfiled | Undecided | The note stays unfiled even if the first request is retried. |
| 4 | Search saved sources | Request | After restoration, a new choice uses the remaining link. |

The [storage test](../../lib/build/review-note-association-storage.db.test.ts) supplied the authority and evidence directly. Concurrent corrections produced one revision. A retry of the original change returned its first receipt. Changing the reason or selection under that same change ID failed. The saved note and history survived a feature rename, removal of its old link and a database restore. No job, discussion or accepted guidance appeared.

## Combined checks

The [rehearsal](../../scripts/test-dearbuild-project-migration.cjs) used disposable PostgreSQL 17.10 on a private Unix socket. It validated and generated five Prisma 6.19.2 clients inside a temporary source archive. Each schema retained the existing unrelated warning about `SetNull` on a required field. The initial, populated, repeated and restored migration checks passed. The previous application client could still read and save original notes.

All **196 focused tests passed with zero skips**. Strict targeted TypeScript and Git whitespace checks passed. To reproduce, follow the [five-client rehearsal](../2026-12-19-dearbuild/review-note-association-storage.md#local-rehearsal) at this candidate. Include the Review endpoint, briefing assignment flow and new conversation bridge database tests in the same run. The temporary source archive and private clients were removed.

## Original acceptance sequence

1. **3.5c2** — Verify the original author, signed-in administrator, active owner membership and current session. Bind the review to the exact choices and association revision. Reject a new competing link or changed permission during a wait. Authorize recovery before returning an earlier receipt.
2. **3.5c3** — Connect the private handler after the service passes. Return enough information to show what changed. Keep private evidence, session information and graph details on the server.
3. **3.5c4** — Show the original, current choice and reason for each correction. Require an explicit selection or removal. Show the difference between an idea and a request. Recover an uncertain submission without making another choice.
4. **4.1** — Read the latest confirmed choice for the [routing preview](../2026-12-19-dearbuild/routing-preview.md). Discard an obsolete pending destination. Reconcile any earlier possible delivery before considering a new one.

The local task checkout remains clean, registered and retained for integration. It had no application build output. No shared database, live authentication, worker, full application build, push or deployment was involved.

## Owner service and routing

**20 December 2026 · Local candidate `bb1f3513`.** The [owner service](../2026-12-19-dearbuild/review-note-association.md) and [routing reader](association-routing.md) now operate on the same saved choices. Neither has a live caller. This check preceded the [filing endpoint](#private-filing-api).

| Change | Task commit | Local commit | Verified result |
| --- | --- | --- | --- |
| 3.5c2 · Authorize filing | `9d54915f` | `a444c2f4` | A new competing link or changed permission blocks the pending edit. |
| 3.5b4 · Compare from Saved comments | `5298ff04` | `d152ac9c` | The [browser journey](compare-owner-journey.md) kept the original and both drafts. Revocation cleared the workspace. |
| 4.1a3 · Check related work | `e9a47e59` | `bb1f3513` | An explicit removal withheld the result. The reader never fell back to the earlier association. |

A separate scratch check connected the actual owner service to the routing reader. It used the [routing fixture](../../lib/build/routing-association.db.test.ts) with two confirmed features and three discussions. Each command used the corresponding option from a fresh owner review. The test held a temporary server key in its own process.

1. File the comment as an idea for **Import video**. Only the Estio import discussion appears at revision 1.
2. Correct it to a request for **Search saved sources**. Only the Estio search discussion and its proposal appear at revision 2.
3. Remove the association at revision 3. Retry the original and corrected commands. Both return their original receipts. The note stays unfiled. Only the three association records changed.

Both positive reads withheld delivery because coverage was incomplete. A future action must verify the latest revision inside its own transaction. A correction can commit after the reader takes its snapshot. The inbox must also reconcile a possible earlier send before routing again.

### Verification scope

- At `a444c2f4`, 224 service, history, identity, authorization, discussion and work tests passed. The previous application client read the original notes.
- At `d152ac9c`, all 37 [comparison and browser checks](compare-owner-journey.md#reproduce) passed with GPU acceleration disabled in the private copy.
- At `bb1f3513`, 69 tests passed, including the temporary service-to-reader case above. The runs overlap. All three had zero skips. Focused strict TypeScript and Git whitespace checks passed.

The [isolated setup](../2026-12-19-dearbuild/combined-checks.md) used temporary source archives, private Prisma clients, simulated Clerk and disposable PostgreSQL. All three clean task checkouts are registered and retained for integration. None had application build output. No shared key was provisioned. No live service, shared database, agent delivery, full application build, release merge, push or deployment was involved.

## Private filing API

**20 December 2026 · Local candidate `074eecc3`** includes task `cf8d436f`. The [private POST](association-owner-api.md) accepts an explicit owner choice for one original Library note. It returns a receipt for that change. Read the current state separately after each receipt. Filing never approves a task or sends a message.

A scratch extension to the [HTTP fixture](../../lib/build/review-note-association-api.db.test.ts) added two Estio discussions and a Substo discussion for the same search feature. The real middleware and handler saved each change in disposable PostgreSQL. The [routing reader](../../lib/build/routing-association.ts) checked each result under the same simulated owner.

| Step | Saved state | Related discussion |
| --- | --- | --- |
| The session changed during commit. The first response withheld the receipt. | Revision 1 kept the import idea. | Estio import only. |
| Two corrections competed. One succeeded and the other returned 409. | Revision 2 kept the winning search request. | Estio search only. |
| The owner removed the choice and retried the initial command. | The API returned receipt 1. Revision 3 remained unfiled. | None. The reader withheld the result. |

The seven fixture checks passed. The two positive reads reported incomplete coverage and unknown delivery. The original observation, discussions, jobs, guidance, graph and control stayed unchanged.

### Remaining acceptance

- The [stock Next.js check](association-next-route.md) verified the listener binding locally. Verify that trusted ingress replaces the public port with 443 on both deployment slots. Repeat the test with real authentication.
- Use the existing Workspace access boundary. An authorized disabled response keeps read-only comparison available. A loss of access clears the private workspace.
- Let the owner inspect every purpose before choosing one. Show the difference between an earlier receipt and the current choice. Require explicit removal and deliberate retries.

### Combined verification

All **302 tests passed with zero skips**. Focused strict TypeScript and Git whitespace checks passed. Use the [3.5c3 isolated recipe](association-owner-api.md#local-verification). Include the routing association, work evidence and preview tests. Include the four [Saved comments browser suites](compare-owner-journey.md#reproduce) with GPU acceleration disabled in the private copy. The scratch check above reused seven tests and added routing assertions.

Three private Prisma clients passed validation and generation. Each schema retained its earlier warning about `SetNull` on a required field. The previous reader matched the original notes. The clean, unpublished task checkout remains registered and retained for integration. It had no application build output. No live sign-in, shared key, proxy change, worker, full application build, push or deployment was involved.
