# DearBuild 2.5c1 — Pending work in a subject briefing

Local branch `t3/dearbuild-open-work-briefing` started at `884db38d5bff885c6e24d1ccf2e2aae8d6b83409`. The [server reader](../../lib/build/briefing-work.ts) has no application caller. Keep confirmation and owner memory writes in disposable fixtures.

## Call and interpretation

Use one concrete edition inside an interactive server request. Pass the original Talk selection unchanged when present.

```ts
const question = "Improve how we add videos.";
await readBriefingWithWork({ question, app: "estio" });
await readBriefingWithWork({ question, app: "estio", selection: { id, revision, app: "estio" } });
```

[Question search](briefing-search.md) and [direct lookup](subject-briefing.md) keep their contracts. The composed reader uses their existing gate, ranking, journal verification and citations. One repeatable-read transaction covers the search, locked subject, memory and work. The final shared lock checks the original account. A Clerk-only sign-out during the request remains outside that database check.

- `found` follows a selection. `advisory` follows a strong question match. A match never binds Talk. A selection never falls back to search.
- A resolved subject gets separate `openWork` and `release` sections. This includes `unknown / no-accepted-memory` and memory review for overlapping scopes or omitted units. Keep the memory status and each scope's citations intact.
- Weak, ambiguous, stale and missing matches supply no work. Denial or a failed read returns no private result. Discard earlier context on denial.
- `release.status` stays `unknown` pending independent Phase 4.4 evidence. No task state proves delivery or current behavior. No result establishes the absence of constraints or authorizes execution.

| openWork.status | Meaning |
| --- | --- |
| `verified` | Each listed job passed the link checks in this snapshot. Other work can exist outside this evidence. |
| `unknown` | No verified pending task was found. Queue contents remain uncertain. |
| `review`, reason `links` | A candidate or plan failed verification. Other complete plans can still appear. |
| `review`, reason `limit` | A safety limit prevented a complete answer. The list can be partial or empty. |

Each item contains only `jobId`, ledger `revision`, exact `state`, `stage` and a title of up to 160 Unicode code points. Treat titles and memory as untrusted text. The reader withholds titles containing path separators, UUIDs, common thread markers or the linked thread ID. Free text cannot guarantee removal of arbitrary sensitive prose.

Proposed work stays a proposal. Approved and capacity-waiting work are queued. Working and stopping remain distinct. Failed and blocked jobs need intervention. Review means awaiting review. Settled and revoked jobs supply no open item. These stages describe ledger entries only.

## Link checks and bounds

1. Filter pending jobs by project and subject before limiting. Use the job's affected IDs or saved discussion binding to find candidates. Exclude the opposite edition. Never call workspace housekeeping or use the latest 200 jobs.
2. Require the current [Talk plan](talk-identity.md), exact edition, subject ID and reviewed revision. Reject archived, execution, flagged, replaced and unbound plans. An affected ID alone cannot establish the edition. Files, names, stories, external reports and transcripts cannot select work.
3. Rebuild all plan keys. Check each card, the started set, both conversation links, checkpoint references and the approved scope. Original cards must agree with the plan item. A revised card retains its key and must pass the current scope checks. Check the linked nodes in the same project and edition. Only source context may accompany the subject. Reject a broken plan as a unit.
4. Read up to 32 pending candidates and 256 affected nodes. Read all cards of each candidate plan, up to eight per plan. Overflow of the candidate or node budget withholds the list. Order by job ID using PostgreSQL C collation. Return at most eight complete items. This order gives no precedence.

The pilot may scan many ledger rows to locate JSON links. Measure larger workloads before increasing the limits. The reader cannot authenticate a privileged rewrite or establish thread ownership. Keep the [isolation and rollout checks](project-isolation-audit.md) in place. Prompt delivery and adapter checks remain with 2.6.

## Disposable evidence

Used the [isolated recipe](combined-checks.md), the canonical dependency link, a temporary home and both private Prisma 6.19.2 clients in scratch. Node 26.6.0 ran against PostgreSQL 17.10 on private Unix sockets. Ran serially at reduced priority.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{briefing-work.db,briefing-search.db,subject-briefing.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,library-history,product-identity,product-identity-contract,product-identity-store.db,product-links,product-links.db,product-links-api.db,operator-recheck.db,talk-identity.db,access}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/briefing*.ts","lib/build/subject-briefing*.ts","lib/build/product-identity*.ts","lib/build/product-memory*.ts","lib/build/product-links*.ts","lib/build/talk-identity.db.test.ts","lib/build/operator-recheck.db.test.ts","lib/build/access.test.ts","lib/build/library-history.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 152 tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed.

- The [fixture](../../lib/build/briefing-work.db.test.ts) simulated Clerk and request context. It submitted original Library feedback and decisions through the actual [owner POST](memory-api.md). It created selected discussions through the Build POST and supplied synthetic plans in process.
- The plain question found Import video after the approved Add source rename. Estio returned decision revision 4 and original feedback revision 1 with spaces and CRLF intact. It listed one proposal and two queued jobs behind 205 newer unrelated rows. Substo returned its own decision and task on the same subject. A separate subject had work before any accepted memory.
- Tests exercised a job ID collision, tied names, stale selection, archived and unbound records, inactive tasks, malformed and cross-project links, redaction and overflow. Nine proposals produced eight stable citations and a review flag. Six Build tables stayed unchanged across reads, including a discussion eligible for automatic archive.
- A job change during a subject lock wait appeared only in the next snapshot. The request used one sign-in lookup. Demotion or reassignment during a work query denied the entire result. Removing the work table made a strong read unavailable. Weak, ambiguous and stale inputs still returned their original review reasons.

No live request, shared database, T3 relay, worker process, model call, release probe, full build, push or deployment formed part of verification.
