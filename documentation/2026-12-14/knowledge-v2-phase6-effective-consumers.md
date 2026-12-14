# Phase 6.3a effective revisions in coding and draft research

Reproduced the dated orchard fixture on the shared checkout at `36b347ca`. Coding overview, coding topic and draft search each returned revision 5, scheduled for 2099, and the expired 2024 fact. Shared search already returned effective revision 4.

Migration `20261219262000` uses the existing effective revision selection. Coding reads select the revision under the Statement lock. Decision search checks code freshness for the selected revision. Citation reads reopen that revision's saved evidence and label it current. An explicit historical address still reopens revision 3. Coding grants withhold scheduled revisions and continue to check current membership and visibility.

Draft layered search, linked findings, legacy search and the Library evidence picker use current approved text and its own evidence. The Library version check still applies to evidence backed by a Library record. Draft topic briefs and search summaries require current saved dependencies. A stale child blocks a parent summary even before the refresh sweep updates it. An authored pin without citations can be served when its dependencies pass. The management screens still show labeled freshness and history.

## Verification

- Restored the synthetic phase 5 PostgreSQL 17 baseline with pgvector. Applied migrations 57000 through 62000 and reran the original dated reproducer. All three affected reads returned revision 4 and excluded revision 5 and the expired fact.
- The [dated consumer checks](../../studio/tests/knowledge-phase6-effective-consumers-fixture.sql) verify exact quotes, byte ranges, quote digests, older revision access, grant scope, membership, visibility, stale code on a future revision, paging, revoked watches and stale child briefs. The [routing script](../../scripts/test-studio-ai-routing.sh) runs them with the validity fixture on the final schema.
- All 22 MCP transport, active Knowledge screen and draft Assistant database tests passed on the same restored schema. The conflict, editorial and project assertions also passed. The draft tests used saved Library evidence and a simulated model. The focused TypeScript check and 13 agent, consumer and evaluation tests passed.

## Integration and Phase 7

Full routing, build and production rollback checks remain with the release owner. The checkout stays active.

The [Phase 7 baseline](knowledge-v2-phase7-consumer-baseline.md) tracks selected-subject authorization, creation and CRM context, public previews and exact draft citation reopening. Review the initial creation snapshot and script brief context separately. The draft tool still clips quote text for the model and uses the existing observation address.
