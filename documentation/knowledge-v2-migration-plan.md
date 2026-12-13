# Knowledge v2 migration plan

**Decision.** Expand the Studio SQL schema first. Keep legacy reads and writes authoritative until the v2 commands, historical reader and apply policy pass parity tests. Use one transactional writer at cutover. This avoids two independently editable histories. Preserve all old tables and keys.

## Implementation status

Phase 1 slice 1.1a adds the three inactive tables with [the statement migration](../prisma/migrations/20261219204000_knowledge_v2_statements/migration.sql). It leaves all readers and writers on legacy storage. The production rollback rehearsal passed. [Rehearsal record](2026-12-12/knowledge-v2-statement-history-rehearsal.md)

Phase 1 slice 1.1b installs the [baseline copy and gated reader](../prisma/migrations/20261219205000_knowledge_v2_baseline_reader/migration.sql). It also protects excerpts held by v2 evidence from retention pruning. The migration leaves the three tables empty and the reader gate off. Legacy undo can delete citation rows, so a committed copy would block existing writes through the snapshot foreign keys.

Run `studio.studio_knowledge_copy_baseline()` under the writer barrier in the cutover transaction. Check the deferred constraints and the six bidirectional reconciliation counts before enabling the reader. A repeated copy of the same snapshot changes no rows. The copy rejects conflicting or extra destination data. Keep shadow copies inside rollback transactions until cutover.

The copy keeps the legacy Statement and citation IDs, version numbers and saved reading-level state. It preserves unknown legacy authority and revision attribution as null. New records still require authority. Evidence snapshots retain the original payload, excerpt position and source descriptors. Single-unit extraction positions qualify as verified only when the pinned review unit proves the bytes and native bounds. All other citations retain their data with an unverified position. The production rollback rehearsal passed. [Rehearsal record](2026-12-12/knowledge-v2-baseline-reader-rehearsal.md)

Activate after 1.5b and 1.6 pass writer, retry and permission tests. Check direct SQL consumers, code freshness and link maintenance before cutover. The v2 reader still applies the existing source archive and availability checks.

Phase 1 slice 1.2 adds [revision reading-level validation](../prisma/migrations/20261219210000_knowledge_v2_revision_reading_levels/migration.sql). New native revisions require full text, a headline, labelled bullets and cited sentence spans. Insert the revision and its evidence in the same transaction. The deferred trigger checks the exact Location, Statement and revision key. It leaves the prior revision intact.

Prepared proposals use zero-based indexes into their evidence list. Keep resolves them to the applied takeaway's saved citation IDs and applies the levels before checking overviews. Span offsets count Unicode code points in the exact full text. The end offset is exclusive. A wording edit invalidates the prepared set and follows the existing derivation path.

The baseline keeps saved levels and citations as recorded. It leaves absent levels and spans absent. Native writer cutover remains in 1.5b and 1.6. Slice 1.3 can add exact quote anchors to the evidence records without changing the level references or the full-text span offsets. [Production rollback rehearsal](2026-12-12/knowledge-v2-revision-reading-levels-rehearsal.md)

Phase 1 slice 1.3 adds [exact quote anchors](../prisma/migrations/20261219211000_knowledge_v2_quote_anchors/migration.sql) in `studio_knowledge_quote_anchors`. The table sits beside the sealed citation rows, so revision history stays immutable. A verified anchor names an immutable source unit (a saved excerpt), that unit's SHA-256 (its version) and a half-open UTF-8 **byte** range. A trigger checks that the quote is exactly the bytes at that range, that the unit belongs to the same Location and is the cited unit, and that the version matches. Reading-level span offsets stay in code points because they address revision text. Anchors use bytes because they address stored source bytes. Neither convention changes the other.

