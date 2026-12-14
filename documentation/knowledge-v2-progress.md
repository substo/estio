# Knowledge v2 — progress tracker

Source of truth for the Knowledge v2 build. Scope: [knowledge-v2-architecture.md](knowledge-v2-architecture.md).

The main orchestrator thread owns this file. Update it after every slice merges, deploys or fails.

## How to update

- Status values: `todo`, `doing`, `blocked`, `done`, `dropped`.
- A row is `done` only with: commit SHA, served build id (if deployed), and how it was verified.
- Record owner decisions in the decision log, with the date.
- Do not delete rows. Mark them `dropped` with the reason.

## Model and thread policy

**Current policy from 2026-12-13.** Astra 6.3 coordinates directly. Use Sol 6.2 for implementation, with low effort for routine work and medium for coupled changes. Pause Claude for two days. Use Astra 6.3 low or medium as a delegate only if comparable work shows a lower total cost. T3 lists Luna and Sol 6.2, but no Sol 6.3. Keep one development agent. Count retries, review and rework when assessing savings. Do not start a parallel trial on the owner's allowance.

The original staffing table and provider fallback below apply only where consistent with this policy and the Phase 2 execution decision.

| Tier | Role | Model | When |
|---|---|---|---|
| 1 | Main orchestrator (owner contact, tracker, phase gates) | Claude Opus 5.5, effort medium | Always |
| 2 | Phase sub-orchestrator (phase spec, slice split, diff review, integration, single deployer) | Codex `gpt-6.2-astra`, reasoningEffort high | One per active phase |
| 2 (fallback) | Same | Claude Opus 5.5, effort high | Codex limit reached |
| 3 | Backend, data model, migrations, agent harness, companion, router | Codex `gpt-6.2-sol`, reasoningEffort medium | Default implementer for hard code |
| 3 | UI, docs, tests, small server changes | Claude Sonnet 5.5, effort medium | Default implementer for UI and small slices |
| 4 | Read-only checks: DB reads, log reading, live smoke checks | Claude Haiku 5.5, effort low | Verification and evidence gathering |

Rules:
- Use the cheapest tier that can do the slice well. Escalate one tier after one failed attempt.
- At a usage limit, switch to the other provider at the same tier. Record the switch below.
- One deployer per batch. Other agents stand down during a deploy.
- **One sub-agent at a time (owner, 2026-12-12).** Run delegated tasks strictly in sequence, never in parallel, so a usage limit stops at most one task. A Tier 2 sub-orchestrator may run at most one child at a time and waits for it before it starts the next.

## Phase 0 — Baseline and gap analysis

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 0.1 | Commit this tracker and the architecture doc into `documentation/` | done | Tier 1 | 44ae5b69, fast-forwarded into `release/studio-go-live`; docs only, no deploy. AGENTS.md now points Knowledge work at v2 |
| 0.2 | Gap analysis: map every v2 section (§3–§15) to current code; mark reuse / extend / replace; write `documentation/knowledge-v2-gap-analysis.md` | done | Tier 2 | 0be5c008, [gap analysis](knowledge-v2-gap-analysis.md) and [Phase 1 slices](knowledge-v2-phase1-plan.md). Checked subsection coverage and repository evidence. Docs only. |
| 0.3 | Data migration plan: current sections/excerpts/topics → Statement + StatementRevision + Evidence; forward-only, no data loss | done | Tier 2 | 0be5c008, [migration plan](knowledge-v2-migration-plan.md). Checked source fields and composite keys against migrations. Production counts and rehearsal pending implementation. Docs only. |
| 0.4 | Owner questions (§20): ask the three most consequential first — background subscription permission, private code quotes in SaaS, team-member authority | done | Tier 1 | Answered 2026-12-12; see decision log. Other §20 questions use the recommended defaults until the owner says otherwise |
| 0.5 | Build the Phase 1 evaluation set (§17): 10-fact Estio description + same / paraphrase / +2 new / correction / conflict | done | Tier 3 Sonnet | b63200e5, merged d8f52ab9. `lib/studio/knowledge-eval/phase1-eval.fixture.json` + validator test (4/4 pass, `npx tsx --test lib/studio/knowledge-eval/phase1-eval.test.ts`); README `documentation/knowledge-v2-eval/README.md`. Adds scoring labels `conflict`, `unaffected` |
| 0.6 | UI target: Form — copy the prototype and screenshots into `documentation/knowledge-v2-ui/form/` with a README | done | Tier 1 | Owner decision relayed from thread ee20f7cf (owner message 19:42Z, verified). Prototype scanned for private data before commit. Orbit and Clear not kept |

## Carry-over from the previous thread (release b6d582c2, build `7HCwd3p02Q0IHJGA2c8Em`)

| # | Item | Status | Evidence |
|---|---|---|---|
| C.1 | Verify companion claim/heartbeat latency p50/p95 before vs after 4aee45cd | done | 2026-12-13 acceptance run (companion 71): first claim p50 1.774 s / p95 11.096 s; heartbeat gaps p50 12.335 s / p95 30.236 s. No pre-4aee45cd baseline with comparable load |
| C.2 | Long "Redo slides only" on Library record efdcb2eb-8ed5-4789-b390-00b41a6d0c91 with no `job_lease_lost` | todo | 2026-12-12 check: no run after the deploy. Pre-deploy job 06a38eb6 had 2× worker_lease_expired, succeeded on attempt 3. Rerun after companion restart |
| C.3 | CLI self-test admission works for new versions (incl. Claude 2.1.341) | done | 2026-12-12 after companion restart: CLI self-test admission ran 13:37Z; codex 0.177.3 and claude 2.1.346 admitted (installed versions); device report lists both ([note](2026-12-12/knowledge-v2-cutover-run.md)) |
| C.4 | Blocked Knowledge imports resume automatically | todo | 2026-12-12 check: imports 7d4877c1 and eec21e4f resumed before the deploy; nothing blocked now, so the post-deploy path is unexercised |
| C.5 | In-place review (Prev/Next, rail highlight, full-width diff) and clickable notifications, signed in | todo | Needs the owner signed in: /studio/knowledge → subject page (Prev/Next, rail, full-width diff) → open a notification from the header |
| C.6 | Unpushed commit 1a6a4594 (idle-wait log flush) on `feature/self-hosted-fonts-deploy-idle`: merge to release or drop | done | Cherry-pick 85689887 fast-forwarded into release; `python3 scripts/deploy-wait-quiet.test.py` 5/5 pass; original branch pushed. Not deployed (deploy script only; ships with next deploy) |
| C.7 | Remove legacy import stages kept by a06985e9, after live acceptance | todo | |
| C.8 | Retire clean, idle worktrees under `~/.t3/worktrees/Estio` (closeout procedure) | blocked | 2026-12-12: closeout registry re-registered for 13 v2 worktrees; `.next` cleared on 7 (+27.4 GiB, free 10.7 → 39.0 GB). Checkouts not retired: T3 keeps sub-agent threads bound to their checkouts, and closeout refuses bound checkouts; needs binding release. Older ~40 unregistered worktrees untouched. 2026-12-13 one-time owner exception for two unregistered compiler caches only. Verified both idle and clean. Release contains b6d582c2 directly and 1a6a4594 as 85689887 (matching patch IDs). Cleared only `.next/cache` in `companion-recovery` and `feature-self-hosted-fonts-deploy-idle`. Both build IDs survived. Free space rose from 23.4 to 31.7 GiB. Registry audit records 1fe3d6e0 and 195d83aa. No worktrees retired. |

