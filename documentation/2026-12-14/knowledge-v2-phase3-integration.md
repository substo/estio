# Knowledge v2 Phase 3 integration

14 December 2026. The release base was `da9a59c1eb5d25f4c8d41be46358830969dbebc9`. The build input was clean commit `08bae6e42c971bd0d72afe6144336d40321b887c`. It includes implementation through `f68c942c`, Phase 2 reports, the tracker and the Phase 4 plan. The integration fixes CRM settlement for operations that lack a calculated cost. Knowledge synthesis keeps the separate review path for unknown charges. The aggregate diff passed `git diff --check`. The seven migrations are new files. Review found no private artifacts in the combined diff.

## Fixture checks

- 246 distinct focused TypeScript tests passed. These covered routing, budgets, companion adapters and scheduling, job recovery, device policies and Knowledge screens. The CRM settlement regression and three synthesis settlement checks passed after the fix.
- `scripts/test-studio-ai-routing.sh` passed on disposable PostgreSQL 17.10 with pgvector 0.8.0. It ran 112 TypeScript tests, SQL assertions and races. The suite covered consent upgrade, lease takeover, completion replay, usage reservation and review, citation reads and local Ollama routing. Optional live evaluations stayed off. The disposable cluster stopped and its files were removed.
- All 10 Python slide tests passed.
- Whole-project TypeScript exited 2 with 361 source diagnostics. The release baseline had 361 source and eight generated diagnostics. This check ran before Next generated candidate types. All source diagnostics matched after accounting for the shared dependency path. Ten TS7016 text hashes changed in unchanged SIMRelay files. Their module and file identities matched when the dependency path was normalized. The compiler used a 4,608 MiB heap.

## Production migration rehearsal

The ledger had 246 entries and no unfinished migration. The checksum for migration `20261219240000` matched. The seven pending migrations were `20261219241000` through `20261219247000`.

The first rehearsal hit a PostgreSQL deadlock at the third migration. A fresh connection confirmed rollback parity. The successful attempt acquired the affected table locks with `NOWAIT` before applying the seven unchanged files in one transaction. It used a 2-second lock timeout, a 10-second statement timeout and a 20-second idle transaction timeout. It ended with one `ROLLBACK` and took 17.09 seconds including fresh verification. Both attempts left the ledger intact. The contention observed during rehearsal remains a deployment risk.

| Check | Result |
| --- | --- |
| Studio schema | Relation, column, index, constraint, trigger and routine fingerprints matched after rollback. |
| Migration ledger | All 246 rows matched before, during and after the rehearsal. |
| Knowledge data | 337 Statements, 356 revisions, 431 evidence rows, 431 anchors, 378 excerpts, 378 addresses, 27 answers and two owner decisions matched. |
| Saved citations | All 431 exact quotes matched their evidence and stored SHA-256 during rehearsal and on a fresh connection after rollback. |
| Readiness and data | Schema 29 passed. Production had zero historical grants. The disposable upgrade fixture covered four legacy grants. New run usage and stop notices each had zero rows. The erasure journal and request tables stayed empty. |

## Build and no-spend device checks

`npm run build` passed on the clean integrated checkout with the release public configuration and placeholder database settings. Build `o-76Oc4_uDz-O2yd_YST7` generated 110 static pages. Next reported the existing dependency and Browserslist warnings. The separate compiler comparison supplied type coverage.

The build checkout and companion home share one APFS volume. Both measurements showed 35,212,906,496 free bytes before build, 28,678,447,104 at the lowest sample and 30,216,687,616 after build. The applied companion floor was 10 decimal GB. The prebuild check exceeded the 32,884,901,888-byte threshold. No cache cleanup was necessary.

Read-only production checks before and after the build found zero paid holds and zero settlements in the preceding hour on both editions. Estio had no paired Mac. Substo had one recent companion 77 heartbeat before and after, with the same process start time. It reported processing on, Setup 14 applied, Source Assistant 1 and synthesis 2. Reported free space fell from 35.2 GB to 30.2 GB. Both CLI connections reported authentication and capacity during and after the build. The companion reported no local processing block. These checks used database reports. Signed-in screen and per-account readiness checks remain open.

## Release handoff

This record accompanies the fast-forward from `da9a59c1`. Production deployment and the companion update remain pending. Apply the migrations and matching API before upgrading the idle paired Mac to companion 78. Signed-in Devices, AI Settings and Source Assistant, live CLI admission, installed Ollama generation, live scheduling and physical restart or disconnect recovery remain open. Native CLI usage can exceed its allowance within a turn.