`studio_knowledge_anchor_legacy_quotes()` re-anchors copied citations. It matches the saved quote exactly (no trimming, case folding or fuzzy matching) in the citation's own saved excerpt, never in a live source. Overlapping matches count. One occurrence is verified. None or several store an unverified row with a fixed reason. It skips citations that already have a row, so it repeats safely, and `studio_knowledge_copy_baseline()` now calls it. Extraction-unit positions proved at baseline are mirrored with `native_position_verified = true`. A text match alone leaves it false. In the production rehearsal all 322 unverified citations became verified text anchors; 289 equal their whole saved excerpt and prove no timestamp or region. [Production rollback rehearsal](2026-12-12/knowledge-v2-quote-anchors-rehearsal.md) 1.5a must wire proposal staging to `studio_knowledge_record_quote_anchor` after the revision and its evidence rows exist. `lib/studio/knowledge-quote-anchor.ts` resolves an occurrence to its byte range.

Phase 1 slice 1.4a adds [paste submissions, versions and source units](../prisma/migrations/20261219212000_knowledge_v2_paste_submissions/migration.sql). Save paste in the subject chat posts to the Knowledge intake route. The route accepts 5,000,000 UTF-8 bytes. The route and Next.js middleware each allow a 30,001,024-byte JSON body for escaping and command fields. The paste uses the route handler. Server actions keep their existing limit. The repository Caddyfile proxies this route without a request-body cap.

The paste overload of `studio_queue_knowledge_intake` checks Location membership and subject and topic scope. It commits the submission, content version and ordered units before returning the submission ID. The same request can replay with the same actor, scope and content. Slice 1.4b can resolve the version by Location and submission ID, then read units in ordinal order. Ordinals and byte offsets start at zero. Units contain up to 32,768 bytes and preserve delimiters and UTF-8 code points. Use their exact bytes for quote anchors. Start processing and save section checkpoints in 1.4b. [Production rollback rehearsal](2026-12-12/knowledge-v2-paste-submission-rehearsal.md)

Phase 1 slice 1.4b adds [paste runs and section receipts](../prisma/migrations/20261219213000_knowledge_v2_paste_sections/migration.sql). Each run uses one existing Knowledge agent job. Each lease reads one stored unit in a fresh model context. `complete_intake` commits the section outcome and advances the checkpoint in one transaction. A renewed lease continues at the next unit. If all sections are saved, it can finish the job without another model call.

The queue requires a capable device paired to the requesting account and app in the same Location. A new lease on another device keeps those checks. Unattended team assignment requires a separate admission decision and explicit subscription-owner opt-in. The companion must reload to advertise the paste capability.

Slice 1.5a can consume `studio_knowledge_paste_sections.outcomes` in ordinal order. Use the existing proposal IDs for idempotency. Each paste citation names its submission, immutable version, ordinal and half-open byte range within the unit. Add the unit's saved `byte_start` to get its range within the whole paste. The proposals are processing receipts for 1.5a. The legacy reader remains authoritative. [Batch 2 rollback rehearsal](2026-12-12/knowledge-v2-paste-sections-rehearsal.md)


Phase 1 slice 1.5a adds [paste proposal staging](../prisma/migrations/20261219214000_knowledge_v2_paste_proposals/migration.sql). Companion 71 advertises paste capability version 2. A new lease receives the scoped search and comparison tools. It stages Add, Revise, Merge and Confirm with `propose_paste_change`. Link and Skip use the existing `link` and `complete_intake` receipts. A pure Skip can complete a whole paste with zero proposals. The lease records the revisions returned by full reads after a scoped search. SQL checks the expected heads, exact cite ranges and prepared reading levels before staging. Confirm preserves the current statement text. A Revise can carry an unresolved conflict for review. The [production rollback rehearsal](2026-12-12/knowledge-v2-paste-proposals-rehearsal.md) passed.

For 1.5b, read selected proposals from `studio_knowledge_paste_sections.outcomes` where `proposalVersion` is 1. Use each `proposalId` for idempotency. Validate all `input.baseVersions` and the target revisions again in the apply transaction. Recompare unversioned receipts. Move the proposal's current-head checks onto the v2 writer's authority at cutover. Resolve the saved level indexes to evidence IDs in order. Copy each `evidence[].citation` into its revision evidence payload. After the revision and evidence exist, call `studio_knowledge_record_paste_proposal_anchor` with the section key, receipt ID and citation index. It calls `studio_knowledge_record_quote_anchor` with the saved source hash and byte range. The legacy reader remains authoritative.

