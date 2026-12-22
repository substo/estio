# DearBuild Phase 2 — Project access and durable memory

The first acceptance example is Studio Library → Add source. A new conversation must find an earlier decision, its reason and evidence. It must preserve human notes when a URL already exists. The [implementation plan](../dearbuild-implementation-plan.md) defines tasks 2.2 through 2.7 and the full acceptance test.

## Task 2.1a — Database foundation

Reviewed `ad30b870` from `t3/dearbuild-database-foundation` and included it in local candidate `bb57b369`. See [migration and recovery](project-migration.md). PostgreSQL assigns the five existing Build tables to one project. It checks both ends of a graph link. No account received membership. The database still rejects a second project. Existing application queries can still address global records.

### Combined checks at fd185384

- Ran `node scripts/test-dearbuild-project-migration.cjs` on PostgreSQL 17.10 using a private socket. Empty, populated, repeated and restored fixtures passed. Populated counts remained one control, two nodes, one edge, two jobs and one conversation. All original field values matched. The test covered rollback, restore, old and new clients, deferred edge checks and rejected cross-project links.
- Used the schema from release revision `3b7c7ee7` for the previous client. Its Git blob matches the original task base. This avoids a dependency on unpublished test history. Both schemas have the same existing Prisma warning about a required relation with `SetNull`.
- Generated Prisma 6.19.2 in an isolated source copy. Used private copies of Prisma packages. Ran the [Phase 1 combined suite](phase-1.md) with the status tests and `DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin`. All 177 tests passed with zero skips. The first copy omitted public assets, Next configuration and Form files. Restoring those inputs fixed three fixture failures without changing application code.
- Focused strict TypeScript passed for the page tests, database fixture, Product view and their imports. Whitespace checks passed. Temporary databases and source copies were removed. The two unrelated baseline tests recorded in Phase 1 were outside this selection. No full build, production access, live authentication, worker activation or deployment occurred.

## Task 2.1b — Scope application access

Keep the pilot constraint and existing authentication throughout these steps. Apply the project restriction before ordering, limiting, locking or returning rows. Preserve the old advisory lock while older writers can run. Test with synthetic foreign records inside disposable databases only. Do not start a second project in a shared environment.

| Step | Scope | Acceptance |
| --- | --- | --- |
| 2.1b1 | Bind the server project after admin, worker or explicit CLI authorization. Convert external reports, stories, design settings and the shared control bootstrap. | Forged selectors fail. Wrong-project records remain inaccessible. A concurrent stale report cannot overwrite a newer revision. Reports grant no execution authority. |
| 2.1b2 | Scope operator reads, snapshots, files, guidance, product memory, node changes, links, job proposals and approvals. | Foreign data cannot displace a pilot job from the latest 200. Foreign file, node or approval references fail without partial writes. Lease tokens stay out of responses. |
| 2.1b3 | Scope conversation reads, history, row locks, thread mirrors, proposals, relay, archive and recovery. | The same synthetic thread ID in two projects cannot expose messages, start duplicate work or transfer an approval. Preserve existing conversation links. |
| 2.1b4 | Scope repository scans, bulk SQL, change propagation, watch references, daily review and stale evidence. | Verify repository identity and pinned revision. Repeating an unchanged scan affects zero rows. No foreign page changes freshness or enters a review. |
| 2.1b5 | Scope worker claims, renewals, completions, quotas, actions, recovery scripts, artifacts and cache keys. | A wrong project or stale lease changes zero rows. Resolve linked IDs inside the project. Reject mismatched reports and retries. Respect pauses and preserve existing opt-ins. |
| 2.1b6 | Audit every API, CLI and direct database caller. Exercise the combined application with independent project fixtures. | Test revoked authority, retries, locks, cross-project data and overlapping identifiers. Record which keys still require database changes. Fail closed wherever identity remains uncertain. |

Use Astra 6.3 High for changes to authorization, data integrity and execution. Use Sol 6.2 for bounded fixtures and operator guidance. Review the project context from 2.1b1 before splitting dependent work. Serialize changes to the same functions. Run combined checks after each integration.

### Before wider use

Keep existing global keys and pilot defaults until legacy writers retire. A separate migration must distinguish row IDs from project-local keys before real projects can share those keys. Preserve existing links and audit history. Test the transition on disposable data. Verify membership revocation, project credentials, runtime privileges and restore procedures before considering onboarding. Admission of another project remains a separate decision under Phase 5.

## Task 2.1b1 — Project context, reports and Design

Reviewed `bb385e03` on `t3/dearbuild-project-boundary` and included it as `716a973e` in the local test candidate. The [access contract](project-access.md) describes the trusted project context. The API authenticates the existing admin or worker before accepting a command. Requests cannot supply project selectors. External reports, stories, Design and the shared control bootstrap use the pilot context. Direct database tools keep their separate operator authority.

The combined suite passed 192 Node tests with zero skips using the isolated Prisma client and PostgreSQL fixtures. The seven Python recovery tests also passed. Two concurrent external reports used the same revision. One succeeded, the other failed and the simultaneous story edit survived. Foreign test records stayed unchanged. Those records used separate test tables. The migrated database still permits exactly one project and has no seeded memberships.

Focused strict TypeScript passed for the API routes, Design page, modified scripts, access tests, Atlas preview, Product view and database fixtures. The candidate passed the Git whitespace check. The temporary source copy, generated client and disposable databases were removed. The unpublished task checkout remains clean for integration with no compiler cache to reclaim. No full build, real sign-in, service change or release occurred.

### Integration order

- Task 2.1b2 scopes workspace reads and operator writes. Pass context through the shared approval, routing and memory functions. Check for unwanted worker metadata in responses.
- Task 2.1b3 follows those shared functions. Scope the conversation lists, individual reads, row locks, plan creation, relay, archive and approval links. Incoming work must not change another project's conversation or queue.
- Task 2.1b4a can run alongside 2.1b2. It owns only the inventory reconciliation function and source identity checks. Test bulk SQL, graph propagation, repeated scans, invalid records and transaction rollback. Review the shared store imports when combining both changes.
- Task 2.1b4b still needs verified repository and revision provenance, daily selection and watch handling. Coordinate its claim and lease checks with 2.1b5. Check every future worker admission operation against the same project context.

A valid server context alone does not filter database rows. Keep the pilot restriction in place through the combined isolation audit.

## Task 2.1b4a — Persisted inventory and graph

Reviewed `0e08fcd6` from `t3/scope-project-reconciliation` and included it as `b47c4865`. The [inventory reconciliation tests](inventory-scope.md) cover scoped reads, naming refreshes, link changes, historical records and rollback of a late collision. An exact repeat leaves the stored update time unchanged. The Settings label needs to describe the last saved inventory update. A successful check alone need not refresh that value.

A separate full-map check read the clean Git candidate with the repository scanner. The test saved 2,435 source records, 9,154 import links and 161 pages in disposable PostgreSQL. The request size was 767,948 bytes. Repeating the snapshot returned zero changes, invalidations and renames. Counts and the control record stayed identical. Neither run created jobs or conversations. This confirms local reconciliation at the observed size. It does not establish worker startup or live inventory status.

### Next inventory checks

1. **2.1b4b1 — Verify the scan source.** The one-shot diagnostic already checks a pinned Git tree. The scheduled scan still enumerates working files and skips missing sources. An incomplete list can mark existing screens removed. Verify the trusted repository and reviewed revision before accepting replacement inventory. Fail before any write on an incomplete checkout, changed revision or malformed source set. Test a tracked page missing from the working directory separately from a committed deletion. Keep a last known good map on failure.
2. **2.1b4b2 — Scope scheduled review.** Filter watches, references, daily selection and grants before ordering or limiting. Keep previous pages out of current review. Check replays, revoked grants and mixed project fixtures before testing job claims.
3. **2.1b5 — Worker operations.** Bind worker permissions to the same project and repository. Use project-scoped checks for claims, conversation references, leases, checkpoints and retries. Keep execution disabled during diagnostics.

The combined suite passed 224 Node tests with no skips and seven Python recovery tests. Focused strict TypeScript and whitespace checks passed. Temporary sources and disposable clusters were removed. The clean unpublished task checkout remains available for integration. It had no compiler cache. No live worker, shared database, full build or deployment was involved.

## Task 2.1b2 — Workspace queries and approvals

Reviewed `b2f1301a` on `t3/dearbuild-workspace-scope` and included it as `db009220`. The [workspace contract](workspace-scope.md) scopes data before applying the 200-job limit. Approval checks include node revisions, the current plan and earlier started work. Browser responses omit worker admission metadata, leases and local checkout paths. The combined operator API still calls conversation readers. Task 2.1b3 covers those paths.

The initial combination with inventory changes passed 234 Node tests. After adding [the startup migration](phase-1.md) and applying it in the shared fixture, `d139507f` passed 242 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. The [reproduction guide](combined-checks.md) includes the old and current Prisma clients and a separate full-map check. The temporary source copies and database clusters were removed. Both task checkouts were clean, had no compiler cache and remain available for integration because the commits are unpublished.

The next parallel changes use separate modules. Task 2.1b3 owns conversations, plan creation, archives and relay. Task 2.1b4b2 owns daily review, watch reads and updates, job selection and claim context. The latter includes the selection part of 2.1b5. Renewals, completion, workflow actions, cache isolation, credential scope and worker operation checks remain separate. No live database, real membership, service change, push, build or deployment occurred.

## Task 2.1b4b1 — Scheduled inventory source

Included `6f072c2a` from `t3/secure-inventory-scans` as `bf52879b`. The [scan checks](inventory-source.md) distinguish a missing working file from a reviewed commit that removes it. Missing files, staged deletions and new unreviewed commits sent no task requests. With the new pin, the committed deletion produced a smaller snapshot. An invalid response prevents the claim and digest update.

The scheduled task cycle and `--once` take a full `REVIEWED_HEAD` from the startup environment. Never derive it from the worker or a moving ref. This pins source evidence only. Keep the private recovery file's existing key list. The separate conversation, usage and release loops still require admission checks. Do not start the service.

Updated [the worker guide](../build-workspace.md) and [the rehearsal](combined-checks.md) at `92f5fc42`. Adding the diagnostics to the combined strict TypeScript check exposed a required Next.js environment property. At `0787a8fe` the isolated Git commands set a fixed `NODE_ENV` and the test overrides specify partial environments. Git still receives no inherited credentials.

## Tasks 2.1b3 and 2.1b4b2 — Conversation and worker selection

Included `05a132a5` from `t3/dearbuild-conversation-scope` as `c67c84c6`. The [conversation checks](conversation-scope.md) cover scoped reads, saved plans, thread bindings, relay, execution mirrors and rollback. Polls read without the Build lock. Delivery and synchronization acquire it before the conversation lock. Only a fresh approval can resume a paused queue. At this revision 260 Node tests passed with no skips, along with seven Python recovery tests and focused strict TypeScript including the scanner and conversation fixtures.

Included `46172f7c` from `t3/dearbuild-daily-selection` as `23540e9d`. The [selection checks](daily-scope.md) cover watch eligibility, rotation, grant validation, expiry, blocked writers and claim scope. They also cover the job selection part of 2.1b5. The task passed 91 focused tests and strict targeted TypeScript. The watch interval blocks immediate repeats. A later report still lacks a token linking it to a specific poll. Updated the lock and replay descriptions at `3d72dc31`.

### Remaining worker work

- Distinguish out-of-order progress under the same live lease from messages that arrive after a lease ends. Confirm a stopped writer independently before any takeover. Expiry alone cannot authorize a retry.
- Check admission and revocation on every independent loop before enabling execution. Keep the pilot constraint through the 2.1b6 audit.

### Combined evidence at 3d72dc31

The isolated [combined suite](combined-checks.md) ran with one Node test process at a time. All 271 Node tests passed with zero skips. All seven Python recovery tests passed. The separate full-map check stored 2,436 records, 9,161 links and 161 pages. A second reconciliation changed zero records. The workspace response omitted the synthetic admission receipt. Reusing the authorization failed. The final run used the focused TypeScript results from the two revisions above and did not repeat the compiler step.

The temporary clusters and fixture copies were removed. All three unpublished task checkouts remain clean and retained for integration. There was no build output to reclaim. No full application build, live authentication, shared database access, worker activation, push or deployment took place.

## Task 2.1b5a — From a conversation to one worker

Included `802d917d` from `t3/dearbuild-conversation-claim-test` as `4c4e0210`. The [handoff fixture](conversation-claim.md) uses the real plan, approval and claim code in disposable PostgreSQL. The example asks to keep the Library note when a URL already exists. It checks the handoff only. The fixture does not implement the Library change or prove that another conversation can retrieve it yet.

- The approved job kept its planning thread, project, base revision, tool permissions, profile, page and linked dependency. Two simultaneous claims produced one 60-second lease. Repeating the claim did not create another attempt.
- After an explicit pause, replaying Start left the queue paused. A fresh approval of one card resumed the queue and added only that card to the plan's started list. The other card stayed proposed. This follows the [existing Start behavior](../software-factory.md#conversation-sync-and-plan-cards-2026-11-07).
- The [combined checks](combined-checks.md) passed 274 Node tests with zero skips, seven recovery tests and focused strict TypeScript. The additional map check covered 2,436 records, 9,161 links and 161 pages. The repeat changed zero records. The workspace hid the receipt and denied reuse of the synthetic authorization.

The task checkout was clean with no compiler output to reclaim. Keep it until integration because the change is unpublished. The temporary source copy, generated clients and fixture databases were removed. No live authentication, worker start, provider request, shared database access, full build, push or deployment occurred.

## Task 2.1b5b — Worker actions and reports

Included `5667c1f9` from `t3/dearbuild-worker-action-scope` as `f82dc4cf`. The [action tests and report checks](worker-action-scope.md) cover competing claims, dispatch, completion, paused queues, pinned deployments, legacy reports and concurrent updates. Pausing the task queue still permits separately approved conversation actions.

The task base predated the project filter on lease expiry. The two branches conflicted at the start of the worker action handlers. Kept the scoped presence update and expiry filter from `23540e9d`. The shared transaction takes the Build advisory lock and locks the pilot control row before updating presence. The action and report handlers use that updated row, including its catalog and current policy. They do not repeat the older unscoped catalog update.

Added a [regression test](../../lib/build/daily-scope.db.test.ts) at `5e6f1f2a`. Both projects have the same control and job IDs and an expired working lease. A legacy merge poll returns no work. Only the pilot heartbeat and expired job change. The pilot keeps its lease token. The other project stays identical. Restoring just the old expiry query in a disposable copy made the test fail because the foreign job changed to `blocked-lease-expired`.

The [combined suite](combined-checks.md) passed 290 Node tests with zero skips, seven recovery tests and focused strict TypeScript. The additional map check stored 2,436 records, 9,161 links and 161 pages. A second reconciliation changed zero records. The workspace hid the receipt and rejected reuse of the synthetic authorization. Both scratch copies and the disposable clusters were removed. The clean unpublished task checkout remains available for integration. It had no build output to reclaim.

The current action protocol cannot distinguish a delayed receipt from a later compatible retry by the same worker. Task 2.1b5b2 owns that change. Authentication of worker identity and live operation remain separate. No live database, actual conversation action, service activation, full application build, push or deployment occurred.

## Task 2.1b5c — Renewals, stop and completion

Included `46bd3205` from `t3/dearbuild-worker-leases` as `e9197e7f`. The [lease checks](worker-leases.md) cover the project, task, worker, lease token, approval and deadline. The server checks the deadline after lock waits and at the final write. A late failure rolls back the transaction, including quota, draft and proposal changes. A stop acknowledgement can close a revoked lease without accepting work.

