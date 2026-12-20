# Set up the Estio and Substo pilot in DearBuild

DearBuild Product lists confirmed subjects. The guarded live preview for release `7809b1699e73761241a32f4151f6e4c2692d011a` found one eligible owner, zero confirmed products, zero matching catalog IDs and zero product memory events. The live release has no project creation screen. Its existing `estio-pilot` project is the authority for setup.

## Owner journey

1. Open DearBuild on Estio after setup is enabled.
2. Select **Set up pilot**.
3. Review the [40 features](../../lib/build/pilot/features.json), aliases, edition coverage and pinned source citations.
4. Select **Confirm 40 features** to save the catalog in Product.
5. Open **Review 14 proposed decisions** to see the documented proposals, reasons and citations. Write your own decision and reason for each proposal you want to adopt.
6. Select **Review my decision**. Review the exact words and select **Approve my decision** to save them.
7. Close setup. Select an edition and open a Product item to check the resulting guidance.

The [14 proposed decisions](../../lib/build/pilot/decisions.json) paraphrase the cited source. The draft form starts empty. Approving a decision records the owner's exact submitted text and reason as original feedback, a draft that cites it, and an acceptance of that draft. Catalog confirmation alone creates no memory. The public Product view displays accepted guidance and its paired citations through the existing lookup reader.

## Scope and safeguards

- The catalog contains 32 shared, 6 Estio-only and 2 Substo-only features. Estio lists 38 when selected and Substo lists 34.
- Feature confirmation inserts 40 revision-1 `BuildNode` rows for `projectId = 'estio-pilot'`. IDs are the [catalog keys](../../lib/build/pilot/features.json) prefixed with `pilot-20261220-`. There are no new project, membership, edge, control or job records.
- Approving one decision adds three immutable `BuildMemoryEvent` rows in its subject and edition. Each decision has a stable prefixed ID. The original, draft and acceptance derive stable IDs from it. Exact retries reuse their receipts. A changed text or reason under the same ID conflicts.
- The server ties all actions to the active same-origin Estio Clerk session and the sole enrolled owner who also has the Estio platform administrator role. The manifest digest ties confirmation to the reviewed catalog and decisions. The shared Build ledger lock serializes changes. Changes remain atomic even if a statement fails after an insert.
- A partial catalog, occupied ID or different confirmed record blocks the batch. The project already exists. The setup route never creates a project or accepts a repository, project or owner selector. The new route has no write access outside the catalog and its decision scopes.

## Release and recovery

This task leaves production untouched. Release the reviewed code through the canonical workflow with the new setup gate absent for the deployed baseline. A separately authorized activation sets `DEARBUILD_OWNER_PILOT_SETUP_ENABLED=1` while keeping `DEARBUILD_OWNER_LOOKUP_ONLY=1`. The app uses the existing runtime database connection. Preserve the existing identity, general memory-write, Review, filing and dispatch settings. Do not apply a direct database backfill.

After the owner completes setup, remove the setup gate through the authorized release procedure. Reload DearBuild and verify the feature counts, both edition boundaries and the decisions that the owner actually approved. The gate does not control access to previously confirmed guidance through lookup.

An error before commit rolls back the transaction. Reopen setup after a lost response to check the authoritative state. An unchanged retry preserves the records and timestamps. If a committed correction is needed, close setup and preserve the existing audit history. Review exact IDs, dependencies and accepted decisions before any separately approved recovery. Keep a reader-compatible serving revision. Never restore an older whole database over later business activity to remove this batch.

## Local verification

The feature and decision artifact verification uses Git objects of the cited serving revision. The Chrome journey uses the real setup and lookup components, middleware, request handlers and isolated PostgreSQL migrations with simulated Clerk session context and local request transport. It checks an empty pilot, preview without changes, a stale digest, unauthenticated and reviewer denial, collision without an insert, rollback after an insert error, idempotent retry, exact first-party decision history, edition filtering and read-only lookup after reload. It compares all fixture tables before and after the allowed writes. The browser checks feature preview at 390 px and reloaded lookup at 1280 px.

```sh
DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin NODE_ENV=test node --import tsx --test 'app/(main)/dearbuild/pilot-setup.browser.test.ts' lib/auth/dearbuild-product-routing.test.ts lib/build/owner-lookup.db.test.ts
```

Actual Clerk credentials, a production setup session, Caddy transport and a full application build are outside this rehearsal.
