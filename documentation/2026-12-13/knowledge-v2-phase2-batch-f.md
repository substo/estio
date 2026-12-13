# Knowledge v2 Phase 2 Group F

The local candidate starts at `a9713d0c` and includes release commit `95499c8e`. Group F remains open. The worktree is registered to its implementing T3 session.

## Ordinary source lifecycle

- Subject Settings uses the existing watch registration for Turn off, Turn on, Remove, Reattach, Move to Bin and Delete forever. Confirmations recheck the scoped impact. Disabling the watch clears its check token and revokes affected intake leases. Reattachment leaves the watch off until the next deliberate action.
- Studio Bin restores watched sources and expires them after 30 days. Expiry preserves imported Library items and existing Knowledge. The manual watch action offers independent keep choices. Shared and linked imports stay.
- Library deletion uses its existing preview and adds a version check for Knowledge impact. Permanent removal verifies saved quotes before claim. Sealed evidence and anchors reference durable excerpt addresses. The purge can remove the larger original unit while historical answers keep their exact quotes and positions.
- The scoped viewer keeps restricted access after loss of the original record or binding. Library object purge records acknowledged object deletions using digests. A retry skips those acknowledgments. Object deletion remains idempotent if interruption happens before receipt storage.

## Privacy erasure dependency audit

Source erasure needs a durable provenance and suppression path across these stores. Ordinary retention keeps history by design.

| Store | Dependencies and unresolved erasure work |
| --- | --- |
| Source and original | Watch configuration and cursor, source binding, excerpts and positions, Library payload, source details and comments, highlights, summary requests, transcript chunks and extraction units. Paste versions and units hold original bytes, while sections retain staged proposals. A pasted-notes binding can represent several separate originals. |
| Sealed Knowledge history | Statement revisions and reading levels, evidence payloads and snapshots, quote anchors, legacy insights and baseline copies. Review applies and Undo traverse change receipts and effects. Removing a citation does not remove a copy inside another revision or an overview. Mixed-source text needs clause-level independent support before reuse. |
| Ask AI and review | Group D turns store the exact question, receipt and citation keys. Group E adds owner decisions linked to turns, proposal copies, skip keys, edit evidence and discussion references. Disputes reopen pending evidence. Review History reads revision text directly. A fence only in the saved-citation resolver cannot protect those paths. |
| Browser | Group E stores review edits and Ask AI drafts in session storage. Draft keys carry Location, subject and discussion or proposal identifiers. An offline tab needs invalidation on reconnect. An active tab also needs to discard material already rendered. |
| Jobs and projections | Requests and replay results, intake staging and capabilities, Studio job payloads, results and events, change and import notices, overviews, lexical projections, vector passages, generation deltas, work and checkpoints. Existing leases can carry an older copy into a save. Reindex must read from the surviving material after the fence. |
| Objects and devices | Media links, upload keys, legacy files, frames, job-derived files and shared objects can retain bytes. The paired Mac can retain caption JSON and reusable media after a job finishes. Ephemeral CLI execution reduces persistence for new runs. The current companion contract has no scoped purge acknowledgment for these copies. |
| Backups and imports | The unified dump and restore drill carry both schemas. Old database archives and recovery snapshots can contain previously erased rows. Restoring needs a suppression ledger from outside the restored snapshot before reopening reads or jobs. External object copies need separate acknowledgments. |

Erasure admission, the Location-owner check for cross-subject erasure, immediate suppression, purge acknowledgments and restore-time suppression remain open. No erasure action or completion status is available in this candidate.

## Verification

- 59 focused and screen tests passed. They include an interrupted fake object-store purge with successful resume and a source-impact rendering check.
- The Studio routing suite passed on disposable PostgreSQL 17 with pgvector. The Group F fixture covers a shared Library item, source scope, stale watch and Library previews, a revoked check token and intake, Restore twice, scheduled source expiry, restricted historical evidence, exact anchor carry and an old answer after actual fixture deletion.
- TypeScript passed for changed modules and their dependencies.
- `npm run build` passed with local database placeholders and generated 110 static pages. Preflight measured 33.27 GB free against a 32.88 GB threshold. The lowest observed free space was 25.69 GB, with 28.30 GB after the build. The build reported the existing protobuf dependency warning and omitted viewing-session secrets in its placeholder environment.
- The signed-in desktop and phone acceptance, real keyboard interaction, concurrent source deletion and worker completion, paste-source lifecycle, real companion reconnect, erasure and restore marker tests remain open. The Group F fixture uses synthetic sources and receipts.

## Production rehearsal

Production reported 14 pending migrations, from `20261219220000` through `20261219233000`. The first two attempts hit the one-second lock limit on the Group E change-notice foreign key. Fresh connections verified rollback after each attempt. A later lock sample showed no locks on the two affected relations.

The third attempt applied all 14 migrations in order inside an outer rollback transaction. It retained the one-second lock and ten-second statement limits. It found 420 snapshots, zero quote mismatches, zero excerpt address mismatches and zero new deletion receipts. A fresh connection verified that the schema and migration ledger matched the baseline.


## Handoff

Keep the registered implementation worktree for the remaining work. Group F's privacy erasure and signed-in acceptance remain open. The integration branch remains at `95499c8e`.
