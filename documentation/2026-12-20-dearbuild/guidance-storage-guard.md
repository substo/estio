# Library proposal storage guard · 3.5f4b

Local candidate from `0091320e`. **Keep sharing disconnected.** This [migration](../../prisma/migrations/20261220030000_dearbuild_guidance_storage_guard/migration.sql) adds two triggers and their functions. It changes no rows, table grants, models, callers or approval rules. Keep the [application check](guidance-write-guard.md) for early rejection and receipt handling.

## Write order

- Use read committed. The [submission service](guidance-service.md) still locks the ledger and project before appending original feedback, a pending decision and consent in one transaction. Preserve this order. A direct writer that upgrades a shared lock can deadlock with another writer. Abort the transaction on error.
- Before a memory insert, PostgreSQL takes project `FOR KEY SHARE`. The [existing consent trigger](guidance-consent-storage.md) takes `FOR UPDATE`. These locks conflict until transaction end. Separate volatile queries see committed changes after a wait. Both sides reject stronger isolation levels with stale snapshots.
- When consent wins, the memory guard follows the target record, proposed citation and all earlier record citations in the project. It follows indirect references too. An edit that replaces evidence cannot free an alternate record. Both linked event IDs resolve to protected records. The guard checks their original scope, author, kinds, revision and citation. Missing or inconsistent endpoints stop appends. A missing predecessor or citation in the traversed history also stops the write. A filing change or rename never moves the protection.
- When memory wins, the existing draft check rejects a later revision. The additional consent check runs after insertion. It rejects any other event on either original record or citing either record, even if a later edit replaced that citation. An invalid row aborts the whole statement. The two guards also see earlier writes in their own transaction.
- Both functions run as their owner with a fixed search path and qualified tables. `row_security = off` causes an error if policies would filter the owner's lookup. An old writer needs no private read access. The migration revokes public execution of both functions.

The checks use project-wide record IDs. They do not compare prose, infer missing links, validate human intent or replace full journal replay. Independent records and editions retain their ordinary review paths. The migration preserves earlier approvals, including any unauthorized historical acceptance. It prevents further changes to those chains. A reader can still show a pre-existing acceptance as active. Check query cost at production scale before connection. Each append checks project links, and a new link can scan project history.

## Before rollout, restore or rollback

1. Close entry and drain writers. Verify backups, migrations, trigger owners and lock timing. The migration has a five-second lock timeout. Preserve the additive schema on binary rollback.
2. Restore into isolation. Replay both journals, verify cited revisions, recompute snapshots and [consent digests](guidance-consent-storage.md), and compare all links and accepted decisions with trusted history. Check alternate and changed citations. Stop on any discrepancy. Restore can load rows before triggers exist. Never infer approval or repair records from current filing.
3. Inspect direct, inherited and default grants, role membership, ownership, schema creation, function execution, trigger status and replication privileges. Keep DDL, trigger management, replication and owner access outside application roles. Verify enforcement with actual serving and rollback roles before reopening.
4. The [restore script](../../scripts/postgres/restore.sh) omits ACLs and gives the application broad public-table access. Default grants also reach new tables. Restore can reinstate public function execution. Reapply and check required restrictions. The two new triggers check the invoking table. They cannot provide private read isolation to a role with table access. A role with consent INSERT can still submit a structurally valid new link. Limit that privilege to trusted submission code before connection.
5. Keep incompatible writers disabled. A missing consent table stops memory inserts. A missing individual link can look like ordinary memory. Preserve and reconcile all histories before resuming writes.

## Later owner review

A later migration must allow only a dedicated, separately authorized review operation through this guard. Keep general writers blocked. Give only a trusted review service access to a fixed-search-path function with a separate non-login owner. Deny application membership in that role. Never trust a client flag, session setting or receipt as approval.

One option is a private review table outside blanket grants. Give only that function's owner permission to write it. Require the trigger to match a single-use authorization to the exact review event and payload in the same transaction. The trigger runs as its own owner, so its current user cannot identify the caller.

Require a fresh explicit action by the original owner. Bind the exact consent, feedback, displayed draft, active predecessor and project-visible reason. Lock in service order. Recheck current authority, filing, comparison, publication, citations and revisions after waits. Append only the verified review and its durable evidence atomically. Preserve prior decisions until explicit supersession. This change creates no such function, role or exception.

## Local verification

Follow the [private archive checks](../2026-12-19-dearbuild/combined-checks.md), [five client instructions](guidance-consent-storage.md#local-checks) and [focused service suites](guidance-service.md#local-verification). Run `python3 scripts/local-heavy-work.py status` first. Use the typecheck gate and a staged archive, empty home, dummy URLs and blocked fetch. Copy both Prisma packages privately. Check each sole generator and real input and output paths before every validation and generation. Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients`, strict focused TypeScript and the serial offline suites. Require zero skips.

The [consent fixture](../../lib/build/review-guidance-consent.db.test.ts) reproduces the old bypass on the preceding schema and migrates that exact history. It also exercises the pre-consent Prisma client, raw SQL, current client, inherited grants, forced row security and an owner restore without ACLs. The restore reproduces relevant role and table grants on a synthetic Build database only. It does not run the server recovery script.

### Results

The baseline consent suite passed all 14 tests on `0091320e`, including the older client's unauthorized writes. Staged tree `8244c5fb79f55b86a649028af5059b191058caa8` passed **199 tests with zero skips**, strict focused TypeScript and Git whitespace checks. Only this guide changed afterward.

- PostgreSQL 17.10 ran on private sockets. Empty, populated, repeated and restored migration checks passed. Forced migration failure rolled back both functions and triggers. The Prisma Build schema comparison passed. All five private Prisma 6.19.2 clients retained the existing unrelated `SetNull` warning.
- Real lock waits exercised each commit order. The losing write failed. The tests also rejected conflicting writes within one transaction, one data-modifying CTE and multi-row statements. Repeatable read and serializable transactions could not use stale data.
- The old client reproduced the original approval before migration. After migration, SQL could neither supersede it nor accept an alternate record after a citation change. Incomplete history blocked review. Independent acceptance, supersession, Substo writes and authorized receipt recovery still worked.
- No live privileges, production data, provider, agent, full build, deployment or connected approval entered these checks.

## Combined verification · 20 December 2026

Local candidate `12dcb890` includes the database guard from `dd31b49f`. The combined run passed **233 tests with zero failures and zero skips**. The private PostgreSQL rehearsal passed on empty, populated, repeated and restored databases. Strict focused TypeScript and Git whitespace checks passed. All five Prisma schemas retained the existing `SetNull` warning.

Use the five private clients and the preparation steps above. Include the following suites in the compiler and run them serially with a 90-second test timeout. Include middleware, Workspace, the offline owner fixture, both Product memory and filing handlers, agent briefing, product memory and review guidance in the compiler.

```zsh
suites=(lib/build/{review-guidance.db,review-guidance-service.db,review-guidance-consent.db,review-note-association.db,review-note-history.db,routing-owner-status.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,product-identity-store.db,subject-briefing.db,operator-recheck.db,review-note-storage.db,review-note-association-storage.db,review-note-association-api.db,routing-inbox.db,briefing-assignment-flow.db,feature-comments.db,review-launch-http.db,review-history-api.db}.test.ts)
```

The test preserved the synthetic approval that the older writer inserted before migration. The guard blocked further changes to that history, including changes after reuse of an earlier citation. A restore without access controls followed by broad application grants still blocked the tested writes. This result cannot establish actual production permissions. Keep connected approval disabled pending the dedicated owner operation and verification of prior approvals.
