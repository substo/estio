# DearBuild 2.3a — Offline product memory

The [revision rules](../../lib/build/product-memory.ts) implement the offline part of [task 2.3](../dearbuild-implementation-plan.md). The [tests](../../lib/build/product-memory.test.ts) use synthetic records. No application reader or writer calls this code.

## Studio Library example

A reviewer reports a duplicate URL and asks to keep their notes. Save the original text once as `note` revision 1. The capture supplies the source reference and evidence version. The reviewer does not need to describe a code change.

The agent drafts a decision that cites that note. The owner accepts the first proposal. A later proposal changes the duplicate URL behavior.

| Record | Revision | Change | Current guidance after the change |
| --- | --- | --- | --- |
| note | 1 | Original feedback, including the exact whitespace | None |
| duplicate | 1 | Draft a prompt before importing a duplicate | None |
| duplicate | 2 | Owner accepts revision 1 | Ask before importing |
| duplicate | 3 | Propose reusing the source and keeping human notes | Ask before importing |
| duplicate | 4 | Owner accepts revision 3 and supersedes revision 2 | Reuse the source and keep human notes |

Cite the project, approved subject ID, exact app scope, record ID and revision. The example uses `estio-pilot`, `feature-a1`, `estio`, `duplicate`, `4`. Its evidence points to `note` revision 1 in that same scope. The previous name **Add source** can resolve to **Import video** after alias confirmation. Neither a name change nor a closed conversation changes the citation.

## Contract

- Supply one exact scope and its authorized [product subjects](product-identity-store.md). Use `both` only for an explicitly shared record on a shared subject. Keep edition exceptions separate. Resolve conflicts between different records or scopes during later retrieval. Never choose by time alone.
- Give `reviseProductMemory` the complete ordered history, server attribution and one strict command. Allocate stable record and event IDs before retry. Use zero for creation. Otherwise supply the latest revision of that record as `expectedRevision`. It also identifies the predecessor.
- Store the returned event only when `duplicate` is false. An identical retry with a later clock returns the original event, even after subsequent revisions. A changed actor, source or command under the same event ID fails. Never move a head back to a retry receipt.
- Record feedback from its human author. Keep stories and release observations as observations. Keep check results as checks. These records are immutable evidence. Record corrections separately. Supply an opaque source ID and exact evidence revision, or cite an earlier memory revision in the same scope. Reject invalid or oversized text instead of shortening it. Text and reasons allow up to 4,000 UTF-16 code units each.
- Draft goals and decisions from an owner or agent conversation. An edit creates a draft. An agent cannot overwrite someone else's pending draft. Only an explicit owner review can accept or dismiss a draft. Dismissal leaves any accepted revision active. To replace it, use `supersede` with both the draft head and the active accepted revision. Review commands cannot change text or evidence.
- Use `readProductMemory` to validate and replay stored events. Its `revisions` retain the status at each change. Its `current` lists only active owner guidance. Acceptance inherits the exact draft content and evidence. Follow the predecessor to see the author and original reason. Guidance grants no execution, payment, merge or deployment permission. It does not prove shipped behavior.

## Requirements for a later transactional caller

1. Authenticate before reading any record or receipt. Follow [project access](project-access.md) and [identity storage](product-identity-store.md). Use `projectIdOf(project)` and the existing pilot gate. Require a same-origin owner POST for review. Reject client project selectors, attribution and stored histories. Actor labels describe provenance only. They create no new roles or credentials.
2. Use the existing Build transaction and lock. Recheck authority after waiting, including the account binding and any required grant. Lock and verify the confirmed BuildNode, kind, stable ID, identity revision and edition. Load only authorized subjects. Exclude inferred identities and scanner defaults. Preserve the existing pilot restriction.
3. Derive actor ID, actor type, UTC server time with milliseconds, source type and stable source reference on the server. Verify source ownership, original text, exact evidence snapshot and access in the same project and scope. Bind the review to the precise draft shown. Keep source snapshots accessible after archival. A valid event sequence cannot authenticate its own authors or detect a substituted original.
4. Read the complete scope in durable append order. Enforce immutable rows, project-scoped record and event uniqueness, a unique original feedback submission and scoped revision references. Check for reuse across subjects and editions before append. Compare the stored head and active predecessor in the transaction. Commit the event and any derived heads together. On a race, reload and validate the winning receipt. Never import a partial history or treat a failed read as empty.
5. Keep existing pinned Build memory, task decisions, stories and customer Knowledge unchanged. Rehearse isolation, revocation, competing writes, replay and restore on disposable data before enabling any integration.

The [Knowledge v2 architecture](../knowledge-v2-architecture.md) provides precedent for source versions, permanent citations and separate authority for intent and behavior. DearBuild uses its own project and approved BuildNode identities.

## Local verification

Task branch `t3/dearbuild-product-memory` started at `cc96de7d34a3f53116e5eadc79adf9433fea2021` after a clean fast-forward. Checked `python3 scripts/local-heavy-work.py status` before local verification.

```bash
nice -n 15 node --import tsx --test --test-concurrency=1 lib/build/product-memory.test.ts
```

All ten tests passed with no skips. Strict TypeScript passed for the two new TypeScript files and their imports. The compiler used the repository path aliases, Node types, no emit and no incremental output. Git whitespace checks passed. No database, real session, service, provider request, full build, full typecheck or deployment was involved.
