# Knowledge v2 slice 1.12 verification

Date: 2026-12-13. Branch `t3/knowledge-v2-slice-1-12-fixes`. It fixes the five failures of Phase 1 acceptance run 3
(`knowledge-v2-phase1-acceptance-run-3.md`).

## Root cause and fix

| # | Failure | Root cause | Fix |
|---|---------|-----------|-----|
| 1 | Base paste saved 6 Statements; step 5 put two facts in one Add | The tool contract and skill did not define a Statement as one independently changeable fact | `propose_paste_change` requires `independentClaims` for Add, Revise and Merge. More than one claim is refused with a "split it" message. The skill sets the sentence as the default grain. The agent decides the grain; there are no keyword rules. A proposal result reminds the agent to cover every other sentence before `complete_intake` |
| 2 | Paraphrase recorded Skip | The skill did not say a paraphrase is new evidence, and the agent could not tell an identical paste from a reworded one | Migration `20261219219000` adds `studio_knowledge_paste_read_context`. `read_source_chunk` now returns `sameAsEarlierPaste` (true for identical bytes whose section was checkpointed and not undone). The skill: Skip only when it is true or nothing is supported; Confirm for a paraphrase |
| 3 | Owner correction (8 to 16 GB) became a pending conflict; Skip failed with 42501 | `studio_knowledge_is_decision_maker` was designation-only | The same migration makes a Location owner a decision-maker by default. Other members need an explicit designation. `read_source_chunk` also returns `pastedBy` (`decision_maker` or `member`) |
| 4 | Lower-authority contradiction made no Revise call | The agent stopped after the contradiction and did not learn the rest | Skill and tool text: a conflict Revise waits in Review, and the rest of the paste is still learned |
| 5 | Five quiet-hours notices were not delivered | `deliverKnowledgeChangeNotifications` is drained by `/api/cron/studio-schedules`. That `*/5` cron entry exists only in the full `scripts/install-cron.sh`, and the deploy never ran it (only `--studio-bin-purge-only`) | `install-cron.sh --studio-schedules-only` installs or replaces only that entry. `deploy-local-build.sh` runs it after cutover. A delivered notice opens the subject page (unchanged) |

The CLI contract in `knowledge-cli-admission.ts` is now 3, so the companion probes the CLIs again. The final status word parse
accepts a label such as `status: section_ready`. Prose is still refused. `lib/ai/workflow-capabilities.ts`,
`documentation/ai-workflows.md` and the prompt-capture test are aligned.

## Tests

- Unit: 39 pass, 0 fail. This covers the tool contract, the broker, the companion agent, CLI admission, the
  workflow-capability admission test, the cron installer test and the phase 1 eval fixture test. The fixture is unchanged.
- SQL: `scripts/test-studio-ai-routing.sh` passes on a disposable PostgreSQL 17. It includes
  `studio/tests/knowledge-owner-authority-assertions.sql`: owner default, designation and revocation, owner Skip and apply,
  member refusal, `pastedBy`, `sameAsEarlierPaste` and privileges.
- `npm run build` passes with the release environment (placeholders for the database URLs).

## Local end-to-end, acceptance steps 1 to 9

Harness: `studio/tests/knowledge-phase1-acceptance-live.ts`. It starts with `STUDIO_KB_PHASE1_LIVE=1` and
`STUDIO_KB_AGENT_PROVIDER=claude|codex`. It uses the real companion handler and the real local CLI on a subscription, with a
disposable database and no paid call. Each run has 28 checks.

| Run | Provider | Result | Base | Identical | Paraphrase | Two new | 16 GB | Conflict | Skip | Ask first |
|-----|----------|--------|------|-----------|------------|---------|-------|----------|------|-----------|
| 9 | claude | 28/28 | 10 | unchanged | 10 Confirms | 12 | applied, Undo and replay ok | 1 pending, +1 Add (13) | ok | waits (`ask_first`) |
| 10 | claude | 28/28 | 10 | unchanged | 10 Confirms | 12 | applied, Undo and replay ok | 1 pending, +1 Add (13) | ok | waits (`ask_first`) |
| codex | codex | 28/28 | 10 | unchanged | 10 Confirms | 12 | applied, Undo and replay ok | 1 pending, +1 Add (13) | ok | waits (`ask_first`) |

Earlier claude runs on earlier wording gave a base of 9 to 15 Statements, and the agent sometimes ended without
`complete_intake`. Each such failure led to a skill or tool text change. These changes are recorded above: sentence grain, the
proposal reminder and the final status parse. Statement grain is decided by the agent, so a rare run can still differ from 10.