Phase 1 slice 1.5b adds [atomic apply and undo](../prisma/migrations/20261219215000_knowledge_v2_atomic_apply/migration.sql). `studio_knowledge_apply_proposal` applies one saved paste receipt. The receipt ID is the idempotency key, so a replay returns the stored result and adds no change. One transaction takes the `knowledge-tree` advisory lock, locks all targets in sorted order and compares every expected head, including both ends of a Merge or Link. A stale target returns `outcome: stale` with the current revisions and writes nothing. Add, Revise, Confirm, Merge and Link write one change set (`studio_knowledge_changes`) with effects that store the previous head, status and supersession. Every revision keeps the earlier revision, evidence set and quote anchors. `studio_knowledge_undo_change` restores the previous head and evidence as a new revision. It is itself a recorded change, and it refuses with `stale` when a later change moved a head. An equal-authority contradiction (`input.conflict`) stays pending while other receipts in the run apply. The owner resolves it later. `studio_knowledge_record_overview_stamp` fences a cascade: a stamp that names old child revisions or child generations returns `stale` and cannot replace a newer one. A reading-level check skips only a revision that repeats an earlier revision and carries that revision's whole evidence set (Confirm, Merge victim, Undo). The route is closed (KW002) until the reader gate flips, and the gate stays off until 1.6. [Rehearsal](2026-12-12/knowledge-v2-atomic-apply-rehearsal.md).

Legacy Statement write entry points after activation:

- Adapted to the v2 path: `studio_apply_knowledge_update`, `studio_undo_knowledge_update` and `studio_dismiss_knowledge_update` become dispatchers. A saved paste receipt goes to the v2 writer. A legacy update row is refused (KW001), except `create_topic`. `studio_knowledge_tree_command` (topic merge, subject placement) now moves Statements. `studio_knowledge_agent_proposal` and `studio_knowledge_paste_proposal` check heads in the active store. `studio_knowledge_read_v2` includes active Statement links.
- Blocked by the database writer barrier (KW001, triggers `studio_a_knowledge_writer_barrier` on insights, evidence, takeaway reading levels, takeaway links and insight entities): `studio_mutate_knowledge_insight` and `studio_review_knowledge_insight`, `studio_import_knowledge`, `studio_apply_knowledge_extraction_findings`, `studio_confirm_learn_owner_takeaway`, `studio_apply_prepared_update_levels`, the takeaway paths of `studio_queue_reading_levels`, `studio_regenerate_reading_levels`, `studio_change_reading_levels`, `studio_apply_reading_level_output`, `studio_apply_cascade_output`, `studio_advance_knowledge_cascade` and `studio_complete_job`, `studio_knowledge_update_command` auto-apply paths, and `studio_knowledge_link_update_entities`. Topic briefs and topic reading levels stay writable.

Phase 1 slice 1.6 adds [autonomy and route admission](../prisma/migrations/20261219216000_knowledge_v2_autonomy_admission/migration.sql). Learning mode per subject (default) and per source (override) is `auto` or `ask`; a missing setting means `auto`. `studio_knowledge_admit_proposal` resolves the mode (strictest source wins) and either applies through `studio_knowledge_apply_proposal` or stages the change pending with reason `ask_first`. Conflicts always stay pending. Owner and dismiss decisions on a conflict need an authorised decision-maker (`studio_set_knowledge_decision_maker`); paste or membership alone grants nothing. A teammate's Mac runs another member's unattended job only after that member's opt-in (`studio_set_knowledge_subscription_optin`). Offline or ineligible adapters leave the job queued; no paid provider runs unasked. `outlineAutoApply` is the reading-level policy and is not the learning mode. Entity and takeaway links are carried by `studio_knowledge_copy_baseline_links()` into `studio_knowledge_statement_entities` and `statement_links`; merge carries entity links and undo removes them; readers use the view `studio_knowledge_entity_links`. Phase 4 sources need an adapter for the closed update-row path. Overview regeneration must call `studio_knowledge_record_overview_stamp`. If `studio_knowledge_admit_saved_section` fails, it logs a WARNING and the receipt stays unapplied; call `studio_knowledge_admit_section` again.