Extended the [database test](../../lib/build/worker-leases.db.test.ts) at `6a471287`. A delayed heartbeat could not overwrite a returned result, renew a reassigned job with the old token or reopen work after a stopped acknowledgement. The tests compared control, job, node and conversation rows before and after each rejected message. These checks do not order progress messages under one still-valid token. They cannot prove that a remote process stopped.

All 302 Node tests passed with zero skips, together with seven recovery tests, focused strict TypeScript and Git whitespace checks. The [separate map rehearsal](combined-checks.md) covered 2,436 records, 9,161 links and 161 pages. Repeat reconciliation made no changes. The test confirmed the receipt stayed private and the authorization could not be reused. Fixture copies, generated clients and disposable PostgreSQL clusters were removed. The clean task checkout remains unpublished and had no build output to reclaim. No shared database, full application build, worker activation, push or deployment occurred.

## Task 2.2 — Keep product identity through changes

The [current Product view](../../lib/build/features.ts) uses stored IDs for confirmed features. It derives process keys from display names and can infer an area from a task story. A rename can change those keys. Two unrelated processes can also have the same label. The first example follows Studio Library → Add source. An owner wants a duplicate URL to keep the existing human note. A rename must keep that decision attached to the same feature.

1. **2.2a — Resolve identity offline.** Use authorized records and synthetic tests while the remaining 2.1 controls are under development. Prefer explicit IDs and confirmed aliases. Keep edition and project restrictions. Show ambiguous matches for review. A route move or similar name alone cannot transfer a decision.
2. **2.2b — Persist confirmed identity.** After the project access checks, reuse existing nodes and edges. Keep the stable ID across renames. Retain previous names and approved keys with their source. Require an expected revision on edits. Test conflicting names, overlapping projects, retries, old links and a restored database.
3. **2.2c — Connect the Product view and conversations.** Resolve approved prior links to the same subject. Preserve the old view of moved pages. Keep proposals separate when ownership is uncertain. Check a fresh conversation, the original task and both edition filters before adding decision history in 2.3.

## Task 2.1b4c — Independent inventory evidence

Included `dfa80a75` from `t3/dearbuild-inventory-provenance` as `b26a6fb3`. The [HTTP inventory handler](../../app/api/build/worker/route.ts) requires independent evidence for the complete map. It checks the reviewed revision, canonical repository, project, source files, content hashes, imports and uncertainty flags. Reconciliation locks the matching registered repository through commit. Synthetic database fixtures can still supply maps directly. No HTTP caller can request that mode.

**Rollout prerequisite.** Follow the [operator guide](inventory-provenance.md). Supply the exact `BUILD_INVENTORY_EVIDENCE` on the server for each reviewed revision. Keep the worker's `REVIEWED_HEAD` separate. Missing or mismatched evidence returns HTTP 409. This check grants no permission to start a worker or dispatch work.

### Planned automation with Phase 4.4

The [release script](../../deploy-local-build.sh) already gets a fixed `RELEASE_REVISION` from [the candidate check](../../scripts/deploy-candidate.cjs). It rechecks immutable inputs and the deployment lease before staging. Use these controls to avoid copying evidence by hand. This is a proposed integration. No release script or server setting changed here.

1. For a revision authorized for inventory, run the [offline generator](../../scripts/build-inventory-evidence.ts) once against the canonical Git objects. Compare the output's project, repository and exact revision with the reviewed inputs. Record the tooling revision. Never infer approval from a moving branch or from the worker.
2. Stage the verified value privately with that web slot, alongside `ESTIO_WEB_REVISION`. Preserve the previous slot's value for rollback. Keep the evidence out of uploaded source, shared environment files, browser responses and logs.
3. Allow automated replacement only after the [authoritative release manifest](../release-workflow.md) confirms the serving revision, build and slot after soak. Reject staged or draining slots. Drain old inventory writes before switching authority. A local marker alone cannot settle competing writes across slots.
4. Rehearse a failed switch, rollback, stale worker, mismatched digest and repeated successful scan. Preserve the previous map on failure. Report the mismatch for review. Keep worker startup and user approval separate from release publication.

### Combined verification at 461012aa

Extended the [rehearsal](combined-checks.md) to call the real POST handler locally with a synthetic credential and a disposable database. The approved Git objects and an independent scan of the clean candidate agreed on 2,437 files, 9,163 links and 161 pages. Missing configuration and a structurally valid but partial scan both returned HTTP 409. A second full scan made no changes. The test hid the synthetic receipt and rejected reuse of the authorization.

All 310 Node tests passed with zero skips, together with seven recovery tests, focused strict TypeScript and whitespace checks. The Node tests ran one file at a time. Temporary clients and database clusters were removed. The clean unpublished task checkout had no compiler cache to reclaim. No production configuration, activation, release merge, full application build, push or deployment was part of this verification.

## Task 2.2a — Resolve confirmed names and process keys offline

Included `282e58bd` from `t3/dearbuild-product-identity` as `aa54bff3`. The [identity resolver](product-identity.md) handles approved aliases and prior keys within the requested project and edition. In the Studio fixture, “Add source” still identifies the same feature after the owner renames it “Import video” and confirms the old name as an alias. With an additional CRM match, an unqualified request requires review. A current display name alone, a page move or an inferred task area cannot transfer an earlier decision.

The original nine tests and focused TypeScript passed on the task revision. The resolver, its tests and the related contract, Product and page modules matched that revision. The combined candidate passed 44 focused tests with zero skips for identity, features, experience, pages, retired pages, inventory provenance and the conversation handoff. The full-map HTTP rehearsal at `aa54bff3` accepted 2,438 files, 9,166 links and 161 pages. A repeat made no changes. Missing evidence and incomplete inventory both failed. The earlier 310-test result refers to the candidate before this module. The next combined TypeScript selection includes the resolver tests.

Task 2.2b1 will test an internal database service with the existing scoped project access and disposable data. Keep public writes and live retrieval disabled until the project audit. No live knowledge, UI or agent lookup is connected yet. The scratch copy and its databases were removed. The clean unpublished task checkout had no compiler cache to reclaim. No worker activation, push or deployment occurred.

## Tasks 2.1b5d and 2.1b5b2 — Credential separation and action retries

Included `c06f0309` and `c3b9fdac` from `t3/bind-worker-project-identity` as `1499ba14` and `86c822a7`. Included `ca2caf81` from `t3/bind-action-attempts` as `257f6fa9`. Added [HTTP tests](../../lib/build/worker-identity.db.test.ts) covering both changes at `271a3302`.

- Follow [the credential guide](worker-identity.md). The server requires `BUILD_WORKER_HTTP_SECRET` and `BUILD_WORKER_ID` for the worker. The Mac keeps its existing client setting name, `BUILD_WORKER_SECRET`. Reporting uses a separate `BUILD_EXTERNAL_SECRET`. Provision independent random 32-byte values encoded as 64 lowercase hexadecimal characters. There is no shared-secret fallback. Only reconciliation locks the repository registration through commit. Drain in-flight requests before changing any binding.
- Follow [the action upgrade procedure](action-attempts.md). Each retry or read-only check has a fresh private attempt ID. The original action ID still locates the private receipt. The worker verifies the dispatch acknowledgement before sending. A lost completion response cannot trigger a contradictory failure report. Older clients cannot claim actions. An interrupted action requires an explicit read-only owner check. Preserve receipts and worktrees until recovery.
- Credential checks cannot prove a remote writer stopped. They do not authorize worker startup. Keep services disabled until all independent loops have admission and revocation checks.

### Combined evidence at 271a3302

The [rehearsal](combined-checks.md) used the actual HTTP handlers, synthetic credentials, independent Git evidence and disposable PostgreSQL. The reporting credential failed before map creation. The worker accepted 2,438 records, 9,167 links and 161 pages. The test rejected absent evidence and a partial scan. An exact repeat changed nothing. The workspace omitted the synthetic admission receipt. Reusing the authorization failed.

Ran the combined setup with one test process at a time for access, external reporting, project access, worker identity, inventory provenance, action scope, transport, reports, conversation scope, conversation handoff, leases, product identity and diagnostics. All 96 Node tests passed with no skips. All seven Python recovery tests passed. The HTTP tests rejected reporting credentials and incorrect worker IDs for claims, dispatch and completion. They rejected older action requests and accepted a current claim with no work. The action tests rejected late reports across retries by the same worker.

Both implementation branches passed focused strict TypeScript separately. The combined run used the focused runtime tests and Git whitespace checks. It did not repeat the compiler during another checkout's build. The temporary source copy, generated clients and fixture databases were removed. Both task checkouts are registered, clean and retained because the changes remain unpublished. Neither had compiler output to reclaim. No live credentials, shared database, service activation, release merge, full application build, push or deployment formed part of this verification.

## Task 2.2b1 — Store confirmed names and links

Included `13220da8` as `ad989710`. The [identity service](product-identity-store.md) retains the original feature ID and gives each confirmed process a stable ID. A rename preserves the previous name in history. Only explicit confirmation makes it a search alias. The service checks the administrator again after locking and requires the expected revision. Tests used disposable PostgreSQL. There is no public write command.

**Keep shared writes disabled.** The [compatibility check](combined-checks.md) at `31dd2100` uses the reader from release revision `3b7c7ee7`. That reader rejects a feature with identity history and a process record. All active readers and the rollback revision must support both formats before the first shared write. Preserve existing records during recovery.

A separate fixture at `ad989710` showed that the workspace snapshot returned the synthetic approving operator's internal ID. No live records were involved. Task 2.2b2 must remove private attribution and confirmation history from workspace responses while preserving authorized lookup. Check the browser, worker and conversation paths. Complete the 2.1b6 access audit and resolve pilot findings before connecting shared writes.

## Tasks 2.1b4d and 2.1b5e — Watch reports and local worker files

Included `de3b6ba7` as `949b1470` and `290d6ac6` as `3b3c53c3`.

- [Watch reports](watch-receipts.md) require a single-use receipt for the poll, worker, project, reference, URL and revision. It expires after five minutes. Idle polls leave node revisions unchanged. Older clients receive no watches. The earlier server rejects the new poll format. Use matching versions.
- [Local recovery](worker-storage.md) keeps checkpoints, results, delivery files and receipts under the verified project and repository. Job and action IDs stay stable. Matching older files block use until an operator verifies their ownership. Preserve those files. In-memory caches end with the process.
- The first combined run exposed an obsolete response in the storage test's fake server. At `1c23e53e` the fixture checks the poll protocol and returns an empty watch list. All 24 focused worker tests passed. The application protocol stayed unchanged.

### Combined evidence at 1c23e53e

The [combined checks](combined-checks.md) passed 358 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. The additional HTTP rehearsal used a synthetic credential and a disposable database. It verified 2,441 records, 9,184 links and 161 pages. A second scan changed zero records. Missing configuration and partial inventory both failed. The workspace omitted the admission receipt and the server rejected reuse of the synthetic authorization.

Git whitespace checks passed. Temporary sources, clients and databases were removed. All three unpublished task checkouts remain available for integration. They had no build output to reclaim. No shared database, live worker, full application build, release merge, push or deployment was involved.

## Task 2.3 — Preserve feedback and decisions

1. **2.3a — Define revision rules offline.** Preserve the original request, source, author, scope and evidence. Test edits, dismissal, supersession, stale requests and conflicting decisions. A draft from an agent needs explicit owner acceptance.
2. **2.3b — Store the revision history.** After the pilot access audit, add transactional persistence with a checked predecessor and one current revision per subject and decision. Rehearse concurrent edits, retries, rollback and restore. Preserve existing memory and references.
3. **2.3c — Connect owner review.** Authorize the operator and resolve the confirmed feature, area and edition. Show the original feedback, proposed change, reason and evidence together. Preserve previous decisions and attribution. Route uncertain matches to review. Acceptance of a decision grants no execution authority.

Use Studio Library → Add source for the first retrieval check. After a confirmed rename, a new conversation must still find the decision to preserve a human note on a duplicate URL. Cite the accepted revision. Exclude superseded guidance and decisions from another project or edition.

## Task 2.2b2 — Keep private identity history on the server

Included `b1d1b12b` as `4d359741`. The [workspace view](product-identity-view.md) selects the current fields for each node after validating the full record. The snapshot, administrator GET, inspection claim and conversation poll omitted the test operator's identity and private confirmation history. Authorized alias and prior-key lookup still worked. The worker retained the separate task approval. Stored records stayed intact.

At first, the [conversation test](../../lib/build/conversation-scope.db.test.ts) returned HTTP 500 on a workspace read. Its page fixture supplied only a kind and a source path. At `017367cc` the test uses two complete page records with identical paths and different projects. It checks the returned ID and the absence of the foreign name. Invalid stored records still fail the refresh. Check existing records before rollout and preserve their evidence. This change resolves the local snapshot disclosure. The pilot audit and compatible readers, including the rollback revision, remain prerequisites for shared writes.

The [combined checks](combined-checks.md) passed 364 Node tests with zero skips, seven recovery tests, focused strict TypeScript and Git whitespace checks. The extra HTTP rehearsal accepted 2,441 records, 9,186 links and 161 pages. Repeat inventory made no changes. The test rejected missing configuration, partial inventory and repeated admission. It kept the admission receipt private. Temporary clients and data were removed. The clean unpublished task checkout remains available for integration. It had no build output to reclaim. No shared database, live worker, full build, push or deployment was involved.

## Task 2.2c — Follow a confirmed subject through Product and Talk

1. **2.2c1 — Current map.** Show each confirmed feature and process under its permanent ID. Keep its approved edition, area and current name. Preserve directly linked work through a rename. Test an inferred process with a conflicting display name. Confirmation alone cannot establish that work shipped.
2. **2.2c2 — Prior links.** Resolve approved earlier keys and aliases on the authorized server in a concrete edition. Keep direct job links and historical pages working. A reused display key or conflicting match needs review. Return only the permitted current result. Keep confirmation history private. Ignore a late response if the person has changed the link, edition or search.
3. **2.2c3 — Conversation links.** [Ask or change something](../../app/(main)/dearbuild/product.tsx) currently supplies editable text. [Plan creation](../../lib/build/talk.ts) extracts a name from that text. Pass a separately validated subject ID, edition and revision when starting a scoped conversation. Keep the link through transcript replacement, history limits, plan changes and reopening. Recheck the stored subject and operator authority before attaching work. A copied title cannot grant a link or authorize Start. Keep older discussions readable.
4. **Acceptance.** Open a prior Studio Library link after renaming Add source to Import video. Start a discussion and change the visible text. Refresh the transcript and generate a plan with synthetic data. Check that the task still identifies the original feature. Test the same label in CRM, the other edition, a stale revision and a conflicting link. No uncertain match can silently move an older decision.

## Task 2.1b6a — Findings and acceptance tests

Included [the isolation audit](project-isolation-audit.md) from `ecbd7aac` as `877ee6ac`. It examined `3b3c53c3` on synthetic data. The later fixture correction at `1c23e53e` covered the outdated poll response. Task 2.2b2 restricted the workspace snapshot. Neither change resolved the administrator race or the incorrect selection after a rename. Keep confirmation writes in disposable fixtures.