## Phase 1 — Prove the learning loop (release gate)

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 1.1 | Statement, StatementRevision, StatementEvidence records (§3.2) with Location constraints | done | Sol | Slices 1.1a then 1.1b per [phase 1 plan](knowledge-v2-phase1-plan.md). **1.1a done** 78d49601: migration `20261219204000_knowledge_v2_statements` (inactive tables); prod rollback rehearsal passed ([record](2026-12-12/knowledge-v2-statement-history-rehearsal.md)); SQL suites + 27 tsx tests + build pass; not deployed. **1.1b done** c2fc4133: migration `20261219205000_knowledge_v2_baseline_reader`; v2 reader gate off. Prod rollback rehearsal: 308 takeaways → 308 Statements/revisions; 347/347 citations kept (25 verified, 322 unverified positions); 1,320 reader comparisons match ([record](2026-12-12/knowledge-v2-baseline-reader-rehearsal.md)). SQL suites, parity, 30 tests, focused typecheck, build pass. Not deployed. Note: repo-wide `tsc` has 360 pre-existing errors in unchanged code |
| 1.2 | Three reading levels per revision; bullet-format validator (§3.3) | done | Sol → Sonnet | e9d7550c (merge 74b0f6fa): migration `20261219210000_knowledge_v2_revision_reading_levels` (deferred trigger validates headline, labelled bullets and cited spans together; citations owned by same Location/Statement/revision; 308 baseline revisions untouched). Kept all of Sol's partial diff. Prod rollback re-applied 1.1a+1.1b+1.2 cleanly ([note](2026-12-12/knowledge-v2-revision-reading-levels-rehearsal.md)); 23 tsx tests, both SQL suites, focused typecheck, full build pass. Not deployed. Process note: pushed before the build finished; build passed afterwards |
| 1.3 | Server-verified exact quotes and positions (§3.4) | done | Sol → Sonnet | 6e3bca5e: migration `20261219211000_knowledge_v2_quote_anchors`; tests in `studio/tests/knowledge-quote-anchor-assertions.sql`. Rehearsal: quote anchors 25 → 347/347 verified (all 322 legacy quotes occur exactly once; 289 are whole-excerpt matches, so `native_position_verified` stays false for them) ([note](2026-12-12/knowledge-v2-quote-anchors-rehearsal.md)). SQL suites, 13 tsx tests, typecheck, build pass before push. **Deployed in batch 1**, build `KDY7qoCwCz4_u21zpQkYI` (served = BUILD_ID, checked by Tier 1) |
| 1.4 | Pasted text as an import, stored first, processed by section (up to 5 MB) (§6.5) | done | Sol | **1.4a done** d8f3a444: migration `20261219212000_knowledge_v2_paste_submissions`; complete text committed before the submission ID returns; 5,000,000 bytes accepted, 5,000,001 rejected, exact byte replay; intake route + middleware body limit 30,001,024 bytes (JSON escaping), server actions and Caddy unchanged. SQL suites, 53 tests, typecheck, build pass before push; prod rollback rehearsal clean ([note](2026-12-12/knowledge-v2-paste-submission-rehearsal.md)). Not deployed. Signed-in browser check open. Ran in r1 (owner resumed it twice after Codex provider errors; duplicate r2 cancelled). **1.4b done** d6565e89: migration `20261219213000_knowledge_v2_paste_sections` (bounded windows, persistent checkpoints, one receipt per outcome, lease-fenced resume); 3 SQL suites, 254 tests, typecheck, build pass; rehearsal clean ([note](2026-12-12/knowledge-v2-paste-sections-rehearsal.md)). **Batch 2 deployed**, build `zch7Tq58wdi17n8ROxxQw` (served = BUILD_ID, checked by Tier 1); ledger 219; Caddyfile has no body cap. Companion restart needed to load paste capability |
| 1.5 | Six operations add/revise/merge/link/confirm/skip with expected-revision check (§6.3, §6.4) | done | Sol → Sonnet | **1.5a done** 0167c998: migration `20261219214000_knowledge_v2_paste_proposals` stages all six from stored pastes; SQL enforces scoped reads, expected revisions, exact citations; Confirm keeps text; pure Skip completes with full coverage. 16 SQL suite scripts, 40 tests, typecheck, build pass; rehearsal clean ([note](2026-12-12/knowledge-v2-paste-proposals-rehearsal.md)). Not deployed. New paste leases require Companion 71. 1.5b: Sol run kv2-p1-1.5b-r1 failed at the Codex usage limit after 13 s (no changes); **1.5b done** ee350a31 (Sonnet): migration `20261219215000_knowledge_v2_atomic_apply`; one change set per receipt, all expected heads rechecked, fenced cascade, undo keeps history and evidence, conflicts pend while unrelated changes apply; legacy writers adapted or trigger-blocked (KW001) once the gate is on (list in migration plan). Real two-session race test: one winner, one stale. All Studio SQL suites + build pass; rehearsal clean ([note](2026-12-12/knowledge-v2-atomic-apply-rehearsal.md)). Not deployed. Open: entity and takeaway links are not carried for native Statements — 1.6 must resolve before cutover |
| 1.6 | Automatic (default) and Ask-first modes; server applies the policy (§8.1) | done | Sol → Sonnet | 642e6eed (Sonnet): migration `20261219216000_knowledge_v2_autonomy_admission`; missing setting = Automatic, Ask first and conflicts pend, strictest source wins; route admission contract v21 (subscriptions/local first, offline → wait, no paid fallback, teammate Mac only after opt-in, decision-makers decide conflicts). Baseline copy now carries entity links (10 in prod; 0 takeaway links). Cutover script `scripts/knowledge-v2-cutover.sql` + rollback, rehearsed on prod with rollback: 308 Statements, 347 citations, 347 verified anchors, 10 entity links ([note](2026-12-12/knowledge-v2-cutover-rehearsal.md)). All suites + build pass. **Batch 3 deployed** (1.5a, 1.5b, 1.6), build `VeiHDPiv-nCBUc-YFE7_e` (served = BUILD_ID, checked by Tier 1); first attempt stopped at the server install step by a 30-min background limit before any migration, re-run succeeded. Gate OFF. Disk 9.2 GiB free during deploy |
| 1.7 | Simple review and undo on the subject page (in-place, not an inbox) | done | Sonnet → Sol | **1.7a done** 02b2955f: in-place v2 Keep/Skip/Undo with diff, quotes, Prev/Next (`[` `]`), every outcome state handled, server-side "Out of date"; notification target `studio_knowledge_change`; 27 tests, SQL suite, typecheck, build pass; not deployed, no browser check. Gaps found: subject outline still reads `studio_knowledge_insights` (frozen after cutover); no producer sends change notifications; Keep does not start brief regeneration. **1.7b done** eb730ae9: migration `20261219217000_knowledge_v2_active_readers`; outlines, search, Ask AI, Library findings, research, briefs, counts and MCP read Statement heads; one `studio_knowledge_change` notice per qualifying paste run (none for Confirm/Skip-only); Keep/apply/undo feed the synthesis queue, stale overview saves rejected (full cascade stays 2.3). 15 SQL suites, 62 tests, typecheck, build pass; rehearsal clean ([note](2026-12-12/knowledge-v2-active-readers-rehearsal.md)). Not deployed |
| 1.8 | Basic AI-generated topic structure for a new subject | done | Sol | ff239355: migration `20261219218000_knowledge_v2_subject_outline`; setup saves goal, lenses and AI outline, one idempotent acceptance, next run gets instructions, suggested sources stay unregistered. 15 SQL suites, 66 tests, typecheck, build pass; rehearsal clean ([note](2026-12-12/knowledge-v2-subject-outline-rehearsal.md)). **Batch 4 deploy failed** (exit 143: lease client timed out stopping a `git ls-remote` probe during blue-slot upload; before migration/cutover; prod unchanged on `VeiHDPiv-nCBUc-YFE7_e`). Retry kv2-batch4-deploy-r2 failed the same way (2 more attempts, stopped, no loop). Root cause: `stop_probe()` in `scripts/deploy-lease-client.py` raises an uncaught `subprocess.TimeoutExpired` from `probe.communicate(timeout=1)` after killing a slow `git ls-remote` probe on a busy Mac; `main()` then SIGTERMs the deploy. Lease released, checkout clean. Lease-client fix d5ed27f7 (non-raising `stop_probe`, temp-file probe output) + 632d0784 (SSH multiplexing allowed again; disabling it made probes exceed 10 s under build load); 15 lease-client + 11 server-guard tests pass. Further attempts: SSH drop during upload (r2), harness 10-min limit at migrate step (r3; ledger then checked clean). **Batch 4 deployed** (r4), build `wyJdybgs5Ds2noLIhSTc5` (served = BUILD_ID, checked by Tier 1); both migrations finished; gate ON; 308 Statement heads. Companion restarted 22:37 local (PID 70154), config 13 applied |
| 1.7c | Form UI: design tokens, subject page and in-place review in the app shell (`documentation/knowledge-v2-ui/form/`) | done | Sonnet | eaabca1c: `--form-*` tokens scoped to `.knowledge-form` (light/dark, radii, type, spacing, motion; system fonts; reduced motion), Form subject header/tabs/outline/statements, Form review bar with Before/After, evidence card, K/S/`[` `]`/arrows, confirmed Undo; Edit and Discuss omitted (no v2 command). 28 + 5 tests, focused typecheck, build pass; fixture screenshots in `2026-12-12/knowledge-form-1.7c/` (no seeded DB). Not deployed. Five conflicts recorded below |
| 1.7d | Form UI: Knowledge home (search, subject cards, Latest changes) and subject artwork (generated shape from the subject name) | done | Sonnet | f18b39df: deterministic inline-SVG artwork from subject id (4 families, contrast-tested over 360 hues light/dark, reduced motion); Form home (Add subject, `/` search, cards, Latest changes opening changes in place, empty state); real headline + topic in review. 35 + 14 tests, SQL suite, build pass; screenshots `2026-12-13/knowledge-form-1.7d/`. **Batch 5 deployed** (1.7c + 1.7d), build `_aS-GMXGVtrNtz6bSPgSw` (served = BUILD_ID, checked by Tier 1); gate ON; 308 heads |
| 1.10 | Fix acceptance blockers: valid MCP schema for `propose_change` (root object), fail jobs loudly when a required agent tool is unavailable, subject-level Ask-first control; deploy batch 6; restart companion | done | Sol → Sonnet | 053872cd (Sol): every served tool passes the MCP SDK validator (regression test failed on old code); paste coverage saved only after a successful agent outcome, tool/harness errors visible in Studio Jobs, pure Skip still succeeds; Automatic/Ask first per subject in Knowledge settings. 16 SQL suites, 311 tests, local e2e applied 10 facts with 10 anchors ([note](2026-12-13/knowledge-v2-phase1-blocker-verification.md)). First deploy blocked by disk; Sonnet cleared 3 `.next` dirs (+~11 GiB) and finished. **Batch 6 deployed**, build `8DL01plGndjBGAGFPfOTL` (served = BUILD_ID, checked by Tier 1); gate ON; 308 heads. Companion restarted (PID 13587, studio-companion-73); paste tool list includes `propose_paste_change` |
| 1.11 | Fix CLI event parsing: non-fatal pre-turn warnings, keep the failing event stream in the trace, specific failure reasons, CLI self-test runs the real parser; deploy batch 7; restart companion | done | Sol → Sonnet | 24667f12 (Sol): pre-turn warnings non-fatal, failing event stream kept in the trace, specific failure reasons, CLI self-test runs the real parser (regression fixture fails on old code); 274 tests + 16 SQL suites. First deploy blocked by disk; Sonnet (kv2-p1-1.11-r2) cleared `.next` in 1.7a/1.7d worktrees (+~8 GB, checkouts kept), full build passed, ff-pushed release to `24667f12`. **Batch 7 deployed**, build `hZc3BLATO9emHTKlBPnjX` (served = BUILD_ID); gate ON; 308 heads. Companion restarted (PID 34711); `knowledge_cli_check` admitted codex 0.177.3 and claude 2.1.346 |
| 1.12 | Fix run 3 quality failures: one independently changeable fact per Statement; Confirm (not Skip) for paraphrased support; Location owners hold decision-maker authority by default so owner pastes revise automatically and owners can decide reviews; lower-authority contradicting claims go to Review as conflicts; deliver quiet-hours-deferred notices; gate: full fixture sequence end-to-end on the real companion CLIs locally; deploy batch 8 | done | Sol → Sonnet | r1 asked for relay authorization (no work); r2 hit the Codex usage limit (no work); r3 Sonnet medium: 59418892. Add/revise/merge carry `independentClaims` (>1 refused with a split message); `read_source_chunk` returns `sameAsEarlierPaste` + `pastedBy` (identical bytes Skip, paraphrase Confirms); migration `20261219219000` makes a Location owner a decision-maker by default; conflict Revise waits in Review while the rest is learned; deploy now installs the `*/5` studio-schedules cron (`install-cron.sh --studio-schedules-only`), which delivered deferred notices were missing. 39 unit tests, PG17 chain, build pass. Local end-to-end steps 1–9 on the real companion CLIs: Claude 28/28 twice, Codex 28/28 once ([note](2026-12-13/knowledge-v2-phase1-1.12-verification.md)). **Batch 8 deployed**, build `XshxEFGFptIXWX6htfyP0` (served = BUILD_ID); gate ON; 316 heads. Companion restarted (PID 24386); CLI check admitted codex 0.177.3 and claude 2.1.346 |
| 1.9 | Owner acceptance test (§16 Phase 1) passes: no duplicates, correct changes, working citations, recoverable history | done | Tier 1 + owner | Sent to owner 2026-12-13: [acceptance test](knowledge-v2-phase1-acceptance.md) on build `_aS-GMXGVtrNtz6bSPgSw`. Owner delegated the run to an agent (Codex gpt-6.2-sol low, task kv2-p1-1.9-accept-r1) on a new subject `Knowledge v2 acceptance test`, via the same server commands as the UI. **Run 1 FAILED** (a3e856f6, [report](2026-12-13/knowledge-v2-phase1-acceptance-run.md)): setup passed; all 7 paste jobs completed but saved 0 Statements/changes/citations/notifications — the companion's MCP validator rejected `propose_change` (root `anyOf`, needs root `type: object`), and jobs still ended as success. Settings page lacks a subject-level Ask-first control. 0 cross-Location results, 0 paid calls. Fixed in 1.10. **Run 2 FAILED** (28c7aace, [report](2026-12-13/knowledge-v2-phase1-acceptance-run-2.md)): setup + all pastes ended `knowledge_comparison_failed`; Codex CLI 0.177.3 emits a startup config warning as `item.completed` type `error` before `turn.started`, and the parser in `lib/studio/companion/providers.ts` rejects the run as `invalid_provider_result` despite `turn.completed`. CLI self-test admission did not catch it. 0 paid calls, 0 cross-Location, 0 success-without-coverage; first claim p50 1.977 s / p95 2.509 s. Fix delegated as 1.11. Run 3 started on build `hZc3BLATO9emHTKlBPnjX` (task kv2-p1-1.9-accept-r3, Sol low) **Run 3 FAILED** on batch 7 ([report](2026-12-13/knowledge-v2-phase1-acceptance-run-3.md)). All eight jobs succeeded. The base and two new facts were grouped into fewer Statements than the fixture requires. The paraphrase saved no confirmations. The memory correction went to Review, and the forum claim did not. Ask-first passed. Zero paid calls, cross-Location results or successful jobs without coverage. First claim p50 0.616 s / p95 1.696 s. Fixed in 1.12. Run 4 started on build `XshxEFGFptIXWX6htfyP0` (task kv2-p1-1.9-accept-r4). **Run 4 PASSED** (19fd1d41, [report](2026-12-13/knowledge-v2-phase1-acceptance-run-4.md), Sol low) on batch 8: steps 1–9 pass — 10 distinct Statements, identical paste Skip, 10 Confirms, 12 after two new facts, 16 GB → Undo 8 GB → replay 16 GB, forum conflict in Review + 13, owner Skip, Ask first waits; 6 notices delivered with subject links; 59 anchors / 131 citation refs verified; 0 paid, 0 cross-Location, 0 success-without-coverage; first claim p50 1.457 s / p95 2.611 s. Step 10 (signed-in mobile/dark, clicks, keyboard) stays the owner's check under C.5. **Phase 1 gate passed; Phase 2 started.** |

