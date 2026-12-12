# Knowledge v2 — progress tracker

Source of truth for the Knowledge v2 build. Scope: [knowledge-v2-architecture.md](knowledge-v2-architecture.md).

The main orchestrator thread owns this file. Update it after every slice merges, deploys or fails.

## How to update

- Status values: `todo`, `doing`, `blocked`, `done`, `dropped`.
- A row is `done` only with: commit SHA, served build id (if deployed), and how it was verified.
- Record owner decisions in the decision log, with the date.
- Do not delete rows. Mark them `dropped` with the reason.

## Model and thread policy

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

## Phase 0 — Baseline and gap analysis

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 0.1 | Commit this tracker and the architecture doc into `documentation/` | done | Tier 1 | 44ae5b69, fast-forwarded into `release/studio-go-live`; docs only, no deploy. AGENTS.md now points Knowledge work at v2 |
| 0.2 | Gap analysis: map every v2 section (§3–§15) to current code; mark reuse / extend / replace; write `documentation/knowledge-v2-gap-analysis.md` | doing | Tier 2 | Delegated 2026-12-12 to Astra 6.2 high (task kv2-phase0-tier2-r1), with 0.3 and the Phase 1 slice plan |
| 0.3 | Data migration plan: current sections/excerpts/topics → Statement + StatementRevision + Evidence; forward-only, no data loss | doing | Tier 2 | Same task as 0.2 |
| 0.4 | Owner questions (§20): ask the three most consequential first — background subscription permission, private code quotes in SaaS, team-member authority | done | Tier 1 | Answered 2026-12-12; see decision log. Other §20 questions use the recommended defaults until the owner says otherwise |
| 0.5 | Build the Phase 1 evaluation set (§17): 10-fact Estio description + same / paraphrase / +2 new / correction / conflict | doing | Tier 3 Sonnet | Delegated 2026-12-12 (task kv2-eval-set-r1) |

## Carry-over from the previous thread (release b6d582c2, build `7HCwd3p02Q0IHJGA2c8Em`)

| # | Item | Status | Evidence |
|---|---|---|---|
| C.1 | Verify companion claim/heartbeat latency p50/p95 before vs after 4aee45cd | doing | Delegated 2026-12-12 to Haiku 5.5 low (task kv2-carryover-checks-r1), read-only |
| C.2 | Long "Redo slides only" on Library record efdcb2eb-8ed5-4789-b390-00b41a6d0c91 with no `job_lease_lost` | doing | Delegated 2026-12-12 to Haiku 5.5 low (task kv2-carryover-checks-r1), read-only |
| C.3 | CLI self-test admission works for new versions (incl. Claude 2.1.341) | doing | Delegated 2026-12-12 to Haiku 5.5 low (task kv2-carryover-checks-r1), read-only |
| C.4 | Blocked Knowledge imports resume automatically | doing | Delegated 2026-12-12 to Haiku 5.5 low (task kv2-carryover-checks-r1), read-only |
| C.5 | In-place review (Prev/Next, rail highlight, full-width diff) and clickable notifications, signed in | doing | Delegated 2026-12-12 to Haiku 5.5 low (task kv2-carryover-checks-r1), read-only |
| C.6 | Unpushed commit 1a6a4594 (idle-wait log flush) on `feature/self-hosted-fonts-deploy-idle`: merge to release or drop | doing | Decision: merge (one-line flush fix, parent already in release). Delegated to Sonnet (task kv2-c6-c8-r1) |
| C.7 | Remove legacy import stages kept by a06985e9, after live acceptance | todo | |
| C.8 | Retire clean, idle worktrees under `~/.t3/worktrees/Estio` (closeout procedure) | doing | Same task as C.6 |

