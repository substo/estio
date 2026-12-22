# DearBuild 2.5a — Read one subject briefing

Local task branch `t3/dearbuild-subject-briefing` started at `535c51704cbc2aaf906290d7786c184d24dd8993`. The [server reader](../../lib/build/subject-briefing.ts) has no application caller. Keep confirmation and memory writes in disposable fixtures.

## Request and authority

Call `readSubjectBriefing` inside an interactive server request. Supply one concrete edition, even for a shared subject. These examples use synthetic data.

```ts
await readSubjectBriefing({ id: "synthetic-import-video", revision: 3, app: "estio" });
await readSubjectBriefing({ alias: "Add source", app: "estio" });
await readSubjectBriefing({ priorKey: "area:add-source", app: "estio" });
```

- A [Talk selection](talk-identity.md) requires the stable ID and exact node revision that the person reviewed. Use the assigned ID for a process. A stale selection needs fresh review.
- Use only a confirmed alias or an approved prior key in the subject namespace. This lookup accepts no raw job links, URLs, text questions or inferred areas. Each additional selector must independently resolve to the same ID. A current name or display key alone cannot select a subject.
- The [pilot gate](project-access.md) checks host, session, realm, administrator and impersonation before input parsing. The server selects the actor and project. The strict input excludes authorization, project, history and SQL fields.
- One repeatable-read transaction checks the account, resolves identity and locks the selected row for share. It reads only the requested edition and, for shared subjects, the separate `both` journal. PostgreSQL applies project and app predicates before returning rows. History queries also require the exact subject. The lookup never uses the sibling edition to choose a default.
- The [operator check](operator-recheck.md) locks the account before returning the result. A concurrent account update can invalidate that lock under repeatable read. The reader denies access in that case, even if the update was unrelated. A concurrent change to the selected node can require identity review. The database cannot detect a Clerk-only sign-out during the request.
- The reader issues no data changes. It uses the [identity projection](product-identity-store.md), the existing resolver and the [complete owner journal verification](memory-store.md). It never combines viewer pages. The two extracted helpers only transform or validate supplied rows. Neither helper loads data or grants access.

## Result contract

| Status | Meaning |
| --- | --- |
| `found` | One applicable scope has active accepted memory. All its units fit. |
| `unknown` | A lookup has `no-match`, or a confirmed subject has `no-accepted-memory`. Neither result establishes the absence of constraints. |
| `review` | `identity` returns no subject or decisions. It covers invalid input, stale or conflicting evidence, duplicate identities and ambiguous matches. |
| `review` | `shared-overlap` shows both scopes for review. `omissions` indicates incomplete output from one active scope. Check each scope's omission count in both cases. |
| `unavailable` | `identity-limit`, `history-limit` or `read-failed` returns no decisions. A failed query, invalid journal or unsupported provenance in either applicable scope blocks the entire briefing. |
| `denied` | Access failed. Discard any prior private result. No details accompany this status. |

The subject includes its current name, kind, ID, revision, requested app and confirmed scope. Each entry in `scopes` labels its own app. Each `accepted` unit contains the goal or decision, owner review reason and citation. The nested `feedback` field carries the exact original text and its own citation. Each citation identifies project, subject, app, record and revision. Feedback supplies evidence only. The projection omits private attribution, source references, submission tokens, confirmation history and inactive text.

Only explicit replayed supersession changes the accepted revision of a record. Different records remain independent. No trusted relationship currently resolves shared and edition overlap. Both active scopes require review even when the words match or one event came later. The order of scopes and records gives no precedence.

## Bounds

- Alias and key lookup permit 128 applicable confirmed rows. Direct ID selection checks only that ID and stops at two rows to detect duplicates.
- Each journal permits 512 events. The reader loads pages of 256 events in one snapshot. It checks one extra row for overflow. Never replay a truncated prefix. The existing snapshot checks cannot detect a missing final suffix or authenticate a privileged rewrite.
- Sort active records by ascending record ID within each scope. Allow eight whole units and 24 KiB of serialized UTF-8 unit content per scope, excluding the envelope. Skip a unit that does not fit. Count it in `omitted`. Never split a reason, original or citation. Count overlap before applying output limits.

## Local verification

Used the [isolated recipe](combined-checks.md) with a disposable home, file-only Git transport and both generated clients in scratch. Node 26.6.0 and Prisma 6.19.2 used PostgreSQL 17.10 on private Unix sockets. The [database tests](../../lib/build/subject-briefing.db.test.ts) simulated Clerk and request context. They used the real account gate, confirmation service and owner submission service.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{subject-briefing.db,product-memory-store.db,product-memory.db,product-memory,library-history,product-identity,product-identity-contract,product-identity-store.db,product-links,product-links.db,operator-recheck.db,talk-identity.db,access}.test.ts
```

All 107 tests passed with zero skips. Strict TypeScript passed without emit or incremental output. Entry points covered `subject-briefing*.ts`, `product-identity*.ts`, `product-memory*.ts`, `product-links*.ts`, Library history and the Talk identity and operator database tests. Git whitespace checks passed.

- The [Library fixture](library-history.md) used direct owner feedback in both editions. After the rename to Import video, Add source and the prior key reached the original Estio feature. Event 22 carried decision revision 4. It retained the existing source and human notes. Feedback revision 1 preserved spaces and CRLF. Draft 5 stayed inactive. Substo returned its own revision 2.
- Checks excluded superseded, dismissed, draft, adjacent, sibling and foreign guidance. They compared exact citations and private-field exclusions. Reads left nodes, events, control, jobs, discussions and edges unchanged.
- A demotion during a PostgreSQL lock wait denied the pending read. A concurrent subject revision required review. A shared history inserted during a wait appeared only in the next snapshot. Separate table copies exercised collisions, missing positions, altered snapshots, unsupported actors, limits and a missing table.
- The first byte-limit example still fit the budget. A longer synthetic decision now takes that unit over the limit. The test verifies two omissions and eight complete units.

## Remaining work

Free-text ranking, trusted edition exceptions, linked work, release evidence, prompt capture and model receipt remain separate. This read establishes no verified behavior, release state, execution authority or absence of open work. Keep the pilot isolation, compatible-reader and rollback checks in place. No live session, shared database, external service, worker, full build, release integration or deployment formed part of this test.