## Phase 2 — Read and ask

Plan: [knowledge-v2-phase2-plan.md](knowledge-v2-phase2-plan.md) (8c1dcbd2, Astra high): 22 slices in batches A–F. Execution (owner, 2026-12-13): one sub-agent task per batch (several slices each), each pushes to release without deploying. Build the whole phase (A–F), then deploy once, run the production acceptance test (2.10), and fix every failure in one round. No mandatory local real-CLI end-to-end gate (unit/SQL tests + full build stay mandatory). One development sub-agent at a time; a deploy may run in the background in parallel. Scope unchanged.

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 2.1 | Hybrid retrieval: full-text + pgvector + reciprocal rank fusion (§5) | done | Sol | Batch A: 2.1a 4edaf748 scoped GIN lexical projection + write-through (prod rehearsal backfilled 56 heads, 0 mismatches); 2.1b 09670a49 grouped-phrasing eval, lexical recall@8 7/9, 24/31 unsupported candidate citations ([note](2026-12-13/knowledge-v2-phase2-batch-a.md)). 2.1c ba80eeaf (batch B): RRF hybrid shared reader, lexical-only path kept; eval with the real local model: lexical 7/9, vector 9/9, hybrid 9/9 recall@8 (held-out phrasing supported); unsupported candidate citations 51/60 because hybrid fills all 8 slots, so 2.5a must filter citations ([note](2026-12-13/knowledge-v2-phase2-batch-b.md)). [Run 3](2026-12-14/knowledge-v2-phase2-acceptance-run-3.md) on 80587a4b, build `SH0nFO-9GivECF1ouoWBL`, independently replayed hybrid retrieval. All six queries found the current duration in the top two. The saved Ask turns do not record ranks. [Disposable isolation](2026-12-14/knowledge-v2-phase2-isolation-recovery.md) at 63dafc5c found zero foreign results for two independent members. The scoped reader confirmed hybrid ranking. |
| 2.2 | Embeddings with model/version; background reindex (§5.2) | done | Sol | 2.2a ef578f67: inactive profiles/generations/passages/vectors/receipts/checkpoints, exact cosine; prod pgvector 0.8.0 in `public`, usable by the migration role; rehearsals rolled back clean. 2.2b b724ea5a: pinned `intfloat/multilingual-e5-small` (exact revision + SHA-256, MIT, ~0.5 GB weights) on the Mac; embedding route allows only `device_local_e5`. 2.2c 8fa1e1dc: bounded backfill, delta replay, fenced shadow promotion. Prod rehearsal of the 3 migrations rolled back clean (Codex). Routing suite 94/94 + PG17/pgvector SQL suites; build passed. [Release da9a59c1](2026-12-14/knowledge-v2-phase2-precision-release.md), build `ZCchNivUe53KUEhCnEzDr`, had 100 active vectors and companion 77 ready. [Disposable recovery](2026-12-14/knowledge-v2-phase2-isolation-recovery.md) at 63dafc5c restored 12/12 current vectors after encoder cancellation and simulated lease expiry. No duplicates or paid calls. |
| 2.3 | Complete update cascade with child-revision stamps; batch regeneration (§3.3) | done | Sol → Sonnet | Batch C (Sonnet, Codex limit): 2.3a 9ad5d2d1 marks every affected overview dirty (move/link homes, all ancestors); 2.3b 10e20568 45 s quiet window, coalesce by target, wait for children, publish only on current stamp. Migrations 225000–227000 rehearsed on prod and rolled back (4 s). Routing suite + PG17 SQL suites, build pass ([note](2026-12-13/knowledge-v2-phase2-batch-c.md)). [Run 3](2026-12-14/knowledge-v2-phase2-acceptance-run-3.md) on 80587a4b, build `SH0nFO-9GivECF1ouoWBL`, verified Loans → Services → subject in order. Reading room held generation 1. [Run 4](2026-12-14/knowledge-v2-phase2-acceptance-run-4.md) on da9a59c1, build `ZCchNivUe53KUEhCnEzDr`, verified current child stamps and precise citations after refresh. |
| 2.4 | Subject navigation and AI category chips | doing | Sonnet | 2.4a 20ee08b1 AI categories on revisions through Add/Revise/Merge/Undo, case-insensitive reuse, max 7 per subject; 2.4b da9c733d chips filter/clear, reading level in URL so Back restores topic/level/category/page, `useBackoffRefresh`. 41 screen tests. Group D replaced the fixed refresh loop and kept the category on All topics links. Verify signed-in mobile, dark mode and keyboard at 2.10. |
| 2.5 | Ask AI with citations and Known / Uncertain / Unknown (§5.4) | done | Sol | Group D pushed 689dce45. Scoped history, exact supporting quotes and current access checks. 86 focused and screen tests, changed production module types, PG17 routing suite and full build passed. The 12 grouped cases used preselected claims. [Run 2](2026-12-14/knowledge-v2-phase2-acceptance-run-2.md) distinguished disputed evidence. [Run 3](2026-12-14/knowledge-v2-phase2-acceptance-run-3.md) on 80587a4b, build `SH0nFO-9GivECF1ouoWBL`, verified six Known answers with exact citations, Uncertain for the missing fee and Unknown for uniforms. [Run 4](2026-12-14/knowledge-v2-phase2-acceptance-run-4.md) on da9a59c1, build `ZCchNivUe53KUEhCnEzDr`, verified both Discuss classifications. [Group D evidence](2026-12-13/knowledge-v2-phase2-batch-d.md). |
| 2.6 | Owner-authority statements from Ask AI (§9) | done | Sol | Group E pushed 95499c8e. Admission checks current rights, author, exact saved user passage, server time and expected revision. Run 3 on 80587a4b, build `SH0nFO-9GivECF1ouoWBL`, verified an attributed Add and correction. Neither negative control saved a decision. |
| 2.7 | Saved evidence viewer | doing | Sonnet → Sol | e412bb54 and deba8670 integrated at 689dce45. The ten pending migrations ran inside a rollback on production. All 420 snapshots matched the saved quotes. A new connection confirmed rollback. Run 3 verified one retained citation after permanent deletion. Signed-in viewer verification remains open. |
| 2.8 | Full review experience with Keep/Edit/Skip/Discuss with AI, keyboard, undo and auto-change history (§8.2) | doing | Sol | 95499c8e added attributed Edit (1,200 characters), scoped discussion, session drafts, Skip replay protection, History and version-checked Undo. 148 tests, PG17 routing, changed types and full build passed. A lock timeout rolled back. All 11 migrations passed on retry inside rollback. A new connection confirmed baseline. Signed-in C.5 remains open. [Evidence](2026-12-13/knowledge-v2-phase2-batch-e.md). |
| 2.9 | Source deletion preview, Turn off, Remove, Bin, Delete forever and privacy erasure (§3.5) | doing | Sol | Group F through 65c9df59 integrated at deccb648. See [checkpoints and test evidence](2026-12-13/knowledge-v2-phase2-batch-f.md) and [recovery runbook](knowledge-erasure-recovery.md). Integrated build, rollback rehearsal and push passed. Keep the journal off for this deployment. |
| 2.10 | Owner acceptance test (§16 Phase 2) | doing | Sol + Tier 1 + owner | [Run 3](2026-12-14/knowledge-v2-phase2-acceptance-run-3.md) at 3c33885b on blue 80587a4b, build `SH0nFO-9GivECF1ouoWBL`, companion 76. The correction, cascade, 6/6 phrasings and historical citation after permanent deletion passed. [Run 4](2026-12-14/knowledge-v2-phase2-acceptance-run-4.md) at f727e65a on green da9a59c1, build `ZCchNivUe53KUEhCnEzDr`, companion 77. All three focused checks passed. [Step 8](2026-12-14/knowledge-v2-phase2-isolation-recovery.md) passed on disposable data at 63dafc5c. Signed-in screens and a second authorized live Location remain open. The paired Mac stayed connected. No further deletion authorized. |
| 2.11 | Enable privacy erasure separately before public launch | todo | Tier 1 + owner | Follow the [recovery runbook](knowledge-erasure-recovery.md) in a separate approved change. Verify protection, activation, recovery and pending retention states before launch. This is outside the Phase 2 deployment. |

