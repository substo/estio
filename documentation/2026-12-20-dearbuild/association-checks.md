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

## Next acceptance

1. **3.5c2** — Verify the original author, signed-in administrator, active owner membership and current session. Bind the review to the exact choices and association revision. Reject a new competing link or changed permission during a wait. Authorize recovery before returning an earlier receipt.
2. **3.5c3** — Connect the private handler after the service passes. Return enough information to show what changed. Keep private evidence, session information and graph details on the server.
3. **3.5c4** — Show the original, current choice and reason for each correction. Require an explicit selection or removal. Show the difference between an idea and a request. Recover an uncertain submission without making another choice.
4. **4.1** — Read the latest confirmed choice for the [routing preview](../2026-12-19-dearbuild/routing-preview.md). Discard an obsolete pending destination. Reconcile any earlier possible delivery before considering a new one.

The local task checkout remains clean, registered and retained for integration. It had no application build output. No shared database, live authentication, worker, full application build, push or deployment was involved.
