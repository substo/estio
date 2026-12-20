# Synthetic Library history for DearBuild 2.7a

Use [the fixture](../../lib/build/test-fixtures/library-history.test.data.ts) to create fresh, deterministic journals with the offline 2.3a API. All projects, sources, people, and decisions are synthetic. Import `createLibraryHistory` for the event data and `libraryBriefingCases` for the expected citations.

The Studio subject keeps its permanent ID when **Add source** becomes **Import video**. The renamed identity confirms **Add source** as an alias. The Estio journal preserves the reviewer's exact feedback as evidence. An owner first accepts a prompt before importing duplicates, then replaces it with a decision to reuse the existing source and preserve human notes. The agent's later proposal to replace the source and clear the notes remains a draft.

The query is “Improve how we add videos.” Its fixture identity input uses the confirmed alias in Studio. The [offline tests](../../lib/build/library-history.test.ts) exercise identity resolution and exact-scope replay.

| Query scope | Expected current decision | Expected memory evidence |
| --- | --- | --- |
| `synthetic-library-pilot` / Estio / `synthetic-import-video` | `estio-duplicate` revision 4, reuse the source and preserve notes | `estio-feedback` revision 1 |
| `synthetic-library-pilot` / Substo / `synthetic-import-video` | `substo-duplicate` revision 2, create a separate source | No memory citation. The decision cites a synthetic source snapshot. |

The expected current guidance excludes the older Estio rule, the unapproved proposal, and the other edition's decision. It also excludes the collections decision and the foreign project's conflicting rule. The foreign project shares Substo's subject, record, and event IDs. Feedback can appear as evidence and must stay out of current guidance.

## Remaining verification

2.3b must verify transactional storage and authorized reads. Test project-scoped uniqueness across subjects and editions, cross-project ID reuse, source snapshots, concurrent writes, retries, and restore on disposable data.

2.5 must run the free-text query through authorized retrieval. Verify citation ranking, edition conflicts, omission of forbidden matches, and the result for unknown or unavailable context. Offline replay verifies decision state and scope only. Shipped behavior requires separate release evidence.