### Group F integration checks

- 3277f68e and 921cfcfb cover watches, Library and Bin. After two lock timeouts, 14 migrations passed rehearsal inside rollback. A fresh connection confirmed rollback. f0b86daa adds separate paste IDs. PG17 proved a worker checkpoint makes an older preview stale and deletion rejects a late checkpoint.
- efcc96ef and 03f34f86 cover logical database erasure. 50e5fd8b and 1dc338e4 add object verification and the recovery journal. A real dump of a synthetic database restored with zero marker copies in Studio. The storage endpoint was simulated.
- 486314d7 and 65c9df59 add owner confirmation, status, draft invalidation and scoped Mac cleanup. The disposable PG17 suite, 117 focused tests, 53 screen tests and a Chrome fixture passed. The repository type check reported 361 diagnostics outside changed files.
- [Integration](2026-12-13/knowledge-v2-phase2-integration.md) fast-forwarded release from 95499c8e to deccb648. All 19 migrations passed the production rollback rehearsal after lock contention. All 420 quotes matched. The full build, 301 focused tests and disposable routing and recovery suites passed. Keep erasure disabled. Preserve pending states for unverified stores, older sources without provenance, backup expiry and physical retention.
- The owner approved local E5 indexing on the paired Mac and a restart once the release succeeds and the companion is idle. Leave all other settings unchanged.

