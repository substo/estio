# Knowledge v2 Phase 2 · Batch A evidence

## Production rehearsal

Production runs PostgreSQL 17.6. The read-only preflight found pgvector 0.8.0 available and installed in `public`. The migration role has schema and type usage and ran the cosine operator successfully. Installation requires a superuser on this server.

| Migration | Production result |
| --- | --- |
| `20261219220000_knowledge_v2_lexical_projection` | Backfilled 56 heads with zero projection mismatches. Search coverage matched across all three sampled subjects. One sample had identical ordered hits. The other two changed hits or order with the weighted fields. |
| `20261219221000_knowledge_v2_embedding_index` | Applied after the lexical migration in an enclosing transaction. All six tables had row-level security. Profiles, generations, work and unscoped cosine results all had zero rows. The role checks denied direct access. |

The rehearsals used a one-second lock timeout and a ten-second statement timeout. Both transactions rolled back. Fresh read-only checks confirmed the new tables and cosine function were absent after rollback.

## Grouped lexical baseline

The synthetic evaluation used the shared reader and 12 phrasings. It found support for 7 of 9 expected fact instances at rank eight or better (77.8%). Of 31 retrieved evidence references, 24 did not support the expected facts for that question. This counts candidate citations before answer generation. The run generated no answers.

| Question group | Expected status | Direct recall@8 | Reworded recall@8 | Semantic recall@8 | Unsupported / candidate citations by phrasing |
| --- | --- | --- | --- | --- | --- |
| Production retention | Known | 1 | 1 | 0 | 4/5, 1/2, 0/0 |
| Standard recovery | Known | 1 | 1 | 0 | 4/5, 1/2, 0/0 |
| Invoice availability | Uncertain | 1 | 1 | 1 | 4/5, 0/1, 0/1 |
| Key rotation | Unknown | — | — | — | 5/5, 5/5, 0/0 |

The direct and reworded retention questions surfaced the wrong duration. The same phrasings for recovery surfaced the negated kiosk passage. No result surfaced a fixture passage from the other subject or Location.

## Verification

- Focused Knowledge reader and eval tests passed, 19 total. This includes four new fixture and scoring tests.
- The Studio routing harness passed 80 Node tests and its SQL suites on disposable PostgreSQL 17.10. It applies the real Studio migrations over the CRM test fixture.
- The lexical SQL assertions checked identifier and phrase search, scope, backfill, and write-through changes. PostgreSQL chose the document GIN index over 10,000 representative rows. The indexed leg took 0.024 ms for the selective phrase.
- Local pgvector 0.8.0 matched production. The harness rejected a database with no installed extension, then used pgvector in a separate extension schema. It verified scoped keys, vector dimensions, duplicate writes, stale heads and concurrent generation promotion. The new SQL files and race contain 29 assertion sites, plus explicit rejection checks.
- Strict TypeScript checks passed for the changed eval modules and CLI.
- The full `npm run build` passed after rebasing onto `088d16e6`. It used the release environment with both database URLs replaced by local placeholders.

The canonical release owns deployment. This batch did not deploy or make any paid API calls.