Phase 1 slice 1.7b adds [active Statement readers and change notices](../prisma/migrations/20261219217000_knowledge_v2_active_readers/migration.sql). It copies the legacy unconfirmed classification and switches active readers to Statement heads. The shared reader keeps the database gate for recovery. The public audience has no access to the private Statement store. Topic briefs and reading levels keep their storage. Each paste run can create one notice with automatic or waiting changes. Existing synthesis jobs queue from stale or missing briefs and save a fenced child-revision stamp. [Reader and notice inventory](knowledge-base.md#statement-readers-and-change-notifications-slice-17b) · [Verification and rollback rehearsal](2026-12-12/knowledge-v2-active-readers-rehearsal.md)

Phase 1 slice 1.8 adds [AI subject outline](../prisma/migrations/20261219218000_knowledge_v2_subject_outline/migration.sql). It extends the existing setup proposal and stores the accepted topic IDs. Acceptance uses the Knowledge tree lock and the existing child-topic writer in one transaction. Each admitted Knowledge agent lease receives the subject instructions at claim. A setup job waits for the requesting account's eligible, compatible Mac. Companion 72 advertises the outline setup tool schema. Suggested sources still require their own authorization. [Verification and rollback rehearsal](2026-12-12/knowledge-v2-subject-outline-rehearsal.md)

Phase 1 slice 1.10 repairs the [acceptance blockers](2026-12-13/knowledge-v2-phase1-acceptance-run.md). The companion publishes a flat MCP object for `propose_paste_change` and keeps operation-specific validation. It validates each tool list before opening a run. It waits for the provider's final outcome before it sends a stored paste checkpoint to SQL. A missing required tool or a harness failure leaves the section available for retry. A completed comparison with a Skip reason still earns coverage. The subject's Learning mode form calls the existing 1.6 settings commands. This slice needs no migration. [Verification](2026-12-13/knowledge-v2-phase1-blocker-verification.md)

Phase 1 slice 1.11 fixes native CLI result parsing. A Codex configuration warning outside the turn can no longer block a valid Knowledge result. Fatal stream errors and missing outcomes fail the job before the companion saves a paste checkpoint. Studio Jobs shows a reason code, and the companion keeps a bounded trace with private fields removed. Companion 74 rechecks installed CLI versions with the production parser and a synthetic paste broker. This slice needs no migration. [Run 2 diagnosis](2026-12-13/knowledge-v2-phase1-acceptance-run-2.md#diagnosis)

### Cutover runbook (do not run without owner approval)

Rehearsal record: [documentation/2026-12-12/knowledge-v2-cutover-rehearsal.md](2026-12-12/knowledge-v2-cutover-rehearsal.md).

1. Decide the 20 open legacy update proposals: apply or dismiss them in the review inbox.
2. Confirm no queued or running `studio.knowledge%` jobs and no unsettled takeaway reading levels. The script checks this.
3. Rehearse: `psql -X -q -v ON_ERROR_STOP=1 -f scripts/knowledge-v2-cutover.sql` (ends with ROLLBACK).
4. Run: add `-v commit=1`. One transaction takes the writer barrier, copies the baseline and links, verifies counts, flips the gate and smoke-checks the reader and the legacy writer refusal.
5. Check: Statements equal legacy insights, anchors equal citations, gate on.
6. Rollback: `scripts/knowledge-v2-cutover-rollback.sql -v commit=1`. It works only while no native writes exist (no non-baseline change, no Statement without a legacy id). After a native write, fix forward.
7. Restart Companion 71 for new paste leases; the owner decides when.

## Map the stored records

Names below are in schema `studio` and have prefix `studio_knowledge_` unless specified. The reader implementation in `prisma/migrations/20261218510000_studio_knowledge_evidence_store/migration.sql:488` distinguishes two kinds of section.

| Existing table and key | Destination and rule |
|---|---|
| topics, including self-subject roots and old flat topics | Keep IDs, subject/parent relationships, names, order and versions. Preserve nullable legacy placement. Never infer a subject from a title. |
| briefs and reading_levels with target_kind = topic | Keep as topic/subject overviews. Save the original derivation state. A topic section is not a new factual statement. |
| insights, keyed by (location_id,id) | Seed one stable Statement per legacy insight with the same ID. Preserve topic, subject, status, source, authority, lens, valid_from, payload and superseded_by. Keep the existing approved/current/code-valid visibility predicate. Unplaced and pending data retain their existing visibility. |
| insights.statement, version; reading_levels with target_kind = takeaway | Seed one immutable StatementRevision for the actual saved version. Copy full text verbatim, structured levels including citation IDs, state and original version. Mark missing/stale levels as such. Generate later through an attributed revision. Never fabricate missing versions from the version counter. |
| superseded insights, updates, reviews, commands, cascade and audit records | Keep original IDs and history in place. Old revise and merge can both set superseded_by. Preserve this edge between Statements and show linked predecessors in history. Do not collapse distinct facts on that edge. Expose verifiable before/after snapshots with their original audit IDs. Keep uncertain historical versions unavailable. Future edits append to one stable Statement. |
| evidence, keyed by (location_id,id), with insight_id, source_id, excerpt_id, payload, authority | Keep citation ID and legacy lookup. Seed one StatementEvidence per original citation on its insight’s baseline revision. Freeze original payload, source identity, excerpt key, quote, locator and authority at capture. Preserve unknown relation as legacy/unspecified. |
| excerpts and subject_sources | Reuse immutable excerpt bytes, position, hash, meta, capture time, source name/locator and cursor. A Library reference excerpt and its Library record have distinct IDs. Copy mutable descriptors into the revision evidence snapshot. |
| source_units, source_unit_sidecars, studio_records, media links and transcription references | Keep their native source positions, source identity/version, and original access checks. Resolve the saved unit before certifying a position. Preserve original media and Library links. |
| takeaway_links, insight_entities and entities | Preserve endpoints by matching the original Location and insight ID. Keep secondary references distinct from the primary topic. |
| updates, agent_intakes, watches and studio_jobs | Preserve pending/staged proposals, expected versions, request IDs, job state and cursor. Validate old proposals against the mapped revision before apply. Keep terminal receipts replayable. |

The initial migration needs three new tables. The proposed physical names are `studio_knowledge_statements`, `studio_knowledge_statement_revisions` and `studio_knowledge_statement_evidence`. Add subsequent source-import or change tables in their owning slices.

- Give **every new table** a required `location_id text REFERENCES public."Location"(id)`. Use composite primary or unique keys beginning with Location. Enable RLS. Restrict access to existing authorized server paths.
- On Statement, reference topics with (location_id, topic_id) and (location_id, topic_id, subject_id). The first constraint still applies to flat legacy topics. Enforce subject membership and valid placement for new accepted statements. Scope the successor FK by Location.
- On Revision, reference Statement by (location_id, statement_id). Make (location_id, statement_id, revision_no) unique. Point Statement’s head to that same triple with a deferred FK. Store the actor, reason, original status and derivation state. Synthetic baseline reason is “legacy snapshot”. Leave unknown original actor/time unknown.
- On StatementEvidence, reference Revision by the same triple. Reference excerpt and legacy evidence with separate composite FKs. Prevent pruning of referenced excerpts. Enforce unique (location_id, statement_id, revision_no, evidence_id). Check source/subject authority before sharing evidence. Never resolve a nullable subject as a wildcard.
- Snapshot evidence links are append-only for each committed revision. Confirm or undo can append a revision with identical full text. Preserve old evidence sets. Enforce immutability in SQL and restrict mutation grants. Apply the same Location keys, subject checks and RLS to future submission/unit/checkpoint/change tables.

## Backfill outline

The following SQL shows the baseline projection after additive DDL. It omits generated IDs, snapshot metadata and validation expressions for readability. Implement those fields before cutover. Use a single database snapshot and one transaction for the final copy. Retain the source tables after cutover.

```sql
SET LOCAL search_path = studio, pg_catalog;
INSERT INTO studio_knowledge_statements
  (location_id,id,subject_id,topic_id,status,superseded_by,head_revision)
SELECT location_id,id,subject_id,topic_id,status,superseded_by,version
FROM studio_knowledge_insights;

INSERT INTO studio_knowledge_statement_revisions
  (location_id,statement_id,revision_no,full_text,levels,level_state,reason)
SELECT i.location_id,i.id,i.version,i.statement,l.levels,l.state,'legacy snapshot'
FROM studio_knowledge_insights i
LEFT JOIN studio_knowledge_reading_levels l
  ON (l.location_id,l.target_id)=(i.location_id,i.id)
 AND l.target_kind='takeaway';

INSERT INTO studio_knowledge_statement_evidence
  (location_id,statement_id,revision_no,evidence_id,source_id,excerpt_id,payload)
SELECT e.location_id,e.insight_id,i.version,e.id,e.source_id,e.excerpt_id,e.payload
FROM studio_knowledge_evidence e
JOIN studio_knowledge_insights i
  ON (i.location_id,i.id)=(e.location_id,e.insight_id);
SET CONSTRAINTS ALL IMMEDIATE;
```

Reject conflicting preexisting destination rows. For an interrupted transaction, PostgreSQL discards the whole copy. For a committed retry, check the migration ledger and parity before skipping. Never ignore a conflict on an anchor or head. Use a new forward migration for corrections.

## Preserve positions

Keep original quote text, source version, access class, saved excerpt, raw position JSON and citation payload independently. Legacy keys can include transcript time, slide region, thread/message, commit/file/lines, part ID, or Library record. Preserve exact units and offsets. Keep the historical citation renderer addressable by the original evidence ID.

For new text anchors, store immutable unit ID and half-open UTF-8 byte range. Compare the selected bytes with the quoted bytes. Validate native bounds against that same source version. Test Unicode, repeated quotes, CRLF, repeated timestamps and changed upstream text. For an old character offset, use its documented convention on the original text to derive bytes. Retain the old coordinates. If offsets are absent, derive a range only from an unambiguous exact match in a pinned unit.

A saved Library excerpt can contain only the cited passage or the literal placeholder '(no quote)' (Store migration, line 161). Matching a quote against itself cannot verify a timestamp or a slide region. Mark missing, ambiguous or unverifiable coordinates **unverified**. Keep the saved link and original quote visible with that status. Exclude such anchors from new automatic acceptance. Never locate a historic quote in the latest mutable source. Test historical-only references against retention and Library deletion before cutover.

## Read-only reconciliation

Run both baseline queries before and after the rehearsal, in the same consistent snapshot as the copy when comparing. Run the destination queries after the copy and before admitting new writes. Counts and schema facts may be recorded. Never export IDs, source text or credentials.

```sql
SELECT 'topics' AS metric,count(*) FROM studio.studio_knowledge_topics
UNION ALL SELECT 'briefs',count(*) FROM studio.studio_knowledge_briefs
UNION ALL SELECT 'takeaway levels',count(*) FROM studio.studio_knowledge_reading_levels WHERE target_kind='takeaway'
UNION ALL SELECT 'citations',count(*) FROM studio.studio_knowledge_evidence
UNION ALL SELECT 'no excerpt',count(*) FROM studio.studio_knowledge_evidence WHERE excerpt_id IS NULL
UNION ALL SELECT 'excerpts',count(*) FROM studio.studio_knowledge_excerpts
UNION ALL SELECT 'sources',count(*) FROM studio.studio_knowledge_subject_sources
UNION ALL SELECT 'successors',count(*) FROM studio.studio_knowledge_insights WHERE superseded_by IS NOT NULL
UNION ALL SELECT 'unplaced',count(*) FROM studio.studio_knowledge_insights WHERE topic_id IS NULL;
SELECT status,count(*) FROM studio.studio_knowledge_insights GROUP BY status;

SELECT status,count(*) FROM studio.studio_knowledge_statements GROUP BY status;
SELECT 'statements' AS metric,count(*) FROM studio.studio_knowledge_statements
UNION ALL SELECT 'baseline revisions',count(*) FROM studio.studio_knowledge_statement_revisions
UNION ALL SELECT 'baseline links',count(*) FROM studio.studio_knowledge_statement_evidence;
```

Expected at the cutover barrier: one Statement and one revision for each insight in every status, one link for each citation, and unchanged legacy counts. A global count can hide swapped Location records. Run these differences too. Each must return zero.

```sql
SELECT count(*) AS missing_or_changed_heads
FROM studio.studio_knowledge_insights i
LEFT JOIN studio.studio_knowledge_statements s ON (s.location_id,s.id)=(i.location_id,i.id)
LEFT JOIN studio.studio_knowledge_statement_revisions r
  ON (r.location_id,r.statement_id,r.revision_no)=(s.location_id,s.id,s.head_revision)
LEFT JOIN studio.studio_knowledge_reading_levels l
  ON (l.location_id,l.target_id)=(i.location_id,i.id) AND l.target_kind='takeaway'
WHERE r.statement_id IS NULL OR
 (s.status,s.subject_id,s.topic_id,s.superseded_by,r.revision_no,r.full_text,r.levels,r.level_state)
 IS DISTINCT FROM
 (i.status,i.subject_id,i.topic_id,i.superseded_by,i.version,i.statement,l.levels,l.state);

SELECT count(*) AS missing_or_changed_anchors
FROM studio.studio_knowledge_evidence e
JOIN studio.studio_knowledge_insights i ON (i.location_id,i.id)=(e.location_id,e.insight_id)
LEFT JOIN studio.studio_knowledge_statement_evidence a
 ON (a.location_id,a.evidence_id,a.statement_id,a.revision_no)=(e.location_id,e.id,i.id,i.version)
WHERE a.evidence_id IS NULL OR
 (a.source_id,a.excerpt_id,a.payload) IS DISTINCT FROM (e.source_id,e.excerpt_id,e.payload);
```

Also run the existing aggregate audit in `scripts/audit/knowledge-evidence-store.sql`. Compare counts of verified and unverified anchors by locator type. Confirm their sum equals the citation count. In disposable fixtures, resolve the same IDs through the authorized reader before and after. Compare full text, reading levels, evidence targets and visibility for current, superseded, unplaced and rejected cases.

## Rehearsal and transition

1. Build forward-only, transaction-compatible migration files. Never edit a deployed migration. Keep transaction wrappers outside the migration files. Test the complete migration chain on a disposable database first.
2. Arrange an authorized production rollback rehearsal with the release operator. Before that authorization, use production SELECTs only. Measure table sizes, locks, copy time, WAL and disk headroom before approving a write window. Use lock and statement timeouts. Avoid nontransactional operations, external jobs, provider calls and sequence consumption.
3. Use one direct psql connection and an existing protected libpq service or equivalent private credentials. Disable echo and startup scripts. Set shell pipefail. Use `psql -X -q -v ON_ERROR_STOP=1 -f /tmp/knowledge-rehearsal.sql 2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'`. Suppress row-level error detail with psql terse verbosity. Capture only reviewed aggregate outputs.
4. In that wrapper issue BEGIN, set local timeouts, acquire the same writer barrier as cutover, run baseline counts, include the exact pending files with psql's include command, then run all assertions. Finish with ROLLBACK. On any failure disconnect without committing. Verify baseline counts, migration ledger and schema are unchanged from a fresh connection. Do not use a deploy command for this rehearsal.
5. Ship additive storage and cutover-capable readers/commands behind a server-side switch. During transition keep old writes authoritative and run shadow reads only against a consistent rehearsal snapshot. Include manual edits, Keep/undo, imports, background cascades and companion completion in the writer inventory.
6. At cutover, briefly gate those writers, drain in-flight transactions and fence old worker completions. Enforce the barrier in the database on all source tables used by the copy. Use a bounded lock timeout. Copy, validate and switch the database command/reader dispatch in one transaction. Keep reads available on the old snapshot until commit. If the measured pause exceeds the agreed window, stop and redesign for online change capture before rollout.
7. Resume through the new authority only. Legacy versioned command inputs must resolve to the original ID and version or request a fresh comparison. Ensure every consumer, including direct SQL readers, sees current v2 state before enabling new writes. Refresh derived indexes asynchronously. If parity fails before commit, roll back. After accepted v2 writes, preserve them, pause writes if necessary, and repair forward. Switching back to a stale legacy writer would lose subsequent changes.