### Phase 2 acceptance fixes, 14 December

- Keep the gate open. All 16 jobs finished. Thirteen succeeded. The Location recorded no paid usage. A separate check confirmed that settings version 63 matched the original document and no jobs remained active.
- **2.3** No overview appeared for any of the four targets. Both eligible leaves stayed outside the scheduled batch. Check why older candidates stayed ahead and verify eventual progress without bypassing child dependencies.
- **2.5–2.6 and 2.8** The scoped hybrid replay ranked the correct fact first for all three phrasings. Only two answers returned Known. All seven accepted citations matched the exact quotes. The explicit decision, Discuss and the correction failed answer validation. Preserve the negative controls, authority checks and partial evidence rules.
- **2.7 and 2.9** Bin and Restore preserved the old citation. Run 2 left the notice intact for the correction. Run 3 completed the authorized deletion. Keep privacy erasure off.

[Fix batch 80587a4b](2026-12-14/knowledge-v2-phase2-acceptance-fixes.md) reached the release branch on 14 December. The cron read a single-column PostgreSQL result as an object. It now selects the named Location ID and rotates the five scheduled offers. Companion 76 stages a typed answer and checks claims against scoped reads. The exact rejected model payloads remain unknown.

The full build, 118 tests and disposable PG17 routing suite passed. The rollback rehearsal for 20261219239000 left the ledger at 244. The canonical checkout matched the remote tip and passed 27 focused checks. Closeout recovered 3,910,729,728 bytes from the finished test build. [Production release](2026-12-14/knowledge-v2-phase2-fix-release.md) switched to blue with build `SH0nFO-9GivECF1ouoWBL` at 80587a4b. Migration 20261219239000 passed. All 427 saved quotes matched. Companion 76 restarted idle and reported E5, synthesis and answer readiness. Nine of the first ten background text jobs succeeded. One had uncertain execution. A watch collection failed with a prior retry message. Run 3 used the existing Harbour Library fixture and settings version 64. Version 65 restored the exact original order.

