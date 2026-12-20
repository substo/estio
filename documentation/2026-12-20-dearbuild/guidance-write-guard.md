# Library proposal containment · 3.5f4a

Local candidate on `t3/guard-linked-guidance-writes` from `852eea71b71ecd1e790cd870c4ac720f83ded0af`. **Keep sharing disconnected.** This step adds no acceptance path.

## Reproduction and change

In a private archive of the base, the [service fixture](../../lib/build/review-guidance-service.db.test.ts) saved two pending decisions for one request. The ordinary writer accepted one. After the owner filed the request under a different feature, the existing Product memory POST accepted the other. Both became active at revision 2 in the original Estio briefing. This used synthetic owners, in-process requests and disposable PostgreSQL.

The [writer](../../lib/build/product-memory-store.ts) now takes the ledger lock, then project `FOR KEY SHARE`, then the node lock. The consent trigger takes project `FOR UPDATE`. The two locks conflict through commit. Fresh read-committed statements see consent after a wait. An initial exclusive project lock also blocked the rename trigger while waiting on its node. The shared lock lets that trigger finish.

- After strict replay, `saveEvent` checks the target record, every past feedback citation and the proposed citation. It matches either linked event ID in the project. Changing the filing, feature name, owner or most recent citation cannot remove protection.
- Ordinary creation with linked feedback, edits, acceptance, dismissal and supersession fail. This includes goals, alternate records and exact proposal retries. The HTTP handler and the unique-conflict receipt transaction use the same check. No command field can override it.
- Only a boolean returns from the lookup. A conflict uses the existing generic error. Missing storage or insufficient privileges stop proposal operations. Active row filtering also blocks them. No read, prompt or pending projection changed.
- Immutable feedback retains its exact ordinary duplicate receipt. Only the [original authorized service](guidance-service.md) can recover a consent receipt. Its two new events precede consent in one transaction. Replays never approve a draft.

## Rollback and database limits

The [storage test](../../lib/build/review-guidance-consent.db.test.ts) used the pre-consent Prisma client from `85a7e224`. Its synthetic read role could not insert. With memory `INSERT` added, that role inserted valid review and edit events without consent access. The current reader accepted the historical approval. The new writer blocked further changes, including supersession and acceptance of an alternate proposal whose latest edit cited unrelated feedback.

The [memory trigger](../../prisma/migrations/20261219313000_dearbuild_product_memory/migration.sql) validates structure and predecessors. The [consent trigger](../../prisma/migrations/20261220020000_dearbuild_review_guidance_consent/migration.sql) checks at link insertion only. An older binary or direct SQL writer with sufficient grants can still bypass this application change. An entirely absent link looks like ordinary memory. New independent feedback can also repeat the same prose. Never infer consent from words or identifiers.

The [restore script](../../scripts/postgres/restore.sh) restores without ACLs and grants public-schema table access to `estio_app`, including default grants for future owner tables. Revoking access from `PUBLIC` alone cannot remove those grants. Live privileges remain unverified. Drain writes before rollback. Keep incompatible writers disabled. Preserve all histories and verify links, digests, grants and accepted revisions against trusted history before reopening.

## Minimum options for 3.5f4b

1. Add a private, fixed-search-path `SECURITY DEFINER` insert trigger on memory. Check the same record and historical citations under the project lock. Require read committed and a fresh lookup after waits. Check the reverse race on consent insertion too. Reject pre-existing alternate uses and later revisions. Test multi-row statements, both commit orders and restore.
2. Alternatively, revoke direct memory and consent inserts from all application and rollback roles. Permit only narrow database functions that enforce the same locks and checks. Expose a boolean guard to the application if it loses direct consent reads. Keep consent creation atomic and separate from any future approval.

For either option, audit inherited roles, ownership, default grants, restore grants, trigger control and replication. Keep DDL and trigger bypass privileges outside application roles. Test effective access with the actual role definitions before connection. Separate original-owner acceptance and current filing checks remain future work.

## Local verification

Follow the [service checks](guidance-service.md#local-verification) and [private client procedure](guidance-consent-storage.md#local-checks). Use the same focused suites. The new cases run in the existing service and storage fixtures.

Staged code tree `fba0823009fc9de36255a800a45196c38762a207` passed **191 tests with zero skips**, focused strict TypeScript and Git whitespace checks. Only this handoff changed afterward.

- A real unique-index wait queued consent between the failed append and the exact receipt retry. The ordinary retry returned a generic conflict. A separate race confirmed that a waiting acceptance saw the committed link. Role revocation during lookup returned a denial.
- The service retained authorized receipt recovery after correction, removal and rename. Pending decisions stayed visible and inactive. Neither edition received new guidance. Ordinary independent owner operations and historical reads still passed.
- The local heavy-work gate serialized the checks. The staged archive used an empty home, dummy URLs, blocked fetch and private Prisma packages. All five schemas passed path and generator checks before validation and generation. Prisma 6.19.2 retained the unrelated `SetNull` warning. PostgreSQL 17.10 ran on private sockets. Empty, populated, repeated and restored migration fixtures passed with prepared clients. The exit trap removed the archives.
- No live access, shared database, agent, provider, configuration change, full build, release integration or deployment entered this work.

## Combined owner verification

Local candidate `0091320e` includes the application guard from `101b3ad5` and [Filed comments navigation](feature-comments-paging-view.md) from `29cb3755`. **126 tests passed with zero skips** and focused strict TypeScript passed. Offline Chrome reached the third page by keyboard at 1440 and 390 pixels. The operator, receipt and briefing tests ran against disposable PostgreSQL. The legacy database insert remains a demonstrated gap. No connected sharing action exists.

Use the [combined verification setup](guidance-service.md#combined-verification) with this suite list in place of its full list.

```zsh
suites=(
  'app/(main)/dearbuild/'{filed-comments,filed-comments-owner-journey,filing-owner-journey}.browser.test.ts
  lib/build/{feature-comments.db,feature-comments-api,review-guidance.db,review-guidance-service.db,review-guidance-consent.db,product-memory-api.db,product-memory-store.db,operator-recheck.db,review-note-association-api.db,subject-briefing.db}.test.ts
)
```
