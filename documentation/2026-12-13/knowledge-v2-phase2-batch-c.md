# Knowledge v2 Phase 2 batch C evidence (2.3a, 2.3b, 2.4a, 2.4b)

Branch `t3/knowledge-v2-phase2-batch-c`, base `bdf372b4`. Nothing is deployed. Phase 2 deploys once, after the whole phase is built.

## Slices

| Slice | Commit | Change |
| --- | --- | --- |
| 2.3a | 9ad5d2d1 | The mutation transaction marks every affected overview dirty: the primary topic, topics that consume the Statement, old and new homes of moves and links, and all ancestors. Covers Add, Revise, Merge, Link, Confirm, Undo, last-child removal and pinned text. |
| 2.3b | 10e20568 | Regeneration waits for a quiet window (45 s, `studio.knowledge_synthesis_quiet`), coalesces by target, waits for children and publishes only when the stamp is current (`studio_knowledge_synthesis_current`). Funding and admission are reused. |
| 2.4a | 20ee08b1 | `category` column on Statement revisions, carried through Add, Revise, Merge and Undo. Labels are reused case-insensitively, with a cap of seven per subject. The agent schema, skill, workflow contract (`ai-workflows.2026-12-13.v22`) and v2 reader carry it. |
| 2.4b | da9c733d | Category chips filter and clear. The reading level lives in the URL, so Back restores topic, level, category and page. The rail keeps a category only for topics that hold it. The refresh timer uses `useBackoffRefresh`. No migration. |

## Migrations (forward-only, no BEGIN/COMMIT)

- `20261219225000_knowledge_v2_affected_overviews`
- `20261219226000_knowledge_v2_batched_regeneration`
- `20261219227000_knowledge_v2_ai_categories`

### Production rehearsal

Ran the three files in order, in one transaction against production, then rolled back. Output redacted.

- All three applied without error. Wall time 4 s.
- Six new functions present. 345 revisions, 329 heads. No categories existed before the run, so no data changed.
- Two `NOT VALID` constraints in schema `studio` exist before and after. They are not from these migrations.
- The `category` column is absent from production after the rollback, as expected.

## Tests

- Routing suite `scripts/test-studio-ai-routing.sh` on disposable PostgreSQL 17 with pgvector: exit 0, "Studio AI routing disposable database tests passed."
  - New SQL suites: `knowledge-affected-overviews-assertions.sql`, `knowledge-batched-synthesis-assertions.sql` (100-Statement batch, two racing workers, delayed obsolete result), `knowledge-ai-categories-assertions.sql`.
  - `knowledge-active-outline.db.test.ts` now runs after migration 227000, because the subject read uses the new `category` column.
- `lib/studio/worker/knowledge-synthesis.test.ts`: 4 of 4.
- `lib/studio/knowledge-agent/tools.test.ts`: 12 of 12.
- `knowledge-screens.test.tsx` (`--experimental-test-module-mocks`, `tsconfig.jsx-test.json`): 41 of 41, five new. They cover chips (populated, selected, clear, stale filter), level carry, rail category rule, phone strip, URL reading level and pagination.
- Type check: no new errors in touched files. Existing errors elsewhere are unchanged.

## Limits

- No signed-in browser run. The mobile, dark and keyboard checks are structural (markup, real links and buttons, existing CSS). The owner gate in 2.10 covers the signed-in run.
- The 1 s cascade fetch loop in `subject-outline.tsx` is older than this work. It runs only during active cascades and is unchanged.
- A topic label link in the All topics view drops the category filter. It opens the topic.