### Phase 2 acceptance run 3, 14 December

[Run 1](2026-12-13/knowledge-v2-phase2-acceptance-run-1.md) stopped at routing. [Run 2](2026-12-14/knowledge-v2-phase2-acceptance-run-2.md) supplied the conflict, Skip, Bin and Restore checks. [Run 3](2026-12-14/knowledge-v2-phase2-acceptance-run-3.md) settled 24 jobs with zero paid reservations or cost. A separate read verified the original settings and zero active jobs.

- Loans, Services and the subject advanced to generation 2 in order. Reading room held generation 1. Three answers cited twelve days before correction and three cited sixteen days after it.
- Delete forever removed only the approved fictional lending notice. Its old quote, position, capture details and fingerprint survived. A fresh answer still cited sixteen days. No further permanent deletion is in scope. Privacy erasure remains off.
- In both subject generations, each reading room bullet repeated the three child citations. Verify support for each individual claim. Discuss returned the exact requested passage but classified the complete evidence as Uncertain. Distinguish evidence about a proposal from proof of an accepted fact. Preserve genuine partial and conflicting answers.

### Phase 2 evidence precision, 14 December

[Implementation and verification](2026-12-14/knowledge-v2-phase2-evidence-precision.md) at 4c1c501e reached release tip da9a59c1. Companion 77 and the server carry each inherited claim with its exact citations. The originating model still selects semantic support for direct claims. Discuss distinguishes questions about proposal evidence from questions about approved policy. Existing briefs need a normal refresh to use the new citation rules.

All 128 focused checks, disposable PG17 routing tests and the build passed. Migration 20261219240000 passed production rehearsal inside rollback. The canonical checkout passed 38 repeat checks. Removing the idle task build recovered 3,911,241,728 bytes. Preflight found the previous blue release 80587a4b, healthy companion 76, zero active jobs, and the original AI order at version 65. [Release da9a59c1](2026-12-14/knowledge-v2-phase2-precision-release.md) deployed on green with build `ZCchNivUe53KUEhCnEzDr`. All 431 saved quotes matched. Companion 77 reported Ask AI 2, synthesis 2 and E5 ready.

### Phase 2 acceptance run 4, 14 December

[Run 4](2026-12-14/knowledge-v2-phase2-acceptance-run-4.md) verified the production server commands and saved results on the existing Harbour Library subject.

- All five published bullets cited the correct Statement. The three reading room facts had separate citations. The brief omitted lending eligibility, so this run did not test that fact.
- Discuss returned Known for the exact proposal passage and Uncertain for approval. Neither answer created a decision. The star chart proposal remains pending for signed-in review.
- The historical twelve-day citation retained its quote and position. Its original showed as removed. Revision 2 still cited sixteen days. No further deletion occurred. Privacy erasure stayed off.
- All four Codex jobs succeeded without retries or paid use. The guarded restore replaced temporary version 66 with the original order at version 67. An independent check confirmed restoration and zero active jobs.
- Keep 2.10 open. Check the Loans highlight, full-width diff, notifications, keyboard, category filter, History and saved evidence while signed in. Repeat on a phone in dark mode.

### Phase 2 isolation and recovery, 14 December

[Step 8 evidence](2026-12-14/knowledge-v2-phase2-isolation-recovery.md) at 63dafc5c used disposable PostgreSQL 17 and the pinned offline E5 encoder. The application code at f727e65a matched deployed release da9a59c1.

- Each member could read their own citation. Cross-Location reads returned no content or source metadata. Searches across all subjects returned zero foreign hits with and without a query vector.
- Simulated transport loss left eight passages leased and three queued. The worker wrote no vectors. SQL rejected stale results. The test cancelled a real Python encoder process and resumed indexing after simulated lease expiry.
- Both queues drained. All 12 current passages had exactly one vector. Search found revision 2 and its current evidence. Paid calls stayed at zero.
- These checks covered the worker and SQL. They did not exercise a physical disconnect, the production HTTP path or a second signed-in Location. Production settings and the paired companion stayed unchanged.

## Phase 3 — Dependable execution