| Finding | Work and test for the combined candidate |
| --- | --- |
| P1.1 • Edit after access ended | 2.1b6b must pass the authenticated account into each interactive transaction. Block an edge edit, revoke access, then release the lock. Expect HTTP 403 and unchanged rows. Repeat for approvals and independent Talk writes. Cover archiving during a read. |
| P2.2 • Previous data remains visible | 2.1b6c must clear all private views on explicit denial. Test an open transcript, an outstanding successful response and further polling. A temporary outage must still preserve the last successful view and warn the user. |
| P1.2 • Work follows a name | 2.2c1 must keep a story-only job separate from a managed feature, before and after the rename. Its title cannot replace the approved summary. A name approval alone cannot mark work done. 2.2c3 must never attach an Estio discussion to the Substo feature that now has the original name. |
| P2.1 • Edition and link conflicts | 2.2c1 must show a confirmed shared feature under either edition while keeping an Estio-only page separate. 2.2c2 must distinguish a job fragment from a feature with an identical ID. Check scoped jobs beyond the latest 200. Preserve the existing job destination and use typed destinations for new links. |

**Order.** Combine server and client access changes before testing late requests against the same candidate. Combine the current Product map before resolving old links. Make the Talk change after the transaction update. Repeat the original audit cases against the combined candidate before any shared write. Reader compatibility also requires a safe rollback revision.

**Live execution remains separate.** E1 requires independent environment, repository and T3 thread ownership before any transcript read. Bind each sync to the verified thread and poll. E2 requires a current profile, permissions and model before any send. E3 requires a trusted destination, repository and admission check for each loop. Test a binding change while a request waits, plus restoration and slot changes. Keep unverified external threads out of relay. Keep M1–M3 for the Phase 5 project boundary.

## Task 2.3a — Original feedback and reviewed guidance

Included `323006d1` as `cb67b22e`. At `5959cb29` the [offline journal](product-memory.md) uses the same feature and process ID checks as the workspace. An agent draft leaves the accepted decision active. An owner must explicitly replace it. Dismissing an edit or replaying an earlier request cannot change the active decision.

In the Library test, revision 4 supersedes revision 2. It directs the agent to reuse the existing source and preserve human notes. The original feedback remains at revision 1 of a separate record. The test reopens the serialized history after a rename. It proves the offline rules only. No database or harness reads this journal yet.

**Persistence sequence.** First rehearse an additive migration and restore using disposable data. Keep an ordered event history with project-scoped record and event IDs. Enforce unique original submissions, predecessor checks and exact citations across the same subject and edition. Then connect the authenticated service. Recheck the actor and subject inside the transaction. Verify source evidence independently. Compare the latest revision and active decision together on retries and concurrent edits. Retain the old memory field. Use the same Library example for retrieval and briefing tests.

### Combined checks at 5959cb29

The [combined checks](combined-checks.md) passed 374 Node tests with zero skips, seven recovery tests and focused strict TypeScript. The additional map rehearsal stored 2,442 records, 9,188 links and 161 pages. A repeat made no changes. Missing evidence and incomplete inventory failed. The workspace hid the admission receipt and rejected reuse of the authorization. These results include the corrected storage fixture. They do not cover the separate audit reproductions or establish pilot readiness.

Git whitespace checks passed. Temporary sources, clients and databases were removed. Both task checkouts remain clean and retained for integration because their commits are unpublished. They had no compiler cache to reclaim. No shared database, live worker, full application build, release merge, push or deployment occurred.

## Task 2.2c1 — Confirmed features and processes in Product

Included `53962e08` as `14de594a`. The [Product map](product-map-identity.md) now uses the permanent ID, current name, approved area and edition from the restricted workspace view. A single explicit subject keeps its jobs through a rename. A story alone cannot assign a job to a confirmed subject. Missing or competing subject references keep the job separate. A confirmed subject without applicable work in the latest 200 jobs appears in Ideas. This status cannot determine whether the feature shipped.

The first integration check found that an explicitly linked task could still replace the approved description in both the list and the detail view. A new [regression test](../../lib/build/product-map-identity.test.ts) returned “Keep notes” instead of “Preserve human notes.” At `223e9d74` the task story stays under Work. The approved purpose remains on the feature or process. All 29 focused tests then passed.

### Audit coverage and remaining links

- **P1.2.** The Product tests cover a rename with two competing story labels, explicit jobs and no delivery evidence. Talk still matches a name from editable text. Keep shared writes disabled pending that fix and the other pilot checks.
- **P2.1.** A shared feature remains visible in both filters. The current map represents both editions together. Its link list can include a page available in just one edition. Apply the concrete edition independently on each link before using it as agent context.
- **2.2c2a.** Resolve one destination on the authorized server. Check actual job IDs in the project, including records beyond the latest 200. Preserve old job links. If a key has competing generated and confirmed destinations, return a review result. Keep private name history and credentials off the wire. Test the raw job ID collision from the audit.
- **2.2c2b.** Connect the result to Product. Use distinct links for new job and subject destinations. Keep old links working after reload. Ignore responses after a link change or loss of access. Keep an older job visible on direct navigation without expanding the whole workspace response. Test keyboard and narrow layouts.

### Combined checks at 223e9d74

The [combined checks](combined-checks.md) passed 382 Node tests with no skips, seven recovery tests, focused strict TypeScript and Git whitespace checks. The extra inventory rehearsal accepted 2,442 records, 9,189 links and 161 pages. The repeat changed no records. Missing evidence and incomplete scans failed. The workspace omitted the admission receipt and the server rejected authorization replay.

The clean unpublished task checkout remains available for integration. It had no build output to reclaim. Temporary sources, clients and databases were removed. No signed-in browser, shared database, live worker, full build, release merge, push or deployment was involved.

## Task 2.7a — Reusable Library history

Included `b314d344` as `1f1ce3c3`. The [Library fixture](library-history.md) gives Estio and Substo different approved answers to “Improve how we add videos.” The example supplies the previously approved alias Add source. The offline resolver finds Import video. Estio cites decision revision 4 and feedback revision 1. Substo cites its own decision revision 2. The rejected matches include an older decision, a later draft, another feature and another project with identical record and event IDs.

The initial fixture filename qualified as a source file. At `5f058240` the [fixture module](../../lib/build/test-fixtures/library-history.test.data.ts) follows the scanner's existing test exclusion. A direct scanner check accepted the original path and excluded the new path. All 14 focused history and revision tests passed. No rules from the synthetic example enter the product inventory.

1. **2.3b1.** Round-trip the journal in a disposable, migrated database. Map the synthetic project ID only in the fixture. Verify ordered citations, exact feedback text, duplicate receipts, competing appends, foreign references and restoration.
2. **2.3b2.** Check authorization, attribution, source evidence and the approved subject in the transaction. Test a conflict between an approved decision and a later draft. Restore the original guidance after a failed append.
3. **2.5 and 2.7b.** Run the original sentence through authorized search without supplying the alias. Check the citation and exclusion lists in each edition. Distinguish an unavailable reader from an unknown subject. Verify agent prompt capture separately in 2.6. None of the synthetic decisions establishes actual Library behavior.

## Tasks 2.1b6b and 2.1b6c — Loss of administrator access

Included `117ae538` as `75777b4b`. [The browser tests](access-denial-view.md) run the React components and Form styles in Chrome with intercepted requests. A 401 or 403 removes the workspace, including open conversations and private details. It stops polling and prevents older responses from restoring data. Temporary failures still preserve the last successful view and show the warning. The phone fixture checks keyboard focus and a fresh reload. At `5f058240` the combined suite included these ten browser tests. All 396 Node tests passed with zero skips, along with seven recovery tests and focused strict TypeScript.

Included `20bf21ec` as `0ee8e74e`. [The operator check](operator-recheck.md) binds the interactive actor at request entry. The transaction verifies the database account again after waits and locks it through commit. The original blocked edge edit returned 200 after demotion. The regression requires a generic 403 and unchanged rows. It also checks draft changes, Talk edits, approvals, Start and automatic archiving. A Clerk-only sign-out during an in-flight request is outside the database check.

The server tests use real in-process handlers with simulated Clerk sessions. The browser tests exercise the response contract separately. Signed-in recovery, a real phone and screen-reader output still need verification. Keep the remaining Talk rename, prior-link and reader rollout checks in place.

### Combined checks at 0ee8e74e

All 405 Node tests passed with zero skips, including the browser denial and database revocation regressions. All seven Python recovery tests, focused strict TypeScript and Git whitespace checks passed. The [separate inventory rehearsal](combined-checks.md) covered 2,443 source records, 9,196 links and 161 pages. Repeat inventory changed zero records. The test rejected missing configuration, incomplete evidence and a second use of the authorization. The admission receipt stayed private.

The three task checkouts are clean and retained for unpublished integration. None had compiler output to reclaim. Temporary sources, clients and databases were removed. The checks involved no shared data, external calls, live worker, full application build, release merge, push or deployment.

## Task 2.3b1 — Store and restore immutable product decisions

Included `9be7b912` as `7c3bb569`. The [migration](memory-migration.md) adds an append-only event table. Permanent citations identify the project, subject, edition, record and revision. The event position orders the history for one subject and edition. Two events can have identical timestamps. An owner can replace a decision without changing the earlier record. Source text and review reasons remain available for replay. The existing pinned memory stays in place.

Ran `node scripts/test-dearbuild-project-migration.cjs` on the combined candidate with PostgreSQL 17.10 on a private socket. Empty, populated, repeated and restored fixtures passed. Populated counts remained one control, two nodes, one edge, two jobs and one conversation. The rehearsal checked original values, forced rollback, the Prisma schema comparison and both generated clients. Both schemas still have the unrelated warning about SetNull on a required relation.

### Service and review sequence

1. **2.3b2 — First-party submissions.** Start with an authenticated pilot administrator writing a note. Retain the exact source text once. Check the confirmed subject and edition in the same transaction. An explicit proposal can cite the saved note. Show the proposed text and evidence before accepting, dismissing or superseding. Recheck the actor after waits and compare the precise draft revision. A retry cannot override a later decision.
2. **2.3b3 — Other sources.** Add each source only with independent provenance. A mutable Talk transcript needs a retained message snapshot tied to the verified discussion, author, subject and edition. An agent draft still needs owner review. Keep release observations separate from decisions. A trusted release ID and applicable evidence are required before describing behavior as verified.
3. **2.3c — Review surface.** Reuse the workspace access boundary. Show the current guidance, proposed change, reason and source together. Retain drafts on temporary errors. On a conflict, refresh and ask for review of the new version. On denial, remove private content. Check keyboard, phone and recovery behavior. Approval changes memory only.

The table enforces event ordering and references. The application must verify authority, consent and source authenticity. Keep identity and memory writes in disposable fixtures pending those checks and compatible rollback readers.

### Combined checks at 7c3bb569

The [isolated setup](combined-checks.md) generated previous and current Prisma clients in scratch. With a separate build active, the combined run used one test file at a time at reduced priority. All 115 tests passed with zero skips. The selection covered Library history, revision rules, database replay, administrator revocation, identity storage, leases, daily selection, conversation scope and admission.

The restore test compared 12 events across four scopes before and after the dump. It verified that the accepted Estio rule remained at revision 4 despite draft 5. The original feedback retained its whitespace. Substo kept its own rule. A separate recovery check successfully appended an explicit synthetic review at revision 6 on each copy. A restricted writer could append events but could not edit, delete or truncate history.

The task branch passed focused strict TypeScript. This combined run did not repeat the compiler, browser or full suite during another checkout's build. Git whitespace checks passed. Temporary sources, clients and clusters were removed. The clean unpublished task checkout remains available for integration. It had no build output to reclaim. No shared database, live worker, release merge, push or deployment was involved.

## Task 2.2c2a — Resolve earlier Product links

Included `8f00f4aa` as `0933a92a`. The [link reader](product-links.md) now uses the shared operator check from 2.1b6b in its repeatable-read transaction. The incoming change had an older local account check. The combined reader rechecks the server-issued actor under a shared account lock before querying a job or confirmed identity. Direct job links do not depend on graph validity.

The [database test](../../lib/build/product-links.db.test.ts) registers an external job and a feature with the same ID. The original fragment still reaches the job after 201 more jobs. Typed destinations can select either record. A competing alias or generated entry requires review. At `c723b531` both readers sort equal creation times by ascending job ID. The test puts two jobs at the cutoff and verifies that the workspace and link reader agree on which generated area exists.

**P2.1 remains open in the browser.** The current browser still tries its local entry ID before the job ID. The internal resolver has no HTTP caller. Do not treat the database result as signed-in navigation evidence.

1. **2.2c2b1 — Private handler.** Authenticate before reading the bounded request. Preserve a job link with no edition selected. Never guess which of two competing subjects to open. Verify the job's approved scope and conversation links before returning a single read-only summary outside the latest 200. Keep private details and validation errors out of the response.
2. **2.2c2b2 — Browser navigation.** Use the access boundary for reads. Check the current map before opening a destination. Request an edition when needed. A stale response, ambiguity or missing record cannot open a different entry. Test reload, keyboard focus, a narrow view, a removed job, an older job and denial during navigation.

### Combined checks at c723b531

The [combined suite](combined-checks.md) passed 425 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. This includes the PostgreSQL journal restore, operator revocation, Product link and browser access tests. The extra inventory check accepted 2,445 records, 9,204 links and 161 pages. A repeat made no changes. Missing evidence, incomplete inventory and reused authorization all failed. The workspace omitted the private receipt.

Git whitespace checks passed. Temporary sources, clients and databases were removed. The clean unpublished task checkout remains available for integration. It had no build output to reclaim. No shared database, live worker, signed-in browser, full application build, release merge, push or deployment was involved.

## Task 2.2c3a — Keep Talk on the selected feature

Included `2af1ab97` as `ec7a6cbb`. The [Talk contract](talk-identity.md) addresses the conversation part of [P1.2](project-isolation-audit.md). A new discussion can carry a confirmed feature or process ID, one edition and the exact revision the person reviewed. Editing the message cannot change that selection. An older conversation keeps its saved links. New proposals from an unbound question can use explicit source files without inferring a feature from the text.

In the original regression, Estio renamed **Add source** to **Import video** and Substo reused the old name. The Estio alias still found the original feature. The old discussion retained its transcript and required review. A copied question did not assign any work to the Substo feature. A late Start, a replacement proposal and an individual approval could not change the original task or resume the paused queue.

### Verification at ec7a6cbb

Another checkout was deploying. The [isolated recipe](combined-checks.md) ran one test file at a time at reduced priority. All 131 tests passed with zero skips. They covered Talk identity, conversation claims and scope, operator revocation, Product links and projection, memory replay, identity storage, leases, daily selection and admission. The task branch separately passed targeted strict TypeScript and a database restore comparison. This combined run did not repeat the compiler, browser or full suite.

The task checkout was clean and had no build output to reclaim. Keep it for integration because the work remains unpublished. No live requests, shared database changes, release integration, worker activation, push or deployment occurred for this task.

### Remaining work from Product to the first briefing

1. **2.2c3b — Choose a subject.** Show the selected name and edition beside the draft. Require an edition when a shared record has no active filter. Keep an explicit way to remove the selection. On a conflict, keep the text and require a fresh selection. On denial, clear private data. Hide approval controls on a flagged discussion. Check that empty plans have no Start action.
2. **2.2c2b2 — Follow an older link.** Combine the private link handler and the completed composer changes. Test opening an earlier name, selecting the correct edition and asking about the current record. Repeat with a job ID collision and an older read-only job. No job link may attach a subject by name.
3. **2.5 — Retrieve the first decision.** Use the [Library history](library-history.md) with the authorized memory reader. Test the selected Estio subject first, then its alias and the free-text question from the plan. Cite the accepted revision and original feedback separately. A conflicting edition or ambiguous match must never supply a default decision.
4. **2.6 — Check what the agent receives.** The current Talk poll still sends the existing project playbook and general memory. A saved selection does not give the agent the approved decision. Capture the first outbound prompt with a fake adapter and verify the edition, decision and evidence. Repeat after a rename, revocation and an unavailable reader. Keep live relay disabled pending its separate checks.

