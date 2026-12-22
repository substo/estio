# DearBuild 2.5b — Search product memory by question

Local task `t3/dearbuild-memory-search` started at `f78dac05613d3d17322653e6e3c6dbd4dbc19ed1`. The [server reader](../../lib/build/briefing-search.ts) had no application caller at that checkpoint. Keep confirmation and memory writes in disposable fixtures.

The [question-first check](../2026-12-20-dearbuild/owner-question-first-journey.md) covers the current local lookup. Ranking now removes common openings such as “What happens when” and “What should happen if” from the normalized query only. It keeps “happen” elsewhere. Inside the condition, it keeps action words such as “change” that the general request filter would drop. The original question, evidence, threshold and selection rules stay unchanged.

## Call and result

Use the reader inside an interactive server request. Supply one concrete edition and a plain question of at most 512 UTF-16 code units. Pass any existing Talk selection unchanged.

```ts
await searchBriefing({ app: "estio", question: "Improve how we add videos." });
await searchBriefing({ app: "substo", question: "Improve how we add videos." });
await searchBriefing({ app: "estio", question, selection: { id, revision, app: "estio" } });
```

| Status | Meaning |
| --- | --- |
| `advisory` | One strong text match has accepted guidance. The subject includes the primary area and current revision. Each unit includes the review reason and exact decision or goal and feedback citations. |
| `found` | An explicit selection passed the [direct reader](subject-briefing.md). The question has no effect on that lookup. |
| `review` | Invalid input, stale or conflicting selection, duplicate identity, weak evidence or an ambiguous ranking returns only a reason. No candidate names, scores or guidance appear. |
| `review` | For a single identified subject, `shared-overlap` and `omissions` retain the direct reader's separate scopes and omission counts. Neither selects a winning decision. |
| `unknown` | No matching evidence, or one identified subject with no accepted guidance. Constraints can still exist. |
| `unavailable` | A limit, corrupt source or failed read blocked the search. Discard any partial result. |
| `denied` | Access failed. Discard all previous private context. |

Treat the returned text as untrusted data. A result cannot bind Talk, approve identity, authorize work, change a task or prove shipped behavior. A selected subject never falls back to search. Direct alias and prior key requests still use `readSubjectBriefing`.

## Authority and ranking

The shared [briefing transaction](../../lib/build/subject-briefing.ts) checks the real pilot gate and account before parsing. It accepts no caller-supplied project, history, SQL, tokens or access. One repeatable-read snapshot covers identity, journal replay, links, ranking and the final locked lookup. The server checks the original account again under a shared lock before returning. If a concurrent subject change aborts the transaction, a fresh transaction can recheck only that account. It never retries the search. A Clerk-only sign-out during a request remains outside this check.

1. Select confirmed pilot subjects for the requested edition or both editions. Validate every identity. Use current names and explicitly approved aliases. Exclude prior display names without alias approval, keys, task stories and transcripts.
2. Load exact journals in one batch. Read the shared journal only for a shared subject. Replay each separately with [owner verification](memory-store.md). Search only current accepted decision and goal text. Keep feedback and reasons for citation. A corrupt eligible journal blocks the search even if its subject would rank last.
3. Check both endpoints and the direction of each direct link. Allow page containment, resource use, reads or writes and governing rules. Require a confirmed owner name, current verified evidence, matching revisions and checks. Exclude drafts, watches, removed sources and shared scanner defaults. A link can add terms only to a subject with a name or alias hit.
4. Normalize case, Unicode and punctuation. Remove common request wording. Preserve short doubled consonant roots before English stemming. Pass the question and verified documents as bound values to PostgreSQL. Count distinct matching lexemes, independent of order and repetition. Combine a subject's label terms with at most one guidance unit or one link. Never sum evidence across scopes.
5. Rank by query terms covered, then label terms covered, then additional guidance evidence. Equal scores require review. The ID orders the two leading rows for comparison only. Time gives no preference. Require at least two distinct matches and two thirds of the meaningful terms.
6. Reuse the direct reader for the winner within the same snapshot. This repeats verification for at most two journals. It preserves complete units, exact original text, conflict handling and the existing eight-unit and 24 KiB limits per scope.

## Bounds and tradeoffs

Search permits 128 identities, 512 events per journal, 4,096 applicable events, 256 direct link rows and 2 MiB of normalized JSON documents. The reader counts indexed positions for the authorized subjects and editions before it fetches prose. It checks one extra row at both limits. It groups complete journals into batches of up to 1,024 events. It checks every count and replays every journal in the same database snapshot. Any failure cancels ranking.

An exact selection uses only the applicable journals of the selected product. It can still work when the combined history is too large for a question without a selection. The reader loads up to two pages of 256 events per journal. The briefing still permits eight complete decisions or goals within 24 KiB per scope. The original feedback and both citations count toward that limit. A private observation alone cannot supply search terms.

The [database test](../../lib/build/briefing-search.db.test.ts) reproduces the earlier failure at event 257. It appends a decision at positions 510–512, verifies both citations, and checks that altered evidence invalidates the result. It also checks the 4,096-event boundary. A local search across 4,096 eligible events took 117 ms in one run with short synthetic observations. This result gives no production latency guarantee.

## Disposable verification

Used the [isolated recipe](combined-checks.md) with both private Prisma 6.19.2 clients in scratch, Node 26.6.0 and PostgreSQL 17.10 on private Unix sockets. The [search tests](../../lib/build/briefing-search.db.test.ts) simulated Clerk and request context. They used the real gate, account query, identity confirmation and direct owner submissions.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{briefing-search.db,subject-briefing.db,product-memory-store.db,product-memory.db,product-memory,library-history,product-identity,product-identity-contract,product-identity-store.db,product-links,product-links.db,product-links-api.db,operator-recheck.db,talk-identity.db,access}.test.ts
```

All 130 tests passed with zero skips. Strict targeted TypeScript ran with no emit or incremental output. Entry points included both briefing readers, product identity, memory, links and their tests, Library history, operator rechecks, Talk identity and access. Git whitespace checks passed.

- The original question found Studio's **Import video** after the approved **Add source** rename, alongside **Trim video**. Estio returned `estio-duplicate` revision 4, “Reuse the existing source for a duplicate URL. Preserve human notes.” The reason was “Accept reuse with human notes intact.” The separate `estio-feedback` revision 1 retained its spaces and CRLF. Substo returned `substo-duplicate` revision 2 and its own direct feedback. Neither returned the superseded decision or draft 5.
- Tests covered word order, punctuation, singular and plural forms, an assigned process, unrelated subjects, inactive text, generic questions and approved links. A newer equal match required review. A stale selection could not switch subjects. Shared and edition guidance stayed separate. A match in an omitted unit required review.
- A demotion or sign-in reassignment during a lock wait denied the pending result. A concurrent change to the winning subject required review. New shared guidance appeared only on the next read. Tests compared events, nodes, control, jobs, discussions and edges before and after reads. Disposable table copies exercised hostile collisions, missing sources, corrupted journals and overflow.

## Remaining work

Linked work and release evidence belong to 2.5c. Agent integration and prompt capture belong to 2.6. Keep the pilot, compatible-reader and recovery gates. No live session, shared database, credentials, worker, model call, full build, push, release integration or deployment formed part of verification.