## Phase 1 — Prove the learning loop (release gate)

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 1.1 | Statement, StatementRevision, StatementEvidence records (§3.2) with Location constraints | todo | Sol | |
| 1.2 | Three reading levels per revision; bullet-format validator (§3.3) | todo | Sol | |
| 1.3 | Server-verified exact quotes and positions (§3.4) | todo | Sol | |
| 1.4 | Pasted text as an import, stored first, processed by section (up to 5 MB) (§6.5) | todo | Sol | |
| 1.5 | Six operations add/revise/merge/link/confirm/skip with expected-revision check (§6.3, §6.4) | todo | Sol | |
| 1.6 | Automatic (default) and Ask-first modes; server applies the policy (§8.1) | todo | Sol | |
| 1.7 | Simple review and undo on the subject page (in-place, not an inbox) | todo | Sonnet | |
| 1.8 | Basic AI-generated topic structure for a new subject | todo | Sol | |
| 1.9 | Owner acceptance test (§16 Phase 1) passes: no duplicates, correct changes, working citations, recoverable history | todo | Tier 1 + owner | |

## Phase 2 — Read and ask

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 2.1 | Hybrid retrieval: full-text + pgvector + reciprocal rank fusion (§5) | todo | Sol | |
| 2.2 | Embeddings with model/version; background reindex (§5.2) | todo | Sol | |
| 2.3 | Complete update cascade with child-revision stamps; batch regeneration (§3.3) | todo | Sol | |
| 2.4 | Subject navigation and AI category chips | todo | Sonnet | |
| 2.5 | Ask AI with citations; Known / Uncertain / Unknown (§5.4) | todo | Sol | |
| 2.6 | Owner-authority statements from Ask AI (§9) | todo | Sol | |
| 2.7 | Saved evidence viewer | todo | Sonnet | |
| 2.8 | Full review experience: Keep/Edit/Skip/Discuss with AI, keyboard, undo, auto-change history (§8.2) | todo | Sonnet | |
| 2.9 | Source deletion preview: Turn off / Remove / Bin / Delete forever / privacy erasure (§3.5) | todo | Sonnet | |
| 2.10 | Owner acceptance test (§16 Phase 2) | todo | Tier 1 + owner | |

## Phase 3 — Dependable execution

| # | Item | Status | Owner model | Evidence |
|---|---|---|---|---|
| 3.1 | One provider preference router for every AI operation (§11.1, §11.2) | todo | Sol | |
| 3.2 | Companion job states and checkpoints; idempotency keys (§12.2) | todo | Sol | |
| 3.3 | Subscription, local-model and authorised API adapters | todo | Sol | |
| 3.4 | Token, time and money budgets; usage display (§6.5, §11.4) | todo | Sol | |
| 3.5 | CLI compatibility tests (extend existing self-test admission) (§12.4) | todo | Sol | |
| 3.6 | Resource manager for 8 GB Macs (§12.3) | todo | Sol | |
| 3.7 | Background execution permission for personal subscriptions (§11.3) — needs owner decision 0.4 | todo | Sol | |
| 3.8 | Owner acceptance test (§16 Phase 3) | todo | Tier 1 + owner | |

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
| 2026-12-12 | Adopt knowledge-v2-architecture.md as the build scope. It replaces earlier phase plans where they conflict. | Owner |
| 2026-12-12 | Model tiers as above: Opus 5.5 top, Astra 6.2 phase sub-orchestrators, Sol 6.2 / Sonnet 5.5 implementers. | Owner |
| 2026-12-12 | C.6: merge 1a6a4594 into release (safe one-line log flush). | Orchestrator |
| 2026-12-12 | §20 background subscriptions: a personal subscription may run unattended Location jobs only after the account owner opts in explicitly. Without opt-in it runs only that person's own jobs. | Owner |
| 2026-12-12 | §20 private code quotes: always store code quotes in Estio as normal evidence, after local redaction of secrets (§14.2). No per-project local-only mode is required. | Owner |
| 2026-12-12 | §20 team authority: only members marked as authorised decision-makers create owner-authority evidence. Other members keep individual attribution. | Owner |
| 2026-12-12 | Other §20 questions: use the scope's recommended defaults until the owner decides otherwise. | Orchestrator |

## Model switches and usage notes

| Date | From | To | Reason |
|---|---|---|---|