Before shared writes, check all readers and rehearse rollback with the new plan fields. Older readers can omit a bound discussion or miss the approval restriction. A review flag cannot stop an already running process. Review legacy links independently.

## Task 2.3b2 — Original feedback and owner review

Included `c0728b6a` as `535c5170`. The [memory service](memory-store.md) stores direct submissions from an authenticated pilot administrator. It checks the confirmed subject, exact node revision and edition inside the transaction. An exact retry returns the original receipt. A changed retry cannot replace the original message. Acceptance and supersession refer to a specific draft and the active revision the owner reviewed.

In the Library rehearsal, two simultaneous submissions stored one copy of the original text, including spaces and line endings. Estio decision 4 kept human notes and reused the source. Draft 5 proposed clearing notes. Decision 4 remained active. Substo decision 2 kept a separate source. The name changed to **Import video** without changing the feedback citation. The database restore reproduced the owner view.

Only the direct owner path has verified sources. The synthetic reviewer and agent in [the offline example](library-history.md) exercise the revision rules. The database service uses direct owner messages for that scenario. It rejects unverified outside histories. A proposal from a coding agent, a copied transcript or a release observation still needs its own proof. No public caller exists.

### First useful briefing

| Step | What a new discussion needs | Acceptance check |
| --- | --- | --- |
| 2.5a | The active rule, reason and source for the selected feature or confirmed alias. | Resolve the reviewed ID in one authorized snapshot. Cite Estio decision 4 and feedback 1 together. Keep shared scope visible. Return uncertain or conflicting evidence for review. A failed read cannot mean there are no constraints. |
| 2.5b | A match for “Improve how we add videos” without a selected feature. | Search authorized names, approved aliases, current guidance and applicable links. Rank in PostgreSQL. Test singular and plural terms, close alternatives, ambiguous and unrelated results. Never assign a subject from free text. |
| 2.5c | A short account of work already in progress, plus evidence of current behavior. | Verify explicit links to the same subject and applicable edition. Separate pending work, approved intent and release evidence. Show unknown delivery status until independent evidence is available. |
| 2.6 | The same briefing at the start of a new conversation and before a change. | Capture the actual prompt with a fake adapter. Require fresh evidence after a scope change. Show a missing connection explicitly. Keep approval and execution separate from retrieval. |

Build the owner review surface in parallel with retrieval once its service contract is stable. Present the original note, current guidance and proposed change together. Keep private details out of the briefing. Do not have a briefing concatenate owner history pages. The 20-item page limit controls display only. Separate reads can observe different commits.

### Combined checks at 535c5170

The [isolated suite](combined-checks.md) passed 449 Node tests with zero skips, seven Python tests and focused strict TypeScript. This run includes the Talk selection and owner review regressions. The inventory fixture stored 2,447 records, 9,214 links and 161 pages. A second reconciliation changed zero records. Missing evidence, partial inventory and repeated authorization failed as expected.

The task checkout was clean, with no build output to reclaim. It remains available for integration because the work is unpublished. No shared database, live request, full build, push or deployment was involved.

## Task 2.2c2b1 — Private Product link lookup

Included `e6a891d8` as `0afc91c4`. The [private Product link handler](product-link-api.md) uses one authenticated, read-only request. A raw job ID reaches that job even when a confirmed feature has the same ID. A typed subject link can open the feature. Without an edition filter, different valid destinations require the person to choose Estio or Substo.

The job lookup checks the full ledger and returns only ID, title and state. It preserves the 200-job workspace limit. The request keeps the original server-issued account through body parsing and the database read. Reassignment of the same sign-in ID cannot transfer that request. A concurrent account update can cancel the read. The handler then checks only the account and returns denial or temporary failure.

### Integration order

