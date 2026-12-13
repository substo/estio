# Knowledge v2 Phase 2 Group D

Group D started at `a3d04c03`. It retains `e412bb54` for saved evidence and `deba8670` for the viewer. The saved-evidence migration now accepts legacy citations with unknown authority. Its resolver checks current access to restricted sources, including when a snapshot supplies the quote.

Ask AI stores the question, requester and scope before it queues work. The conversation reloads its 50 most recent turns. A compatible Mac claims the answer when ready. Each published claim uses the exact text of an approved supporting excerpt. SQL validates the exact Statement, revision, evidence ID and text before it saves the answer. It checks access again when a reader opens the answer or citation. Pending conflicts can lower Known to Uncertain. The panel uses the saved-evidence viewer and offers Learn from a source when evidence is incomplete or absent. Active reads use adaptive refresh. All topics links retain the category filter.

## Database rehearsal

Production listed ten pending migrations from `20261219220000` through `20261219229000`, including Groups A–C. All ten ran in order inside one outer transaction. The rehearsal checked 420 snapshots with zero quote mismatches and zero newly created answer turns. A fresh connection verified that both Group D tables and the answer-list function were absent after rollback. The applied migration ledger count matched the original count. The rehearsal used a one-second lock timeout and a ten-second statement timeout.

## Verification

- Focused, routing-admission and screen tests passed together. 86 passed.
- The Studio routing suite passed on disposable PostgreSQL 17 with pgvector. It covered incompatible and offline Macs, retries, three scopes, wrong values, mismatched and invented citations, attempted edits, conflicts, revocation and historical evidence. All 12 grouped receipt fixtures passed.
- TypeScript passed for the changed production modules. The existing screen fixtures still report six spread-cast diagnostics when included in the type check.
- `npm run build` passed using the release environment with local database placeholders. It generated 110 static pages. Both paths had 34.12 GB free at the release preflight, above the 32.88 GB threshold. The build reported warnings and used the repository's separate type-check configuration.

## Verification limits

The grouped answer check uses the twelve synthetic question phrasings and preselected claims. It verifies the receipt contract and all three outcomes. Live model selection among the candidates remains unverified. The earlier hybrid retrieval run found 51 of 60 candidate citations unsupported for their question. Exact excerpts prevent an answer from changing the cited facts. Relevance still depends on which supported excerpt the model selects.

Screen tests cover form markup, scope controls, outcomes, citation destinations and the focus helper. A signed-in mobile keyboard run and real subscription execution remain for the later acceptance gate. The running companion needs the new answer capability before it can claim queued turns.