The owner authorized continued development through Phase 7 on 14 December. The [Phase 3 plan](knowledge-v2-phase3-plan.md) records the test cases and how to reduce repeated builds and live setup. Keep Phase 2 signed-in and second-Location checks open. Use the existing active checkout based on release `da9a59c1`. Integrate and verify one phase at a time.

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 3.1 | One provider preference router for every AI operation (§11.1, §11.2) | doing | Sol | Local 7132028f extends Location ordering and operation-specific checks. [Routing verification](2026-12-14/knowledge-v2-phase3-routing-verification.md) covers 135 targeted tests and PG17. Review remaining device-specific routes, context and local-only capabilities with 3.3. |
| 3.2 | Companion job states and checkpoints; idempotency keys (§12.2) | todo | Sol | |
| 3.3 | Subscription, local-model and authorised API adapters | todo | Sol | |
| 3.4 | Token, time and money budgets; usage display (§6.5, §11.4) | doing | Sol | Started from 7132028f. Check shared Studio and CRM holds, retries and continuations against [budget integration points](knowledge-v2-phase3-plan.md#budget-integration-points-for-34). |
| 3.5 | CLI compatibility tests (extend existing self-test admission) (§12.4) | todo | Sol | |
| 3.6 | Resource manager for 8 GB Macs (§12.3) | todo | Sol | |
| 3.7 | Background execution permission for personal subscriptions (§11.3) | doing | Sol | Local 7132028f covers saved pastes. New grants, revocation and rejoining after migration passed. [Upgrade review](2026-12-14/knowledge-v2-phase3-grant-upgrade.md) found an older grant could transfer to a replacement membership. Fix before integration. Keep other unattended source scopes explicit. |
| 3.8 | Owner acceptance test (§16 Phase 3) | todo | Tier 1 + owner | |

Phase 3 has no push or deployment yet. The changed-module type check passed. The full-project TypeScript check ran out of heap. Size the integrated check from the available memory and compare diagnostics with the release baseline.

## Phase 4 — Library and external sources

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 4.1 | Common source interface; SourceItem / SourceVersion / SourceUnit / SourceCursor (§13) | todo | Sol | |
| 4.2 | Library items, video transcripts, slides/OCR as sources (reuse existing pipeline) | todo | Sol | |
| 4.3 | Website imports; watched channels and websites | todo | Sol | |
| 4.4 | Import results ("Added 3 · Updated 2") and notifications link to the result | todo | Sonnet | |
| 4.5 | Owner acceptance test (§16 Phase 4) | todo | Tier 1 + owner | |

## Phase 5 — Software projects

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 5.1 | Registered project folders, exclusions, local redaction (§10, §14.2) | todo | Sol | |
| 5.2 | Project overview pass; conversation index (§10.1) | todo | Sol | |
| 5.3 | Learn this topic (§10.2); whole-exchange reading | todo | Sol | |
| 5.4 | Commit and conversation cursors (§10.3) | todo | Sol | |
| 5.5 | Code vs conversation authority rules (§7.2) | todo | Sol | |
| 5.6 | Read-only MCP/API for coding agents (§10.4) | todo | Sol | |
| 5.7 | Owner acceptance test (§16 Phase 5) | todo | Tier 1 + owner | |

## Phase 6 — Autonomous maintenance

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 6.1 | Topic split / merge / rename with redirects and pinned topics (§4.3) | todo | Sol | |
| 6.2 | Learned editorial preferences (§8.3) | todo | Sol | |
| 6.3 | Conflict handling and freshness (§7.3, §7.4) | todo | Sol | |
| 6.4 | Subject maintenance runs; quality reporting (§17) | todo | Sol | |
| 6.5 | Owner acceptance test (§16 Phase 6) | todo | Tier 1 + owner | |

## Phase 7 — Connect the product

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 7.1 | Knowledge-backed research, script outlines and briefs | todo | Sonnet | |
| 7.2 | Published snapshots and public pages; "Public version out of date" (§14.3) | todo | Sol | |
| 7.3 | Public/private isolation tests | todo | Sol | |
| 7.4 | Owner acceptance test (§16 Phase 7) | todo | Tier 1 + owner | |

## Decision log

| Date | Decision | Source |
|---|---|---|
| 2026-12-14 | Continue through Phases 3–7. Reduce repeated setup, elapsed time and cost while retaining the full implementation and tests. Carry open Phase 2 live checks forward. | Owner direction and orchestrator follow-up |
| 2026-12-14 | Keep one Sol implementation task active at a time. Combine related changes locally. Run focused tests during each phase and a full build and migration rehearsal at integration before pushing. Limit live retests to changed paths and affected safeguards. | Orchestrator after Phase 2 review |
| 2026-12-14 | Deploy da9a59c1, update the idle Mac to companion 77 and run the focused test. Temporarily exclude Claude and restore the original order afterward if unchanged. No deletion or privacy erasure. | Owner |
| 2026-12-14 | Deploy 80587a4b, update the idle paired Mac to companion 76 and rerun acceptance. Temporarily exclude Claude and restore the order afterward if unchanged. Keep erasure off and restrict permanent deletion to the approved fictional lending notice after its checks. | Owner |
| 2026-12-14 | Remove Claude from the paired Location’s shared AI order for the acceptance test. Restore the original order afterward only if nobody else changed it. | Owner |
| 2026-12-13 | Enable local E5 indexing on the paired Mac. Restart the idle companion after deployment. | Owner |
| 2026-12-13 | Allow Delete forever for the single new fictional Harbour Library lending notice only. Verify its preview first and retain Knowledge and citations. | Owner |
| 2026-12-13 | Keep production privacy erasure disabled for this deployment. Do not initialize the journal or change R2 retention. Verify erasure with disposable data and activate it separately before public launch. | Owner |
| 2026-12-13 | Check disk space after build handoffs and before subsequent builds. Reclaim verified disposable Estio build output under standing approval. Keep evidence, source work, protected checkouts and recovery artifacts. Ask about removals outside routine build cleanup. A cleanup agent is optional. See the [closeout procedure](release-workflow.md#routine-compiler-cache-cleanup). | Owner |
| 2026-12-13 | The first implementation restricts explicit privacy erasure to Location owners for both single and shared sources. This extends the cross-subject default because erasure can remove sealed history, answers and backups. Routine source permissions stay unchanged. | Orchestrator |
| 2026-12-13 | Pause Claude for two days. Use Sol 6.2 by default. Assess lower-cost delegation by completed task, including retries. | Owner |
| 2026-12-12 | Adopt knowledge-v2-architecture.md as the build scope. It replaces earlier phase plans where they conflict. | Owner |
| 2026-12-12 | Model tiers as above: Opus 5.5 top, Astra 6.2 phase sub-orchestrators, Sol 6.2 / Sonnet 5.5 implementers. | Owner |
| 2026-12-12 | C.6: merge 1a6a4594 into release (safe one-line log flush). | Orchestrator |
| 2026-12-12 | §20 background subscriptions: a personal subscription may run unattended Location jobs only after the account owner opts in explicitly. Without opt-in it runs only that person's own jobs. | Owner |
| 2026-12-12 | §20 private code quotes: always store code quotes in Estio as normal evidence, after local redaction of secrets (§14.2). No per-project local-only mode is required. | Owner |
| 2026-12-12 | §20 team authority: only members marked as authorised decision-makers create owner-authority evidence. Other members keep individual attribution. | Owner |
| 2026-12-12 | Other §20 questions: use the scope's recommended defaults until the owner decides otherwise. | Orchestrator |
| 2026-12-12 | Run one sub-agent at a time; implement one thing at a time. No parallel sub-threads. | Owner |
| 2026-12-12 | Dismiss all 20 open legacy update proposals (17 add, 3 revise, 1 subject) before cutover. | Owner |
| 2026-12-12 | Approve the Knowledge v2 cutover (baseline copy + reader gate on) once the 20 are dismissed. | Owner |
| 2026-12-12 | An agent may restart the Mac companion (when no long job runs) to load Companion 71. | Owner |
| 2026-12-12 | Fix closeout registry records for finished v2 worktrees and retire them (keep branches, no force). | Owner |
| 2026-12-12 | Knowledge UI direction = **Form** for Phase 1 and later ([reference](knowledge-v2-ui/form/README.md)). Form wins over `ui-design-principles.md` for Knowledge; record conflicts here. Self-hosted fonts; artworks as static/R2 assets. | Owner (via thread ee20f7cf) |
| 2026-12-13 | Subject artwork = **generated shape**: a unique abstract 3D shape drawn in code (SVG/CSS) from the subject, no image assets or AI image cost. | Owner |
| 2026-12-13 | Owner delegates the Phase 1 acceptance test to an agent (Sol 6.2 low, any subject). If it passes, move on to Phase 2. Fact counts in the test are fixture expectations only; the AI decides how many facts a text holds. | Owner |
| 2026-12-12 | **Cutover done** 18:07:43–46Z: 20 legacy proposals dismissed (not deleted); gate ON; 308 Statements, 347 evidence, 347 verified anchors, 10 entity links; status split unchanged; reader parity on one subject (10 titles, 44 topics, 35 approved); no rollback. Companion restarted 18:08:23Z → studio-companion-71, paste version 2. Evidence 94ac4757. | Orchestrator |
| 2026-12-12 | Batch 1 (1.1a–1.3) deployed at 6e3bca5e, build `KDY7qoCwCz4_u21zpQkYI`. Four v2 migrations applied (ledger 213 → 217). v2 tables stay empty until cutover runs `studio_knowledge_copy_baseline()` (copy + re-anchor). Legacy data unchanged (308 insights, 347 citations); reader gate off. Disk was ~13 GiB free during deploy (below 30.6 GiB advisory). | Orchestrator |
| 2026-12-12 | Phase 1 runs as 11 slices in plan order (1.1a → 1.8), delegated by Tier 1 directly, one at a time; Tier 2 wrote the plan only. Deploy batches after 1.3, 1.4b, 1.6 and 1.8; the last slice of each batch is the single deployer. New v2 reader stays gated until 1.5b and 1.6 pass. | Orchestrator |

## Form vs UI design principles — recorded conflicts

| Date | Conflict | Resolution |
|---|---|---|
| 2026-12-12 | Principles ask for a calm, bordered, compact collection screen with small rounded controls. Form uses a large title, 100 px pill buttons, 19 px soft blocks and no borders on blocks. | Form wins for Knowledge. Tokens are scoped to `.knowledge-form`. Other Studio and CRM screens keep their look. |
| 2026-12-12 | Principles put secondary creation behind compact actions on the first viewport. Form puts an artwork tile (placeholder until 1.7d) at the top right of the subject page. | Form wins. The tile is decoration (`aria-hidden`) and does not push content below the first viewport at 1280 px. |
| 2026-12-12 | Principles keep Studio visuals on `--studio-*` tokens and the light canvas. Form has its own `--form-*` tokens and a true dark mode. | Form wins. `--form-*` tokens hold Form values. Inside the scope `--studio-*` point to them, so shared parts follow Form. |
| 2026-12-12 | Principles use dense 13 px controls. Form uses 40 px controls and 17 px reading text. | Form wins. Touch targets stay at least 40 px. |
| 2026-12-12 | Form shows Edit (E) and Discuss with AI in review. Principles forbid dead controls. | Principles win here. Edit and Discuss exist only for the earlier saved-update path, so v2 review omits them. |
| 2026-12-13 | Principles ask the first viewport to serve browsing with compact content. Form's home uses large subject tiles (about 230 px tall at 1280 px), so Latest changes starts near the fold. | Form wins. The tiles are the existing subjects, so content still comes first; search and Add subject are above them. |
| 2026-12-13 | Principles list status badges on collection cards (summary freshness, lens totals, summary text). Form's subject card has only artwork, name, counts and an arrow. | Form wins. The card keeps only a small "updates waiting" link and an "Our business" flag, because they lead to a decision. |
| 2026-12-13 | Form's home shows view and filter icons beside search and a "See all" link. Principles forbid dead controls. | Principles win here. They are omitted: there is no second layout, no filter and no cross-subject history page. A working **All takeaways** link sits beside Add subject. |
| 2026-12-13 | Form's subject artwork is a rendered image. The Form README asks for static assets or R2 and left the source open. | Owner decision 2026-12-13: a shape drawn in code from the subject ID (SVG, no image files, no cost). |
| 2026-12-13 | Owner authority ("decision-makers only"): a Location owner is a decision-maker by default; other members need an explicit designation. Run 3 showed the paired owner had none, so their correction became a conflict and Skip was refused (42501). | Orchestrator (applies owner §20 rule) |
| 2026-12-13 | Process (owner): batch-sized sub-agent tasks; whole phase built before one deploy; production acceptance then one fix round; no mandatory local real-CLI end-to-end gate (it caused CLI/domain friction before; revisit before go-live); phase scope unchanged; one dev sub-agent, background deploy allowed in parallel. Privacy erasure across several subjects: Location owner only (plan default; owner may override). | Orchestrator |

## Model switches and usage notes

| Date | From | To | Reason |
|---|---|---|---|
| 2026-12-13 | Claude Opus and Sonnet | Codex Astra 6.3 coordinator and Sol 6.2 implementer | Claude weekly limit during Phase 2 D. Resume the two local commits without rebuilding the viewer. |
| 2026-12-12 | Codex gpt-6.2-sol medium | Claude Sonnet 5.5 medium | Codex usage limit during slice 1.2 (resets 14:34). Same tier, other provider. |
| 2026-12-12 | Codex gpt-6.2-sol medium | Claude Sonnet 5.5 medium | Slice 1.3 started before the Codex reset; stay on Sonnet. |
| 2026-12-12 | Claude Sonnet 5.5 medium | Codex gpt-6.2-sol medium | Codex limit reset; back to the default Tier 3 model from slice 1.4a. |
| 2026-12-12 | Codex gpt-6.2-sol medium | Claude Sonnet 5.5 medium | Codex usage limit at the start of slice 1.5b (resets 20:00). |
| 2026-12-13 | Codex gpt-6.2-sol medium | Claude Sonnet 5.5 medium | Codex usage limit at the start of slice 1.12 (r2 did no work; resets 12:27). Same tier, other provider (task kv2-p1-1.12-r3). |
| 2026-12-13 | Codex gpt-6.2-sol medium | Claude Sonnet 5.5 medium | Codex usage limit (resets 17:32) during batch B after its 3 commits (9cd872cc, a742d61d, 8c7436c0) and the prod migration rehearsal, before the build and push. Sonnet finishes in the same worktree (task kv2-p2-B-r2). |