- Connect Product navigation after the composer change. The existing browser still prefers a local entry over a job with the same ID. Keep P2.1 open until the browser follows the [navigation checks](product-link-api.md#browser-veto-rules-for-22c2b2). A delayed result must not override a newer edition, search or map. Test keyboard focus on an older job summary and explicit edition choice on a phone.
- The identity transaction now takes the actor as its first argument. When combining 2.5a with this change, retain that signature and the account recheck after serialization failure. Repeat the access-loss and account-replacement tests alongside the briefing tests.
- The private review endpoint in 2.3c1 uses the first-party service. Keep it disabled by default. Keep the original account across body reads, waits and retries. Verify exact receipts and the active decision before enabling any review interface. A memory review cannot approve a job.

### Combined checks at 0afc91c4

The [isolated suite](combined-checks.md) passed 459 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. The Product link handler, Talk selection and owner memory tests ran together. The inventory fixture stored 2,448 records, 9,221 links and 161 pages. A second reconciliation changed zero records. Missing evidence, partial inventory and repeated authorization failed as expected. The workspace response omitted the private receipt.

Git whitespace checks passed. Temporary sources, clients and databases were removed. The clean unpublished task checkout remains available for integration. It had no build output to reclaim. No shared database, live worker, signed-in browser, full build, release integration, push or deployment was involved.

## Task 2.5a — Read a decision by subject

Included `a0cf2387` as `f78dac05`. The [briefing reader](subject-briefing.md) resolves a reviewed subject, an approved alias or an approved prior key. It uses one authorized database snapshot. The integration retained the original account argument and serialization checks in the separate Product link reader. The two readers share a pure conversion from confirmed nodes to product subjects.

In the Library test, **Add source** found **Import video** after the rename. Estio returned the accepted decision at revision 4 with the exact original feedback at revision 1. The pending alternative at revision 5 did not enter the briefing. Substo returned its own revision 2. A concurrent loss of administrator access returned no content. The test read beyond the first page of the owner view and verified that all stored rows stayed unchanged.

The reader checks up to 128 applicable subjects for a name or key. An exact selection uses its own ID and revision. Each scope permits 512 events and returns at most eight complete decisions or goals within 24 KiB of content. An oversized history returns unavailable. An incomplete result or overlap between active shared and edition guidance requires review. These are initial safeguards. Measure real pilot sizes before setting permanent limits.

At `f78dac05` the [combined suite](combined-checks.md) passed 469 Node tests with no skips, seven Python recovery tests and focused strict TypeScript. The fixture stored 2,449 nodes, 9,230 links and 161 pages. A second reconciliation changed zero records. The service has no application caller. Plain-language search, open work, release evidence and prompt delivery remain separate.

## Task 2.2c3b — Carry Product into Talk

Included `f7375736` as `a18e3708`. [The composer](talk-identity-ui.md) keeps the attachment separate from editable text. A confirmed shared subject needs a concrete edition. A compatible Product filter supplies it. With both apps visible, the person chooses one. Removing the attachment keeps the draft. An ordinary question or an inferred process supplies no selection.

A changed revision preserves the typed message and model choice for review on the current page. Returning to Product and selecting the current record is explicit. Reloading the page or losing access clears the draft. A flagged conversation keeps its transcript and hides the plan and card approvals. Starting this conversation does not yet deliver the briefing to a model.

### From an unconfirmed map to a first discussion

A new pilot cannot use the confirmed-subject flow from an inventory scan alone. [The confirmation service](product-identity-store.md) still has no application caller. The private memory API cannot create an identity. Add the following steps to 2.2 before pilot acceptance.

1. **2.2d1 — Confirm a feature or process.** Provide a private handler, disabled by default. Keep the original account through request parsing and commit. Require the exact reviewed record, edition and area. Reject renamed, stale or conflicting records without changing links. Verify a repeated request cannot duplicate an assigned process. Return a minimal receipt. Preserve existing job IDs, approvals, notes and history.
2. **2.2d2 — Review the name in Product.** Show the proposed name, area, edition, linked work and effects of a change. Make retaining an old name as a searchable alias an explicit choice. Keep technical keys in details. Label uncertain associations and retain original links. Do not equate name confirmation with delivery.
3. **2.3c2 — Review memory in context.** From that same record, capture feedback once, review a proposed decision beside the original, then accept or dismiss it. Test a retry, an older decision beyond the first page and revocation. Keep execution approval separate.
4. **2.7b — Rehearse the full owner path.** Start with an unconfirmed Library feature in a disposable database. Use the actual handlers to confirm it, add a decision and rename it. Open the approved alias, start a discussion and retrieve the original decision. Repeat for the other edition. Check the browser request against the server contract and the future fake adapter against its captured prompt.

Keep the pilot audit, compatible rollback readers and worker checks separate. None of these tests authorizes production changes.

### Combined checks at a18e3708

The [isolated suite](combined-checks.md) passed 480 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. The 21 intercepted browser tests covered the existing denial cases and the new Product selection, stale draft and approval checks. They used the real React views with simulated responses. The separate database tests used simulated sessions. The full-map fixture stored 2,450 nodes, 9,238 links and 161 pages. A repeat made no changes. Missing evidence, partial inventory and authorization replay failed as expected.

Both task checkouts were clean and had no build output to reclaim. They remain available for integration because the work is unpublished. Git whitespace checks passed. The test scripts removed private clients, sources and databases. No signed-in browser, physical phone, screen reader, live worker, shared database, full application build, release integration, push or deployment was involved.

## Task 2.3c1 — Review feedback and decisions through the private API

Included `8c4b637f` as `4f35ccd1`. The [private memory handler](memory-api.md) supports recording feedback, proposing a goal or decision, editing a proposal, accepting it, superseding an earlier decision and dismissing a draft. It shares the verified journal with the [subject briefing](subject-briefing.md). The server checks the original account before reading the body and again after waits. Reads and writes remain off by default. Only isolated fixtures enabled them.

The [cross-page test](../../lib/build/product-memory-api.db.test.ts) placed an edit at position 21. The response for page two included the previous active decision, its original feedback and the different original feedback for the edit. These rows came from one database replay. The browser can compare the change without trusting an older page. A late review with a different draft, active revision or predecessor failed. Repeating the original acceptance returned the first receipt and left the later proposal intact.

### Owner experience for 2.3c2

1. Open a confirmed feature or assigned process in Product. Show its name and area. For a shared subject, distinguish the shared rule from each edition's rule. A combined Product filter cannot choose a history.
2. Keep the primary view short. Show active guidance and changes awaiting review first. Keep original words, reasons and past revisions available on demand. Make partial history explicit. An empty first page or missing connection cannot prove there is no guidance.
3. Before review, fetch the draft's page again. Compare the proposal, current decision and their original notes using only that response. Require the exact head, draft event and active revision. An owner must explicitly accept, replace or dismiss. No review starts a job.
4. Preserve unsent text on temporary failure. For an uncertain write, reconcile or repeat the exact request only after the person chooses Retry. Refresh after a valid receipt. Discard private state on access denial. If the owner API is disabled, stop its requests and close the review surface.
5. Exercise the first and second pages, a concurrent review, an uncertain response, a rename and a late denial. Check narrow layouts, focus return and keyboard access. Repeat the Library example with the real handlers in a disposable database before pilot use.

### First-use clarification for 2.2d

The [scanner](../../lib/build/scanner.ts) inventories files. A discovered page may have no feature record. The existing [draft confirmation path](../../lib/build/store.ts) can create a feature when a page already has a proposal. A generated Product label, story or job is not a permanent record.

- **2.2d1** confirms an existing feature or assigns a process. Include a rehearsal that confirms the feature, accepts a sourced decision and renames the feature through actual handlers. Verify the approved alias, original citations and stale Talk selection together.
- **2.2d1b** covers a page without a feature or a draft. Let the owner name a feature and describe its purpose in plain language. Verify the active page, edition and reviewed revision. Create a stable feature and its directed page link together. Treat an uncertain duplicate as a review. A retry must not create another record. An invalid link must leave neither change behind. Never require a live worker or owner-written code for this path.
- **2.2d2** brings both cases into Product. Offer existing records before creation. Keep an existing page description separate from a decision about how the feature should behave. An owner may then start a scoped Talk or record feedback.

### Combined checks at 4f35ccd1

The [isolated suite](combined-checks.md) passed 491 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. The test inventory stored 2,452 records, 9,245 links and 161 pages. A second reconciliation changed zero records. Missing evidence, partial inventory and repeated authorization failed as expected. The workspace response omitted the private receipt.

Git whitespace checks passed. The test script removed temporary sources, clients and databases. The clean task checkout remains available for integration because the work is unpublished. It had no build output to reclaim. The handler tests simulated authentication. They did not cover a signed-in review interface or production-scale replay. No shared database, live worker, full build, push or deployment was involved.

## Task 2.5b — Find an earlier decision from a question

Included `3ad76b8f` as `884db38d`. The [question reader](briefing-search.md) accepts a concrete edition and an optional reviewed Talk selection. A selection keeps precedence even when stale. An unselected question can return advisory evidence. It cannot attach a feature, approve a task or prove that a change shipped.

The Library rehearsal asked “Improve how we add videos.” after **Add source** became **Import video**. The search used the approved alias and current name. It distinguished **Trim video**. Estio returned decision 4 to reuse the existing source and preserve human notes, with its review reason and original feedback 1. Substo returned its own decision 2. Neither result included the earlier Estio rule or pending draft 5. A competing match with the same score required review. No candidate text appeared in that response.

The pilot uses PostgreSQL English text search. It handles word order, punctuation and common word forms. It can miss a paraphrase or withhold a distinctive single-word match. Search checks at most 128 confirmed subjects, 512 events per journal, 4,096 events in total, 256 direct links and 2 MiB of normalized documents. An invalid applicable journal or excessive input can prevent a result. A failed search is never evidence that no constraints apply.

### Integration check with the owner API

In a temporary copy of [the search fixture](../../lib/build/briefing-search.db.test.ts), I replaced its direct submission helper with calls to the [owner POST handler](../../app/api/build/product-memory/route.ts). Only that isolated test process enabled owner memory. Each write used the existing target and command and checked HTTP 200, event ID, record ID and resulting revision. All 13 tests passed with no skips. This separate run used simulated request headers and a disposable database. The committed search tests still use the direct service.

### From retrieval to an agent briefing

1. **2.5c1 — Open work.** Include tasks with a verified subject and edition in the same authorized read. Distinguish proposals from work in progress, work awaiting review and blocked work. Check tasks outside the recent workspace window. Withhold conflicting or unverified links. A shared feature ID alone cannot establish the edition of a task.
2. **2.6a — Prepare agent context.** The owner view includes original feedback. Use a smaller projection for coding agents. Include the approved rule, reason and exact citations. Keep raw notes and private identifiers out of the default prompt. Keep advisory results separate from an explicit selection. An ambiguous, incomplete or unavailable result must not grant authority or silently remove earlier constraints.
3. **2.6b — Check actual handoff.** The current [Talk adapter](../../lib/build/t3.ts) sends the playbook on thread creation. Later turns send the owner's message alone. The [worker](../../scripts/build-worker.ts) builds task prompts separately. Test the first question, a changed scope and a pre-write refresh with a fake adapter. Preserve owner text and approval boundaries. Check the prompt and acknowledgement separately. The interactive reader requires an administrator session. Define the worker's independent authorization before any live delivery.
4. **4.4 — Release evidence.** Keep shipped behavior unknown until the verified release record supports it. A completed task or approved preference cannot establish what customers can use.

### Combined checks at 884db38d

The [isolated suite](combined-checks.md) passed 504 Node tests with no skips, seven Python recovery tests and focused strict TypeScript. The separate API rehearsal above repeated 13 cases and does not increase the count of distinct tests. The full-map check stored 2,453 records, 9,251 links and 161 pages. A repeat made zero changes. Missing evidence, partial inventory and repeated authorization failed as expected. The workspace response omitted the private receipt.

Git whitespace checks passed. The test script removed its temporary sources, clients and databases. The clean task checkout remains available for integration because the work is unpublished. It had no build output to reclaim. No signed-in browser, live agent delivery, shared database, full application build, release integration, push or deployment was involved.

## Tasks 2.2c2b2 and 2.2d1 — Open the right record after a rename

Included `bae70265` as `b2553910` and `71b882a8` as `9e19b630`. [Product navigation](product-link-navigation.md) now checks destinations through the private API and the complete current map. A former approved name can reach the current feature. A raw job ID keeps its original meaning. Typed links distinguish a feature from a task even when their IDs match. Older tasks have a read-only summary. A stale result cannot override a newer selection.

The [identity API](identity-api.md) confirms an existing feature, assigns a process or edits its name. It requires the reviewed revision and the original administrator account. Confirmed area and edition stay fixed. Only explicit alias approval makes a former name searchable. The identity and memory switches are independent. Both remain disabled by default.

### Combined checks at 9e19b630

The [isolated suite](combined-checks.md) passed 529 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. It included 34 intercepted browser cases covering navigation, Talk and access denial. The inventory fixture stored 2,458 records, 9,275 links and 161 pages. A second reconciliation changed zero records. Missing evidence, partial inventory and authorization replay failed as expected.

A separate scratch rehearsal extended the [identity API fixture](../../lib/build/product-identity-api.db.test.ts). It passed each actual link response through the [browser destination check](../../app/(main)/dearbuild/product-destination.ts) using the real workspace response after the Library rename. All ten fixture checks passed. These repeat cases from the combined suite and do not increase its count.

| Input after the rename | Verified result |
| --- | --- |
| Former name **Add source**, Estio | The approved **Import video** feature |
| Earlier key `#area:old-library`, Estio | The same feature |
| Typed subject with the permanent ID | The feature without opening a task |
| Original fragment and typed job with that ID | The original job under the feature |
| “Improve how we add videos.” | The same decision, reason and feedback citations as the direct reader |

This fixture accepted the initial rule at revision 2 and cited note 1. The [longer history](briefing-search.md) supersedes an earlier rule and expects revision 4. In both cases the later name approval leaves the memory journal intact. A stale discussion requires review. A competing alias cannot redirect it.

### Next owner interactions

- **2.2d1b** covers a missing feature on an active page. Require a reviewed page and edition. Save the new feature and its page link together. Keep the existing confirmation path for an existing feature.
- **2.3c2a** puts approved decisions, history and original feedback in Product. Load them on request. Keep feedback distinct from an accepted decision. Do not retry an uncertain submission automatically.
- **2.3c2b** adds proposal and review controls after the read and capture path is stable. **2.2d2** adds name and page confirmation using the same access boundary. Integrate changes to the common Product controls in sequence.

The real handlers used disposable PostgreSQL and simulated sign-in. Browser tests used synthetic responses. The combined rehearsal called the destination function directly. Signed-in navigation, physical phones, screen readers, effective production privileges and the combined pre-write audit remain open. No live worker, shared database, full application build, release integration, push or deployment was involved. The scripts removed temporary sources, clients and databases. Both clean, unpublished task checkouts remain available for integration. Neither had build output to reclaim.

## Task 2.5c1 — Find the open work behind a decision

Included `501d6cee` as `bd7224b0`. The [private reader](briefing-work.md) checks the selected feature, approved guidance and pending Talk tasks in one database snapshot. A question can suggest a feature. Only a verified selection can identify it explicitly. An old or conflicting selection cannot silently choose a different feature.

### Library rehearsal at bd7224b0

The [work test](../../lib/build/briefing-work.db.test.ts) uses the owner memory and Talk request handlers. In a separate scratch copy, the rehearsal replaced the direct identity store call with the [identity POST](identity-api.md). It checked HTTP 200, the original ID and the next revision for each confirmation and rename. Only the test process enabled this API. The fixture used simulated sign-in, synthetic plans and disposable PostgreSQL.

After **Add source** became **Import video**, the question “Improve how we add videos.” found these separate answers. The test added 205 newer unrelated jobs, including one with the feature ID.

| Edition | Approved guidance | Verified open work |
| --- | --- | --- |
| Estio | Decision 4 cites feedback 1. Reuse an existing source for a duplicate URL and keep human notes. | **Keep notes** remained a proposal. **Recognize duplicates** and **Explain reuse** were queued. |
| Substo | Create a separate source for each import of a duplicate URL. | Only the Substo task appeared. |

The explicit Estio selection returned the same rule, reason, original feedback and three tasks. Reads left the stored records unchanged. Broken links or more than eight results require review. Release status stays unknown until Phase 4.4 supplies separate evidence.

The [combined checks](combined-checks.md) passed 540 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. The scratch API rehearsal passed all 11 repeated checks. These do not increase the suite count. The inventory stored 2,459 nodes, 9,281 links and 161 pages. A second scan changed zero records. Missing evidence, partial inventory and repeated startup authorization failed as expected. The workspace omitted the private receipt.

### Agent handoff

Task 2.6a will test the first question with a local substitute for the coding agent. Inspect its actual input. Check that the approved rule, reason and source citations arrive without raw feedback, task titles or private history. Keep the original question intact. Treat a suggested match as advice. A briefing cannot approve a task or prove that a change shipped.

Task 2.6b covers changes of subject, later messages, checks before edits and delivery acknowledgements. The worker needs its own authorization before live delivery. Keep interactive access separate.

The test script removed temporary clients, sources and databases. The clean task checkout remains available for integration because the work is unpublished. It had no build output to reclaim. No live agent, shared database, full application build, release integration, push or deployment was involved.

## Task 2.2d1b — Start with a page that has no feature

Included `f6374dde` as `00ea9dd1`. The [identity handler](feature-from-page.md) saves a new feature and its link to an active page together. Two submissions of the same reviewed command return one receipt. A changed page, a missing link or a possible duplicate requires review. The feature starts as an idea. Creating it cannot start work or establish how the app behaves.

### Combined Library rehearsal at 00ea9dd1

The [isolated recipe](combined-checks.md) used the committed source tree, both private Prisma clients and disposable PostgreSQL. An additional scratch check combined [creation from a page](../../lib/build/product-identity-page.db.test.ts) with the [open work fixture](../../lib/build/briefing-work.db.test.ts).

1. Reconcile all 2,460 scanned nodes and 9,289 links. Find the Library page among the 161 pages using its actual source path.
2. Submit the same shared **Add source** command twice in parallel through the identity handler. Check the returned feature ID, revision 1 and single page link.
3. Save separate feedback and decisions through the memory handler. Rename the feature to **Import video** at revision 2. Approve the old name as an alias. Create selected discussions, supply synthetic plans and add 205 unrelated jobs.
4. Repeat the inventory. Check the actual workspace response through Product. Confirm the new name and original Library link. Ask “Improve how we add videos.” Compare the suggested Estio answer with an explicit selection. Check that Substo returns only its own decision and task.

All three scratch checks passed. Estio returned decision 4, feedback 1, one proposal and two queued tasks. The repeat inventory preserved the reviewed link. These checks used simulated sign-in and direct handlers. They did not exercise middleware or send a message to a live agent.

### Remaining first-use work

- **2.2d1c — Routing.** The [host policy](../../lib/auth/host-routing-policy.ts) at this revision blocks the new Product link, memory and identity endpoints even on Estio. Test all three paths through middleware. Keep every other host and unknown child path blocked. Verify access checks and disabled switches after routing.
- **2.2d2 — Product controls.** Offer existing features on the page first. Show the selected page, purpose, area and edition for a new feature. After a successful refresh, return to that record. For renames, show the effect on open discussions and make the old alias optional. Require a fresh selection when the page revision changes.
- **More than one feature on a page.** The first handler stops when an existing feature covers the same edition. A page can contain several distinct features. Add a separate review that lists possible matches and lets the owner select an existing record or explicitly confirm a distinct purpose. Recheck the reviewed set at commit. A changed set requires another review. Test two distinct features and two simultaneous attempts to describe one feature.
- **2.7b — End-to-end acceptance.** Repeat the steps through the owner controls, middleware and private handlers. Capture the agent input separately. This will cover browser serialization, correct routing, receipts and the saved record after reload.

### Verification and limits

All 548 Node tests passed with zero skips. Seven Python recovery tests and focused strict TypeScript passed. The separate full-map check recorded zero changes on repeat. The three scratch checks above do not increase the suite count. Git whitespace checks passed. The test script removed temporary sources, clients and databases. The clean unpublished task checkout remains available for integration. It had no build output to reclaim. No shared database, live worker, signed-in browser, full build, release integration, push or deployment was involved.

## Tasks 2.3c2a and 2.2d1c — Record feedback from Product

Included `fa1bf71e` as `6feb74eb` and `fce08c14` as `ffe61708`. The [feedback view](memory-view.md) opens a confirmed feature or assigned process. It waits for the owner to choose a history. A shared record can have separate shared, Estio and Substo guidance. A submitted note can inform a decision. It cannot change guidance, approve a job or start a conversation.

The [routing change](product-api-routing.md) admits only the three named Product endpoints under the existing Estio policy. The [combined checks](combined-checks.md) now include the route inventory, middleware and handler tests. A disabled owner API still refuses service. Both switches remain off by default.

### Browser and storage rehearsal

In a temporary source copy, the [memory API test](../../lib/build/product-memory-api.db.test.ts) passed 20 successful server pages to [the browser validator](../../app/(main)/dearbuild/memory-page.ts). All 11 checks passed. They covered two pages, different original sources for the current and proposed rules, concurrent changes, new revisions after a rename and unavailable storage.

A second scratch test extended the [browser fixture](../../app/(main)/dearbuild/access-denial.browser.test.ts) with a 390 px Chrome viewport. The fixture intercepted browser calls. It passed their JSON to Next requests with synthetic Estio headers and a simulated Clerk session. Actual middleware ran before the in-process handlers. PostgreSQL used a disposable cluster and private socket. Only that process enabled the owner APIs.

1. Reconcile a Library page. Create **Import video** with the identity API. Return the actual workspace response to the browser.
2. Open **Decisions and feedback**. Check the empty history through the memory handler.
3. Enter feedback with spaces, line breaks and an emoji. Save it. Disconnect the browser response after the database commits.
4. Choose **Retry same feedback** with the keyboard. Compare the entire request, including the three IDs. Check the original receipt time, record, event and revision with the duplicate flag.
5. Read the history again. Expand the saved note. Compare its text and reason. Check that the view fits the phone width.

The test found one memory event, zero jobs and zero conversations. The displayed words matched the submission. This was an intercepted browser test. Real sign-in, physical phones, screen readers, full Next.js dispatch and production proxies remain unverified.

### Owner controls in progress

The [memory contract](memory-api.md) and [identity contract](identity-api.md) allow parallel work in separate components. Task 2.3c2b owns proposals, edits and review inside the memory view. Task 2.2d2 owns feature creation, naming and confirmation in Product. Both use the same denial boundary. Repeat the lost receipt test and the Library path after combining them. Check that a rename cannot transfer a pending review or silently retarget a draft.

## Task 2.6a — First agent briefing

Included `d150d599` as `0215fb76`. The [briefing](agent-briefing.md) uses at most 8 KiB for the evidence block. The test captured the actual first input through a local substitute for the coding agent. The Estio answer cited accepted decision 4 and source note 1. Substo received its own decision 2. No original feedback, work titles or earlier drafts entered the fixture prompt. Filtering cannot guarantee that accepted prose contains no sensitive information. The application does not send this block yet.

### Transcript risk before live delivery

A separate scratch check used [the existing fake command](../../lib/build/t3.test.ts) and [Talk adapter](../../lib/build/t3.ts). It submitted an 8,000-character playbook, 3,746 characters of legacy memory and an 8,000-character question. The test replayed the full prompt as a user message. The last two rows use synthetic ASCII padding to probe the transport limit. They do not measure a particular stored decision.

| Added context | Characters sent | Characters returned by sync | Owner characters after the delimiter |
| --- | ---: | ---: | ---: |
| None | 21,101 | 20,000 | 6,899 |
| 2,000 | 23,101 | 20,000 | 4,899 |
| 8,000 | 29,101 | 20,000 | 0 |

The command received every character. The adapter marked the history as shortened. It truncated the returned prompt before [Talk](../../lib/build/talk.ts) could remove the playbook. In the last case even the owner delimiter was missing. The current parser can display context as the owner's message. A successful send cannot prove transcript fidelity.

### Remaining agent delivery sequence

1. **2.6b1 — Recheck model access.** Test the [revoked profile finding](project-isolation-audit.md#before-live-execution) at creation, follow-up and poll. Retain unsent messages and refuse silent substitution. A successful poll cannot cover later revocation.
2. **2.6b2 — Preserve the original turn.** Keep the submitted owner messages and their IDs separate from the playbook and briefing. Correlate returns with the actual dispatched turn before applying display limits. Handle repeated text, multiple queued messages, literal delimiters, a shortened echo and missing run evidence. Keep control parsing separate. Retrieved text must never trigger Start, a plan or a memory write.
3. **2.6b3 — Verify the destination.** Check the environment, project, repository, worker and actual thread model before sending or reading. Keep unverified external references out of polling. Bind a delivery attempt and subsequent reports to the reviewed destination and message IDs. Reject late, swapped or repeated receipts. Distinguish transport acceptance from agent acknowledgement.
4. **2.6b4 — Refresh context.** Use independent worker authorization tied to the exact conversation or approved assignment. Keep the interactive administrator session private. Refresh after a scope change and before implementation. Preserve approved scope and prior constraints. On denial, discard the private result. On uncertainty, surface the missing evidence. Test the first question, later messages and a changed decision against a fake adapter.
5. **2.6c — Other harnesses.** Provide the scoped startup read and work registration interface. Test a new external conversation, an existing linked discussion and missing support. Keep the [live execution checks](project-isolation-audit.md#before-live-execution) and worker admission separate from simulated acceptance.

### Combined checks at 96bcb6fb

The [isolated recipe](combined-checks.md) passed 575 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. The additional scratch rehearsals above do not increase that count. The full map contained 2,463 nodes, 9,302 links and 161 pages. A second reconciliation changed zero records. Missing evidence, partial inventory and authorization replay failed as expected. The separate Library rehearsal preserved both the page link and edition-specific work after a rename.

Git whitespace checks passed. Temporary sources, clients and databases were removed. All three unpublished task checkouts remain available for integration. None had build output to reclaim. No shared database, live agent, full build, release integration, push or deployment was involved.

## Task 2.6b1 — Recheck the chosen model

Included `477b05bf` as `30878966`. The [eligibility check](talk-eligibility.md) covers the server portion of [audit finding E2](project-isolation-audit.md#before-live-execution). Talk checks current policy during creation, a reply and a worker poll. A saved choice must still match its full profile. Removing or changing the profile withholds the question. Restoring the original eligible profile returns the same pending message ID. A changed subject also blocks delivery.

A poll has no authority to start a task. A history-only result omits the saved profile, title, playbook and pending text. Receipt and sync responses contain only the conversation and thread IDs. These controls do not establish the identity of the external thread. A change after the poll can still precede a send. Keep live delivery disabled pending independent verification, immediate rechecks and delivery receipts.

### Combined checks at 30878966

The [isolated recipe](combined-checks.md) passed 583 Node tests with zero skips, seven Python recovery tests and focused strict TypeScript. The inventory stored 2,464 nodes, 9,306 links and 161 pages. A second scan changed zero records. Missing evidence, partial inventory and repeated startup authorization failed as expected. The workspace omitted the private receipt.

A separate scratch copy of the [eligibility tests](../../lib/build/talk-eligibility.db.test.ts) called the [worker POST](../../app/api/build/worker/route.ts) for each poll. The test generated independent synthetic worker and reporting credentials. The reporting credential always returned 403. The worker received the filtered no-store response. All eight repeated checks passed, including revocation during a database lock wait. These do not increase the combined count.

### Queue and display limits reproduced

A second scratch test used the real workspace GET, the [Talk status text](../../lib/build/conversations.ts) and disposable PostgreSQL. The synthetic legacy note needed an ID for the workspace reader. Adding that ID to the test data resolved the initial invalid fixture. The test revoked the selected profile on an unsent question. Poll returned no turn. The workspace still said “Sending to the Mac…”.

The test then created older queued questions with a disallowed profile followed by one eligible question. It repeated each poll three times without recording delivery. Polling left the rows unchanged.

| Older held questions | Eligible question returned | Eligible question in the workspace |
| --- | --- | --- |
| 24 | All three polls | Yes |
| 25 | No polls | Yes |
| 26 | No polls | Yes |

The poll checks the oldest 25 rows in each group. The open list shows the latest 20. The oldest blocking conversation did not appear in that list. Repeating the same query cannot clear a stable backlog.

- **2.6b1a — Reach eligible questions.** Provide bounded progress past held rows in active and background groups. Do not solve this by raising the fixed limit. Keep the final profile and subject checks. Preserve pending IDs and the five-result limit per group. Do not change timestamps or delivery state to rotate the list. Test 24, 25, 26 and multiple batches, tied times, busy rows, concurrent updates, project isolation and restoration.
- **2.6b1b — Explain a held question.** Return a minimal, authorized status for an affected conversation. Distinguish a changed profile, a temporary capacity stop and a stale subject. Show the saved model instead of the name of a replacement with the same ID. Provide access to older held conversations. Preserve the draft. Never resend or change models on the owner's behalf. Check keyboard, phone and restored access.
- **2.6b2 — Preserve history.** Continue the [long-message correction](#transcript-risk-before-live-delivery) independently. Verify the corrected transcript with the new minimal receipts and with a later history-only poll.

Git whitespace checks passed. The test scripts removed temporary clients, sources and databases. The clean unpublished task checkout remains available for integration. It had no build output to reclaim. No live worker, shared database, provider call, full application build, release integration, push or deployment was involved.

## Tasks 2.2d2 and 2.3c2b — Name a feature and review a decision

Included `ac5922ff` as `fba26d29` and `410a6c32` as `7e726b09`. The [identity controls](identity-ui.md) and [decision review](memory-review.md) now share the same workspace and access boundary. Both owner API switches remain off by default.

1. Open a page under **The app**. Review existing features and possible work matches. Describe a missing feature only if no feature already covers that edition. Check the name, purpose, area and edition before saving.
2. Open **Decisions and feedback** on the confirmed record. Select a history. Submit the original words and reason. Propose a decision or goal from the saved note.
3. Review the proposal beside the active guidance and their original sources. Acceptance or replacement changes the active rule. A pending edit or dismissal leaves the previous rule active. Only an explicit owner action can approve a proposal.
4. Use **Edit name and aliases** to rename the feature. Retain the former name only by explicit choice. Earlier discussion selections and open reviews keep their original revisions.

### Two simultaneous owner views

A separate scratch rehearsal used the [offline browser helper](../../app/(main)/dearbuild/offline-browser.ts) with two Chrome contexts and one disposable PostgreSQL database. The test intercepted browser requests, applied synthetic same-origin headers and ran actual middleware and handlers in process. It used a simulated administrator, a minimal scan of the Library path and the identity handler to establish the Estio feature **Add source**.

| Step | Observed result |
| --- | --- |
| Open Product at 390 px and 1,440 px. | Both views read the same feature and first revision. |
| Submit feedback from the narrow view. Propose a decision to reuse duplicate video URLs and retain human notes. | The journal held the original note and pending decision. The owner opened the review and entered a reason. |
| Rename the feature to **Import video** from the wide view. Retain **Add source** as an alias. | Product confirmed the new name after refreshing its records. |
| Attempt acceptance from the earlier review. | HTTP 409. No acceptance entered the journal. Product refreshed the name and removed the previous approval control. |
| Reopen the history and review the proposal again. | The original text, line break, emoji, surrounding spaces and proposal event ID matched. A new review reason led to an explicit acceptance. |
| Ask “Improve how we add videos.” through the internal agent reader. | The advisory match returned the same feature ID with its new name, decision 2, the new reason and its exact original feedback ID. The prompt omitted the raw note. |

The journal ended with three events. No job or Talk was created. The narrow view had no horizontal overflow. This test covers a rename during review. Task 2.7b adds a permanent browser test starting with an undescribed page, both editions, a replacement decision, a repeat visit and a scoped discussion.

### Next Product work

- **2.4a — Show intent and evidence together.** Start with one expanded confirmed feature. Keep accepted guidance, current implementation evidence, open work and unapproved ideas distinct. The latest 200 jobs cannot establish that no work exists. Reuse verified links and show incomplete coverage. Reserve delivery claims for independent release evidence.
- **2.4b — Find related work.** Keep the approved name, aliases, edition filters and earlier links usable. Show related pages, processes and decisions with a clear way back. Keep files and generated identifiers behind details. A relevant open discussion should be easy to resume.
- **2.4c — Collect questions that need an owner.** Surface conflicting evidence, changed selections, proposals needing review and held conversations in **Needs you**. Keep the private scope and draft when navigating. Check the empty, populated, narrow and keyboard paths. Do not fetch a separate history for each row on initial load.

### Verification and limits

The [combined recipe](combined-checks.md) now includes all DearBuild browser test files. At `a2e9a56a` all 608 Node tests passed with zero skips. The subsequent TypeScript check found a missing `TestContext` import in the new review helper after the browser fixture extraction. Revision `b28d64a5` restored that type import. The emitted test code matched byte for byte. All 71 browser tests passed again with no skips. Focused strict TypeScript and seven Python recovery tests passed. The browser cases are part of the 608 tests.

Both inventory rehearsals returned 2,469 nodes, 9,333 links and 161 pages. Repeat reconciliation changed zero records. Missing evidence, incomplete inventory and repeated startup authorization failed as expected. The workspace omitted the private receipt.

Git whitespace checks passed. The scratch runs removed temporary sources, clients and databases. Both clean, unpublished task checkouts remain available for integration. Neither had build output to reclaim. Real sign-in, physical devices, screen readers and full Next.js dispatch remain unverified. No shared database, provider call, worker activation, full application build, release integration, push or deployment was involved.

## Tasks 2.7b, 2.6b2 and 2.6b1a — Keep the question and its decision together

The [Library owner test](library-owner-flow.md) now runs with the [Talk history checks](talk-history.md) and the [queue checks](talk-poll-fairness.md). Local integration included `ceb2870c` as `8ce0a919`, `f2b4fdfc` as `35ee2ba9` and `d06f6c4f` as `993f2f02`. Both browser branches included the same missing type import correction. The worker now passes both the scan position on polls and delivery details on acknowledgements. Execution history retains its separate read-only behavior.

### What the owner can verify offline

The permanent test opens a scanned Library page in a 390 px Chrome window. It runs the workspace, middleware and request handlers with simulated Clerk and disposable PostgreSQL. It creates **Add source**, records the original feedback and reviews separate decisions. The owner renames the feature to **Import video** and retains the old name. The old name still opens the same record after reload.

- In Estio, the accepted rule at revision 4 reuses a duplicate URL and preserves human notes. The pending edit at revision 5 stays inactive.
- In Substo, the accepted rule at revision 2 creates a separate source. Each edition cites its own original feedback at revision 1.
- The owner asks “Improve how we add videos.” from the renamed feature. The saved question keeps its Estio selection and current feature revision. The queue stays paused. The test reads the briefing separately. No message goes to an agent.
- A lost response after saving a note allows an exact retry. The journal contains one copy. When access ends, the browser clears private data.

### History and queue behavior

The relay matches an echoed prompt to the stored owner messages before applying display limits. The permanent case uses 29,101 characters. Two extra scratch runs repeated the same PostgreSQL test with 21,101 and 23,101 characters. For the shorter runs, change the extra context length from 8,000 to zero or 2,000 and adjust the expected total. All three kept the entire 8,000-character question and the original ID. The two extra runs passed 16 tests with zero skips.

Missing or conflicting delivery evidence preserves the previous transcript and flags incomplete history. The tests reject an apparent Start inside clipped text or a combined message. A history read cannot reconstruct owner text already overwritten by an older server. Upgrade the worker and server together. Retain the original data for a compatible rollback.

Revision `92ed140f` limits each browser message to its ID, role, text, time and sent flag. The workspace, conversation detail and command responses omit dispatch receipts. The server keeps the evidence for the next history check. The fake relay also uses a test-only filename so Product excludes it from the map.

Each poll checks at most 25 candidates and returns up to five results per group. With 127 older held questions in each group, the eligible questions appeared on poll six. No test changed conversation timestamps to force progress. Polls must reach the same server instance to continue a sweep. Restarting that instance resets progress. The scan position grants no execution authority.

### What remains before delivery

1. **2.6b3a.** Treat an external progress report as tracking information. Block access to unverified transcripts through existing mirrors, new requests and polling.
2. **2.6b3b.** Verify the destination independently before reading messages. Check the T3 environment, project, repository, thread and current model against the authorized assignment. A reported thread ID cannot supply that proof.
3. **2.6b3c.** Bind each send and history read to the current worker, destination, policy, attempt and exact pending messages. Record uncertain outcomes for review. Test interruption before acknowledgement, retries and late replies without a second send.
4. **2.6b4.** Refresh the briefing on the first turn, on scope changes and before edits. Capture the prompt and the agent's acknowledgement separately. Keep the delivery switch off until the independent worker gates pass.

### Combined checks at 92ed140f

The [combined recipe](combined-checks.md) passed 634 Node tests with zero skips, focused strict TypeScript and seven Python recovery tests. The Node total includes the Library browser flow. The two extra history runs and the full inventory check ran separately.

The full scan returned 2,471 nodes, 9,337 links and 161 pages. Repeating the scan changed zero records. Missing evidence, partial inventory and repeated startup authorization failed as expected. The workspace omitted the private authorization receipt.

The three clean task checkouts remain available for unpublished integration. None had local build output to reclaim. The script removed its scratch sources, clients and databases. No live sign-in, provider request, shared database change, worker activation, full application build, release integration, push or deployment formed part of these checks.

## Task 2.4a1 — Read a feature overview

Included `c419bbba` as `a49ff9ad` on the local candidate. Revision `4426cd6c` keeps the request fixture out of the product inventory. The [overview contract](product-overview-api.md) adds an on-demand read to the existing owner memory endpoint. The memory switch stays off by default.

### Evidence for each section

- **Current.** Show the accepted guidance and the reason for each decision. Keep the approved rule separate from implementation evidence. Link to the exact decision and source feedback revisions. For a shared subject, show the selected edition and shared scope separately. If both contain guidance, flag the overlap. Neither scope automatically overrides the other.
- **Next.** Show verified open jobs and their stages. An approved job can still be queued. A job that needs review has no verified release. The reader can find a linked task outside the latest 200 workspace jobs.
- **Ideas.** Show unapproved job proposals. Keep pending edits to a decision in **Decisions and feedback**. A pending edit never replaces an accepted rule on this screen.
- **Coverage.** A verified link establishes only the listed work. A limit, a broken link or unknown coverage can hide other tasks. Keep release status unknown until independent deployment evidence exists.

### Combined Library check

In a temporary copy, the [Library owner test](library-owner-flow.md) created decisions through the existing controls and renamed **Add source** to **Import video**. After the advisory and explicit briefing reads, the test sent four browser requests through the [offline bridge](../../app/(main)/dearbuild/offline-owner.test.fixture.ts), middleware and real overview handler. The test used simulated Clerk and disposable PostgreSQL. No overview UI was present in this revision.

The original selection at node revision 1 returned HTTP 409 in both editions. The same ID at node revision 2 returned the new name. Estio returned decision revision 4 and Substo returned revision 2. Each cited its own original feedback ID. Private source text and identity history stayed out of the response. The job and release states remained unknown. The queue and the unsent Talk message stayed unchanged. The temporary run passed three checks, including the original lost-response case.

A separate browser bundle check loaded the public request and response schemas without database or server-only imports. The schemas accepted the explicit selection and one valid response. They rejected 12 changes covering citation scope, feedback revision, private fields, omitted decisions, duplicate jobs, stage, list, status and release inconsistencies. The UI must still compare the response against its current selection.

### Next handoffs

1. **2.4a2 · Product controls.** Use the owner session for one explicit selection. Discard stale responses. Keep edits and history available. Test both editions after a rename, review warnings, unavailable memory and late denial. Add a permanent browser check with real handlers.
2. **2.4b · Follow related work.** Preserve the edition and return path when opening a verified task, related page or discussion. Use [typed links](product-link-navigation.md) and the existing older-job summary. Confirm the current destination again after an identity change. A job title alone cannot identify its thread.
3. **2.2d3 · Review multiple features on a page.** Keep placements and features separate. The [Library buttons](picker-prototype.md#two-controls-for-one-feature) can share one import feature. A different purpose such as searching the Library can need a second feature. Review the existing feature set before creating another. Recheck that set during the write. Leave ambiguous pins unattached.

### Combined checks at 4426cd6c

The [combined recipe](combined-checks.md) passed 645 Node tests with zero skips, focused strict TypeScript and seven Python recovery tests. The Node total includes the seven picker cases. The temporary Library and browser schema checks ran separately. The inventory rehearsal found 2,472 nodes, 9,346 links and 161 pages. A second reconciliation changed zero records. Missing evidence, partial inventory and repeated startup authorization failed as expected.

Git whitespace checks passed. The script removed temporary clients, databases and source copies. The clean, unpublished task checkout stays available for integration. It had no build output to reclaim. No live session, provider request, shared database change, worker activation, full application build, release integration, push or deployment was involved.

## Task 2.6b3a — Separate outside reports from private conversations

Local integration included `c40fcedf` as `7f6bc6a2`. [The first E1 correction](external-history.md) keeps outside progress visible. Only an independently eligible internal job can open a copy of execution history. A valid planning discussion keeps its separate link. Saved outside transcripts stay private and unchanged for recovery. Rollback to an older reader can expose them again.

### Library overview with a linked report

A temporary copy of the [briefing work fixture](../../lib/build/briefing-work.db.test.ts) called the external report handler with a synthetic credential and a Library job specification. The report carried its own thread ID and referenced the confirmed import feature. The owner then requested execution history and read the overview again.

- The report succeeded. Opening execution history returned HTTP 409.
- The accepted guidance and the lists of verified tasks and proposals matched the earlier read. The overview flagged links for review. It contained neither the reported thread ID nor the report text.
- The release remained unknown. The denied history request and the overview read left the stored records unchanged.

This extra run used disposable PostgreSQL and simulated sign-in. All three checks passed. The permanent suite separately covers existing execution histories, late updates, restored records, valid planning links, keyboard controls and a continuation past 25 older outside reports.

### Open finding for 2.6b3a2 — Conflicting action records

Keep live delivery disabled. A separate disposable check used the first owner-approved merge case in the [action fixture](../../lib/build/worker-action-scope.db.test.ts). It retained the approved scope, stopped result, delivery evidence and queued action. Before each claim it reset the same synthetic job to the reviewed checkpoint and changed one source marker.

| Synthetic job | Execution history permitted | Worker received an action |
| --- | --- | --- |
| Original internal job | Yes | Yes |
| Checkpoint also has an external report with the same thread ID | No | Yes |
| The key uses the reserved external prefix | No | Yes |

Only the in-process claim ran. No worker received a real assignment. No conversation command, merge or deployment ran. The mixed rows simulate inconsistent restored data. The ordinary reporting endpoint does not supply the internal approval or the reviewed delivery.

Check the same source markers at owner authorization, action claim, dispatch, completion, status recovery and retry. Repeat the checks when a record changes after a claim. Retain the block on concurrent writers when a previous action's outcome is uncertain. Keep evidence for explicit review. Valid internal recovery must continue to work. Independent destination and thread verification still belong to 2.6b3b.

### Combined checks at 7f6bc6a2

The [combined recipe](combined-checks.md) passed 654 Node tests with zero skips, focused strict TypeScript and seven Python recovery tests. The additional Library scenario and the conflicting action probe ran separately. The full inventory returned 2,472 nodes, 9,347 links and 161 pages. Repeat reconciliation changed zero records. Missing evidence, incomplete inventory and repeated startup authorization failed as expected.

Git whitespace checks passed. The test scripts removed temporary sources, clients and databases. The clean unpublished task checkout stays available for integration. It had no build output to reclaim. No live sign-in, provider request, shared database change, full build, release integration, push or deployment occurred.

## Product overview, separate purposes and conversation actions

### 2.4a2 — Follow an approved decision

The [Product overview](product-overview-ui.md) is in local revision `08777d9e` from `5d7be5cf`. Expand a confirmed feature or assigned process. Open **Product overview** and select an edition for a shared record.

- **Current** shows accepted decisions, reasons and citations. Implementation observations stay separate. Release status remains unknown.
- **Next** shows verified tasks. A link can open an older task outside the 200 recent jobs. The view reports incomplete coverage.
- **Ideas** shows unapproved job proposals. Pending edits to accepted guidance remain in **Decisions and feedback**.

In the Library test, the earlier name **Add source** led to **Import video**. Estio showed decision 4. Substo showed decision 2. Each cited its own feedback revision 1. Estio edit 5 stayed pending. Opening the two overviews left the journal and paused queue unchanged.

### 2.2d3a — Distinguish another purpose from another button

Included `8609232d` as `4eaac18c`. The [identity API](distinct-features.md) compares a new purpose with all applicable confirmed features on that page. It requires a fresh, complete review and an explicit choice. An incomplete comparison cannot authorize a second feature. The ordinary creation command still rejects overlap.

Two buttons for importing a video can share one feature. **Search saved sources** has a separate purpose. The server rehearsal preserved the import decision when it saved the search decision. Losing the response and repeating the exact reviewed request created no duplicate. The browser comparison is the next step. No pin moved.

### 2.6b3a2 — Result of the conflicting action check

Included `728bc3e7` as `5df048dc`. The [action checks](action-source.md) close the earlier local finding for mixed task records. A reserved external key or an external checkpoint now blocks the action, even when both thread IDs agree. The check runs again at dispatch, completion and recovery. An uncertain writer still blocks another writer. No automatic repair occurs.

The next checks must establish the actual destination before reading messages or sending a prompt. A missing proof must stop delivery. A later receipt must identify the exact attempt and pending owner messages. Keep live execution disabled.

### Integration evidence

- At `08777d9e`, all 662 Node tests passed with no skips. At `05fe9456`, all 681 passed with no skips. Both runs passed focused strict TypeScript and seven Python recovery tests. Each inventory returned 2,473 nodes, 9,354 links and 161 pages. Repeat reconciliation changed zero records.
- At `62849297`, the [reviewer checks](phase-3.md#32a--verify-the-reviewer) ran alongside the Library flow, action and identity fixtures. A temporary copy changed the overview test width and expected scroll width from 390 to 320 pixels. The long decision, keyboard path and older task link passed. The second edition discarded the earlier response. The run passed all 92 targeted tests, focused strict TypeScript and seven Python recovery tests. Counts overlap.
- The [combined checks](combined-checks.md) use isolated copies. During initial setup for 2.2d3a, a child shell lost its temporary path and regenerated the shared dependency client. The task restored it from the canonical release schema. An independent private generation from `6c601eb0` matched all 18 files. Fifteen matched byte for byte. Three JavaScript files differed only in the absolute output and schema paths. The original pre-incident files were unavailable. The release checkout stayed Git-clean.
- Revision `05fe9456` checks the scratch directory and both Prisma paths before each generation. Negative checks stopped a missing directory variable, a different working directory and linked packages. The positive runs generated both clients in the private copy.
- A temporary Git merge tree combined `62849297` and local release `6c601eb0` without changing either branch. The only overlapping file was the host routing test. All 29 host and Product routing tests passed on that tree.
- The Studio pacing and policy migrations use the same numeric prefixes as the DearBuild project and admission migrations. Two disposable PostgreSQL 17 clusters tested the full directory names with Prisma CLI 6.19.2. One applied the Studio subset before adding DearBuild. The other applied both in directory order. Each ledger contained 50 distinct completed entries and zero pilot memberships. Each repeat reported no pending migrations.
- That rehearsal used the 42 migrations listed by the release character sheet test, the Studio schema, two CRM fixtures, two earlier Build migrations and three DearBuild migrations. It did not exercise the entire production migration history or the deploy script's default Prisma 6.19.0.

All four clean unpublished task checkouts remain available for integration. None had application build output to reclaim. Temporary copies and disposable databases were removed. Live authentication, full Next.js dispatch, physical devices, screen readers and production privileges remain unverified. No full build, worker activation, release merge, push or deployment occurred.

## 2.4b1 — Find a discussion outside the recent list

Included `c11fb3b6` from `t3/owner-planning-discussions` as `51e70c91`. The [private lookup](subject-discussions.md) uses the confirmed feature or assigned process, its current revision and the selected edition. It can find an open planning conversation before any task exists. It checks up to 32 candidates and returns up to eight links. A warning identifies incomplete results. Each summary omits the title because Talk derives it from the first owner message.

### Additional Library rehearsal

A temporary copy of the [Library owner test](../../app/(main)/dearbuild/library-owner.browser.test.ts) used the conversation created from the owner screen. The additional steps called the actual handlers in process with simulated authentication. They did not use a discussion list in the browser.

1. Created 25 newer Substo conversations on the same feature. The recent workspace list contained 20 entries and omitted the original Estio conversation.
2. Requested discussions for Estio. The result contained exactly the original local conversation with revision 2. Substo returned eight separate links and a limit warning. Neither summary exposed the question.
3. Opened the original conversation through the detail handler. Its messages matched the saved question. A reply kept the same ID and added one message.
4. Renamed **Import video** to **Import by URL**. The revision 2 lookup returned HTTP 409. Revision 3 found the original conversation with its revision 2 selection and a review flag. The detail handler also required review. A further reply returned HTTP 409 and left the stored conversation unchanged.
5. Compared all 10 memory events and the paused queue with their earlier values. They matched. The test ended with 26 conversations and zero jobs.

All three results in the extra run passed after correcting the scratch comparison to order memory events by `eventId`. The [combined checks](combined-checks.md) passed 706 Node tests with no skips, focused strict TypeScript and seven Python recovery tests. The inventory returned 2,476 nodes, 9,376 links and 161 pages. Repeat reconciliation changed zero records. Missing evidence, incomplete inventory and repeated startup authorization failed as expected. The workspace omitted the private receipt.

### 2.4b2 — Open the verified discussion from Product

Keep the feature, edition and return position when opening Talk. Verify the destination with a fresh detail read even when the workspace has a cached copy. Require the exact saved subject, edition and revision. Offer inspection only for earlier revisions. A mismatch must never open a substitute conversation or create a new one. Check later responses and denial after navigation. Test keyboard and phone use.

The memory switch remains disabled. No live sign-in, provider request, worker activation, shared database change, full build, publication or deployment occurred. Production lookup speed remains unverified. Temporary test data was removed. The clean unpublished task checkout stays available for integration. It had no application build output to reclaim.

## 2.2d3b — Compare two purposes on one Library page

Local commit `fd946bb6` includes `5d59a88d` from `t3/distinct-feature-owner-ui`. The [owner controls](distinct-features-ui.md) show existing features before offering another purpose. An owner can open an existing record. For overlapping editions, creation needs the complete server comparison and a separate confirmation. An edit clears the prior confirmation.

A temporary extension to the [Library owner test](../../app/(main)/dearbuild/library-owner.browser.test.ts) used 390 px Chrome, simulated Clerk, actual middleware and handlers, and disposable PostgreSQL. The first run omitted the existing Product link request after reload. The corrected test handled that request before starting the comparison.

1. Reopened Library after renaming **Add source** to **Import video** and saving a shared note. The page offered **Open Import video**.
2. Described **Search saved sources** for both editions. The comparison returned the original import ID and revision 2. The confirmation was clear. Creation stayed unavailable until the owner selected it with the keyboard.
3. Compared the submitted review with the server response. They matched. The new feature received its own ID and a second link from the same page. Its Substo decision history started empty.
4. Saved feedback and accepted a case-insensitive search decision. Search had three events. All ten import events and the original conversation stayed unchanged. The queue stayed paused and no jobs appeared.

All three results in the extended run passed. The added steps ran in a temporary test copy only.

## 2.6b3b — Keep live delivery disabled

Local commit `50b208ad` includes `2702b6cf` from `t3/talk-destination-verifier`. The [destination verifier](talk-destination.md) checks an independently authorized assignment, local repository and actual harness metadata in fixtures. It has no production caller. The existing worker still uses its original relay.

The installed Nightly launcher points to the bundled CLI. Static inspection confirmed that `thread show` calls `readLatestMessages`. It reads message content before applying the output limit, including when that limit is zero. The available thread list contract does not guarantee worktree, branch and all required run and permission details. Neither proves ownership before reading content. This finding applies to the inspected bundle. It does not establish a limitation of every T3 version.

### Next agent steps

- **2.6a2–a3.** Let the signed-in owner preview the guidance for a question and edition without sending it. Use the same filtered projection as the offline prompt. Distinguish an advisory match from an explicit selection. Show a stale or ambiguous result without assigning the conversation. Preserve the full question if the search reader needs a shorter input.
- **2.6b3c.** Require content-free inspection, verified first-turn reservation and operations conditional on the same assignment. Bind the exact ordered messages, worker, policy, run and delivery attempt to receipts. Test lost responses and stop on uncertainty. Keep transport acceptance separate from agent acknowledgement.
- **2.6c.** Support a harness requesting a briefing for its own authorized assignment. Scope access to the project, repository and edition. Test startup, reassignment, revocation and the pre-write refresh without reading an unrelated transcript. Treat an absent hook as unsupported. Keep browser credentials and worker execution grants out of this interface.

## 2.4b2 — Resume a discussion from Product

Local commit `0f35cd4b` includes `b49327a1` from `t3/resume-owner-discussions`. The [discussion controls](subject-discussions-ui.md) request the list only when the owner opens it. A fresh detail request checks the selected discussion, feature, edition and saved revision. Closing Talk restores the owner's place. A draft stays in page memory for the same discussion and selection.

The [Library owner test](../../app/(main)/dearbuild/library-owner.browser.test.ts) opens the Estio discussion by ID. Substo returns no verified link. The list excludes message text. Reading the question leaves the paused queue and the stored conversation unchanged.

### Rename after a question enters the queue

A separate run extended the Library test in a temporary copy. It used the real middleware and handlers, simulated Clerk, disposable PostgreSQL and offline Chrome at 390 px.

1. Queued the question under **Import video**, revision 2. Opened it from the Estio overview and verified that the reply field was available.
2. Renamed the same record to **Import saved video** and retained the previous name as an alias. The record advanced to revision 3.
3. Reopened discussions from revision 3. The list returned the original discussion ID, revision 2 and **Review required**. The original question remained readable. The sheet offered no reply field, Send, Start, Archive or history request.
4. Closed the sheet with Escape. The stored discussion and paused control were unchanged. All ten journal entries remained. No job appeared. The view stayed within 390 px.

All four results passed in the temporary run. The permanent browser suite separately covers blocked actions, stale replies, drafts, keyboard navigation and denial. A browser check cannot establish ownership of a remote thread. Live relay remains disabled.

### Combined verification for 2.4b2 and 3.3a

At `0f35cd4b`, the [combined checks](combined-checks.md) passed 776 Node tests with zero skips, focused strict TypeScript and seven Python recovery tests. The earlier 90 focused tests overlap this set. The migration rehearsal passed on empty, populated, repeated and restored fixtures with private clients. The inventory returned 2,480 nodes, 9,401 links and 161 pages. A repeat scan changed zero records. Missing evidence, incomplete inventory and repeated startup authorization failed as expected. The workspace omitted the private receipt.

The [Library placements check](phase-3.md#33a--distinguish-two-buttons-for-one-import-action) and the extra rename used temporary copies. Both clean, unpublished task checkouts remain available for integration. Neither had application build output to reclaim. No live sign-in, physical device, screen reader, full Next.js build or live transport was tested. No shared database change, activation, release merge, push or deployment occurred.

## 2.6a2 — Preview a question before sending

Local commit `242c62ce` includes `7e1e3eec` from `t3/dearbuild-briefing-preview-api`. The [preview action](briefing-preview-api.md) uses the same filtered evidence as the agent reader. A matching name can suggest a subject. Only the owner's selection supplies an explicit binding. A stale selection conflicts. The response omits the prompt, original note, unapproved edits and private attribution.

The next Talk control must run only when the owner asks. Keep the 8,000-unit draft intact. Preview accepts 512 UTF-16 code units. Let the owner write a shorter preview question separately. Discard results after changes to the draft, query, subject, edition or session. Neither the preview nor its absence changes Send. This step does not contact an agent.

## 2.4c1 — Find pending decisions

Local commit `8f233abc` includes `1bf2d610` from `t3/pending-review-reader`. The [reader](pending-decisions.md) returns references to the latest pending proposals. It checks each edition and shared history separately. It reads a maximum of 1,024 events and 128 subjects. It returns up to 32 references. Older settled events count against the budget. A partial or invalid result cannot support an empty state.

- **2.4c2.** Connect the private memory action with the original administrator, disabled defaults and no writes. Fetch a fresh page for a selected pending reference. Require the exact event, position, record, kind and revision at the head of the record.
- **2.4c3.** Add a compact review list to **Needs you**. Use one bounded lookup. Load the decision and original feedback only after selection. Keep the edition, focus and unsent drafts on return. Warn when the list is incomplete. Never approve from a summary.

### Combined checks for 2.4c1, 2.6a2, 3.2c1 and 3.3b

The [guarded recipe](combined-checks.md) ran three overlapping focused suites. All passed with zero skips. Each run also passed focused strict TypeScript, seven Python recovery tests and migration checks with isolated clients. The first run covered 292 tests at `242c62ce`. The next covered 105 at `96d60980`. The final run covered 101 at `8f233abc`. Its map contained 2,488 nodes, 9,429 links and 161 pages. Repeat reconciliation made no changes. Missing evidence, partial inventory and repeated admission failed as expected.

The last two runs extended the Library owner test in temporary copies. The test supplied preview requests directly through the browser fixture, middleware and real memory handler. It used simulated Clerk and disposable PostgreSQL. There was no preview button yet.

1. Filled the unsent Talk message with 8,000 UTF-16 code units. The API rejected a preview of that full message. Every request left the full draft intact.
2. Used a separate short question. Both explicit and advisory lookups returned **Import video**. Estio returned revision 4 and Substo returned revision 2. Both cited their original feedback at revision 1. Neither included the pending suggestion. The older feature selection returned 409 for each edition.
3. In the final run, called the new reader directly with the issued administrator. It returned one Estio reference at position 6. A fresh memory page contained pending edit 5, active decision 4 and original feedback 1. The journals and paused queue were unchanged. No discussion or job existed before Send.

The four unpublished task checkouts remain clean and retained. None had application build output to reclaim. Temporary copies and databases were removed. The checks did not cover real sign-in, production proxies, a full application build, live agent delivery or deployment. Review and memory remain disabled by default.

## 2.4c2 — Open the exact pending decision through the owner API

Local commit `5924691a` includes `1410d45f` from `t3/wire-pending-memory-read`. The [private action](pending-api.md) uses the existing owner memory switch. It takes no project, identity or edition selector. Each returned reference identifies one pending draft. It grants no permission to approve it.

### A second edit during review

The temporary [Library owner test](../../app/(main)/dearbuild/library-owner.browser.test.ts) extension sent requests through the browser fixture, middleware and real handlers. It used the browser's actual history parser and review command helpers. Clerk was simulated. PostgreSQL was disposable. The test did not mount the upcoming **Needs you** controls.

1. With an 8,000-unit unsent message, the list found one Estio change. Reading from position 5 returned pending revision 5 at position 6, active revision 4 and feedback revision 1. The message stayed intact.
2. Prepared a review of revision 5. Saved a different edit as revision 6 before submitting the prepared review. The old command returned HTTP 409. No journal entry changed. Reopening the older page showed revision 5 as historical. The browser rejected it for review.
3. Refreshed the list. Only revision 6 remained pending. Preview still returned revision 4. A new review of revision 6 showed the original feedback. Accepting that exact edit created revision 7. The list returned a complete empty result.
4. The Estio preview now cited revision 7 and original feedback 1. Substo still cited its own revision 2. The conversation and paused queue stayed unchanged. No job appeared.

### Integrate the owner view

- **2.4c3a.** Build a compact disclosure with an explicit refresh. Show coverage and edition. Request the exact history page only when the owner selects a proposal. Keep reviews separate from execution approvals.
- **2.4c3b.** Share one memory session across Product, Talk previews and Needs you. Reuse the existing approval and uncertain-receipt paths. Coordinate with the release-status change in the same workspace. Keep drafts, focus and edition on return.
- The [workspace](../../app/(main)/dearbuild/workspace.tsx) refreshes every 15 seconds. Do not fetch pending decisions on that interval. Its task count cannot establish that no memory proposals exist. Scope any empty message to the checks that ran. A failed workspace refresh cannot verify a new selection.
- Repeat the edit-during-review check through the mounted controls. Include two proposals for the same feature, a shared history, a renamed feature, an uncertain response and a late denial.

### Local verification

All 137 focused tests passed with zero skips. Strict TypeScript then caught the wrong choice name in the temporary scenario. The test used `accept` where the UI helper takes `approve`. After correcting the test, all 31 overlapping checks passed again with zero skips. Focused strict TypeScript and seven recovery tests passed. No application change was needed.

The migration checks passed with two private Prisma clients. The map contained 2,489 nodes, 9,433 links and 161 pages. Repeat reconciliation changed zero records. The test scripts removed their scratch data. The clean unpublished task checkout stays available for integration. It had no application build output. No live sign-in, shared database change, full build, worker activation, push or deployment occurred.

## 2.6a3 and 2.4c3a — Check guidance before sending and review a proposal

The local candidate includes the [Talk preview](talk-preview.md) from `500c4d74` as `32c7790b`. Product and Talk use the same memory session. In a new draft, open **Preview guidance**. Choose an edition or use the selected Product entry. Select **Run preview**. Open **Reason and citations** to check why a decision applies and which feedback supports it.

An advisory result leaves the conversation unassigned. An explicit selection keeps its edition and revision. The Library fixture retrieved Estio decision 4 and Substo decision 2. Each cited feedback 1 in its own history. Pending guidance stayed out of both previews. The owner can still edit the message or send it separately. The preview cannot verify delivery to an agent.

The [pending disclosure](pending-view.md) from `90d3d7fc` entered the candidate as `514c819c`. Its test view requests a fresh Product name and loads the exact draft when selected. The workspace still needs the shared review controller. Test the same receipt recovery from both entry points. Opening a proposal must never authorize execution.

### Combined verification at 353a0a12 and 57897fed

The [combined run](combined-checks.md) at `353a0a12` passed 881 Node tests with zero skips. The follow-up at `57897fed` passed 71 overlapping tests with zero skips. Both runs passed focused TypeScript and seven recovery checks. Both used the additional private client from the [note migration rehearsal](review-note-migration.md). Empty, populated, repeated and restored fixtures passed. The previous Review client retained ticket and revocation access.

The follow-up extended the [Library test](../../app/(main)/dearbuild/library-owner.browser.test.ts) in a temporary archive. The first Estio draft contained 8,000 UTF-16 units and ended with an emoji. The owner entered a separate short question and previewed the accepted rule. The request contained only that question and the selected scope. The draft stayed intact. The journal stayed unchanged and the database held zero discussions. After **Send**, the database held one queued discussion with the full draft. Reopening it showed the same text. No job or remote thread appeared.

The latest full map contained 2,495 nodes, 9,458 links and 161 pages. Repeat reconciliation changed zero records. The migration and map checks used disposable PostgreSQL. Browser tests used simulated sign-in and intercepted requests. No full build, live session, shared database, agent activation, push or deployment occurred. Both runs removed their temporary copies. The five clean task checkouts remain unpublished and available for integration. None had application build output.

## 2.4c3b — Review guidance in the workspace

The local candidate includes [Needs you](pending-integration.md) from `d6a39a52` as `f941a618`. Open **Review decisions** to see proposals. The task count covers tasks and conversations separately. The normal workspace refresh does not request pending decisions. Product and Needs you share the review form, saved reasons and recovery controls.

### Check the replacement in Talk

The [Library owner journey](../../app/(main)/dearbuild/library-owner.browser.test.ts) used the workspace, middleware and real handlers with simulated sign-in and disposable PostgreSQL. The owner selected revision 5. A competing edit created revision 6. The older review returned HTTP 409 without writing a decision. The owner then reviewed revision 6 and supplied a new reason. The server accepted revision 7 once. The fixture dropped the success response. **Check history** recovered the exact replacement and a refresh found no pending proposals.

A temporary extension opened a new Talk draft immediately afterward. It asked the same question in each edition. The on-screen preview and a separate [agent briefing read](../../lib/build/agent-briefing.ts) agreed on both the text and revision. Estio returned revision 7. Substo retained revision 2. Both previews cited feedback revision 1 in their own history. The draft, journal, paused queue and original queued discussion stayed unchanged during these reads. No job appeared. No agent received a message.

### Combined checks at 64b33b5e

The [combined fixture](combined-checks.md) passed 279 focused tests with zero skips, strict targeted TypeScript and seven recovery checks. The browser checks covered the mounted workspace, focus restoration, pending decisions, Talk preview and two-tab Review. Migration checks used private Prisma clients. The repeat scan changed no records across 2,498 nodes, 9,466 links and 161 pages. The [separate slow-response experiment](phase-3.md#slow-location-check-after-switching-tabs) identified an unresolved case outside this suite.

Next, check the same guidance from an already assigned coding task. Test the first question and the refresh before an edit. Deny a changed or revoked assignment. Keep task authority separate from the owner's browser and from worker credentials.

## 2.6c1 — Guidance for an assigned coding task

The [assigned-task reader](briefing-pull.md) from `4d3434ac` entered the local candidate as `26b63074`. It returns an explicit unsupported result when it cannot verify the caller. A verified assignment can retrieve approved guidance at startup and again before editing. The result omits the transcript and task list. The reader cannot authorize an edit. It leaves work and release status unknown.

### Use a lease from the store

A temporary copy of the [briefing fixture](../../lib/build/briefing-pull.db.test.ts) kept its synthetic Talk plan and real owner approval. It replaced the seeded lease with an implementation claim through the [store](../../lib/build/store.ts). One claim acquired the task with its expected profile, base and conversation. A second claim returned no job. The fixture used the returned lease to construct the independent test assignment. No worker ran.

- The simulated harness retrieved the renamed **Import video** feature and Estio decision 4 with feedback citation 1. It received neither the later draft nor the Substo decision.
- The owner accepted another decision. The pre-edit read included it and kept decision 4. Both reads left the database unchanged. Approval loss, a different assignment and revoked access blocked the result.
- The first combined run passed 358 tests with zero skips, including [workspace launch](phase-3.md#slow-location-checks-on-the-page-components). A strict type check found a nullable lease token in the temporary test. Moving its assertion before destructuring fixed the test. The ten claim cases, strict targeted TypeScript and seven recovery checks passed on repeat.

### Next handoffs

1. **2.7c completed locally** — [Assignment acceptance](briefing-assignment-flow.md) landed as `800d9182` from `ea79cebd`. In this separate fixture, the owner started a plan from a simulated reply. One real store claim succeeded. The simulated harness received one decision at startup. It saw the second decision only after owner acceptance. Each cited its own revision 2 and feedback 1. A rename invalidated the assignment even with an active lease. All 37 focused checks and strict targeted TypeScript passed on the combined candidate.
2. **2.6c2** — Connect the reader to a private, local test harness. Verify that only the enrolled process and assigned run can receive the response. Discard earlier evidence when an assignment changes.
3. **New owner conversations** — An unassigned question needs a separate scoped authorization. The current reader accepts only the first owner-approved implementation attempt. Never fabricate a job or treat a supplied thread ID as permission. Confirm the selected scope before sharing private evidence with a new harness.

Live T3 integration remains unsupported. The pilot has no production verifier for the process, active run, model or assignment. No shared grant, model call, agent instruction or worker setting changed.

## Two ways to start with product guidance

At `4673370f`, the local candidate supports separate reads for an assigned implementation and a first question. Both use the same approved product memory. The tests simulate harness identity and authorization. No production harness receives guidance.

| Starting point | Local result | Permission boundary |
| --- | --- | --- |
| [Approved task](local-briefing-bridge.md) · `5a12819b` integrated as `e9492808` | A synthetic process received the cited block before its first input. A later pre-edit read included a second decision after acceptance. | The private pipe belongs to one enrolled run. A stopped job, changed assignment, invalid receipt or revocation blocks delivery. |
| [First question](new-conversation-briefing.md) · `a345648c` integrated as `4673370f` | “Improve how we add videos.” found **Import video** after the **Add source** rename. The first result contained only a private selection for owner review. | Confirmation requires separate authority for the exact question, destination, selected feature, revision and edition. The operation creates no job or discussion. |

In the first-question fixture, the selected Estio feature returned decision 4 and feedback 1. Substo returned its own decision 2. A later draft stayed out. A change to the original question, including whitespace, invalidated its grant. The 512-unit limit applies to this lookup. Do not silently truncate the owner message.

**Next acceptance.** Connect the first-question reader to one reserved empty run in a disposable harness. Preserve the entire authorized question. Hold the output if the destination changes or receives another message. Retain the owner selection in DearBuild until disclosure is authorized. The assigned-task adapter cannot substitute for this first read. A real integration still needs trustworthy enrollment and conditional delivery.

The [combined checks](combined-checks.md) used a temporary source archive, private Prisma clients, simulated Clerk and disposable PostgreSQL. All 157 selected history, briefing, routing and memory tests passed with zero skips. Strict targeted TypeScript passed. The two clean task checkouts remain registered and retained for unpublished integration.

## 2.6c3b — Put guidance before the first question

Local revision `56cca815` integrates `f7300342`. The [first-question adapter](new-conversation-hook.md) delivered the approved Estio guidance to a simulated empty run. It cited decision 4 and feedback 1. The input kept the exact question, including whitespace and Unicode. It excluded the original note, pending draft and Substo guidance. The test created no discussion or task.

The owner reviews a proposed match privately. A separate permission binds one explicit selection and the exact question to one reservation. Changed authority or a different destination prevents release. A missing receipt after release requires reconciliation. Never resend automatically.

**Before live use**, verify the actual process, model, checkout and empty run. The current replay check lasts only for one parent process. Test durable consumption across supervisor restarts and concurrent parents. Keep the assigned-task and pre-edit checks separate. The combined verification appears in [Phase 3](phase-3.md#combined-owner-and-agent-checks).

## 2.7e4 — Ask before choosing a product

Local candidate `4101838f` passed 33 tests with zero skips. The run covered the [question-first journey](../2026-12-20-dearbuild/owner-question-first-journey.md), the [single-comment journey](../2026-12-20-dearbuild/one-library-story.md), search and agent briefings. Focused strict TypeScript and Git checks passed.

This run reproduced a search miss. Without a selected product, “What should happen if I add the same video URL twice?” returned a weak match. The terms “add”, “video” and “URL” matched. “Happen” and “twice” did not. The shorter question “Improve how we add videos.” suggested **Import video** and gave access to both citations.

Keep the original question as an acceptance case. Test the result with a competing feature and with no applicable decision. Keep private feedback and inactive drafts out of search.

## 2.5b2 — Find the rule from the original question

Local candidate `e67f4722` integrates `c70fcd48`. The [question-first test](../2026-12-20-dearbuild/owner-question-first-journey.md) now suggests **Import video** for “What should happen if I add the same video URL twice?” The ranking step removes the English opening. It keeps “twice” and the requested action. Three of four terms match. The minimum score stays at two thirds. Questions about deleting or changing the URL require clarification.

The restored example returned decision 4 for Estio and decision 2 for Substo. Each answer cited its own original feedback at revision 1. In the [single-comment example](../2026-12-20-dearbuild/one-library-story.md), only Estio had an approved rule. Substo received no Estio guidance. The test also checked the question before acceptance.

Tree `6b00e979` passed 128 tests with zero skips and focused strict TypeScript. The combined run used the private archive procedure, offline Chrome and disposable PostgreSQL. It included these suites.

- Browser tests for owner lookup, the restored owner journey, the single-comment story and the guidance owner journey.
- Database tests for owner lookup, search, subject briefings, open work, agent briefings, assignment, new conversation briefings and the first-question bridge.

The bridge and single-comment checks used separate fixtures. The next check follows the same decision into a new simulated run. No live harness received the question.

## 2.7f — From a private comment to the first prompt

Candidate `6b6859b6` passed 53 tests with zero skips and focused strict TypeScript. The run covered the [first prompt](../2026-12-20-dearbuild/pin-first-prompt.md), the restored lookup journey, the new conversation reader and bridge, and the [Product comparison](../2026-12-20-dearbuild/publication-summary-view.md). The comparison view and its server reader ran separately.

The test followed a new decision in one database. The owner filed a Library pin under **Import video**, shared separate project text and accepted the rule. The simulated coding process received one authorized first prompt. It contained the rule, the approval reason, citations to decision 2 and feedback 1, and the original question. The private pin and goal stayed out. This example starts empty. The restored search example uses different revision numbers.

The lookup session ended before the simulated harness requested guidance. The test supplied a separate grant. The owner preview alone could not send guidance to an agent. The run verified neither a real provider response nor replay protection after a parent process restart.
