# Knowledge subject removal latency

15 December 2026. This change updates the unpublished subject work-history migration.

Receipt selection builds compact ownership sets once. The blocker check probes inbound foreign keys with typed key fields from the archive. It checks UUID and text columns directly. For JSON, it looks for an archived UUID suffix before it walks the structured value. The exact check still covers raw UUIDs, map keys, `f:` addresses, and `[t:…]` citations in prose.

Confirmation collects the archive once under the Location write lock. It refreshes media ownership after it acquires the object locks. It locks inbound foreign-key targets and rechecks the accounting ledgers before it validates the preview stamp. The full archive recheck remains available if an archive relation lacks the Location write lock. Late job writes use the same reference rules as preview when the Location has reserved addresses.

## Disposable benchmark

PostgreSQL 17.10 and pgvector 0.8.0. Each result is the median of three alternating runs against `9efa8fd4` and the candidate. The tests used READ COMMITTED and disabled JIT. Each run rolled back. Times exclude fixture setup and include deferred constraints on confirmation and restore.

| Fixture | Operation | Baseline wall time | Candidate wall time | Baseline backend CPU | Candidate backend CPU |
| --- | --- | ---: | ---: | ---: | ---: |
| Standard | Preview | 800 ms | 190 ms | 670 ms | 170 ms |
| Standard | Confirm Move to Bin | 711 ms | 178 ms | 700 ms | 170 ms |
| Standard | Restore | 28 ms | 25 ms | 20 ms | 30 ms |
| Longer results | Preview | 1,015 ms | 367 ms | 940 ms | 270 ms |
| Longer results | Confirm Move to Bin | 1,071 ms | 288 ms | 1,040 ms | 270 ms |
| Longer results | Restore | 92 ms | 79 ms | 80 ms | 70 ms |

The standard fixture is `studio/tests/knowledge-subject-bin-performance.sql`. It includes 920 jobs, 340 reviews, 2,300 source units, 300 Statements, 430 evidence rows, and 1,236 media objects. The target includes three child topics, nine Statements, 12 citations and files, and 13 synthesis jobs and reviews.

The longer-results variant kept those counts. It replaced each job and review result's content with 250 generated strings and appended the row number. Each generated string used `'Generated sample ' || md5(n::text) || '. '`. The variant inserted queued, started, and succeeded events for each job. It verified that the archive contained 39 events and that restore returned all 2,760 events. The logical archive was about 418 KiB.

A concurrent build increased wall-time variance. Standard candidate preview ranged from 177 to 220 ms in the comparison above. Backend CPU measurements have 10 ms resolution. Production latency still needs verification.

One instrumented standard run measured 50 ms for baseline receipt selection. Candidate selection fell below the 3 ms logging threshold. The job dependency query dropped from 510 to 52 ms, reviews from 243 to 23 ms, and source units from 309 to 71 ms. The longer-results event query dropped from 294 to 9 ms. These individual measurements include profiling overhead.

## Regression checks

- The full disposable routing suite passed 140 Node tests and all SQL assertions. Its fixture measured 455 ms for preview, 387 ms for confirmation, and 68 ms for restore during the concurrent build.
- The subject removal, work history, and topic and Library SQL assertions passed again after the final catalog change. `git diff --check ae735daa` passed.
- The SQL assertions covered an inbound foreign key on a non-primary key, a table outside Studio, and a non-text Location column.
- They covered nested UUID values and keys, `f:` addresses, embedded citations, escaped UUIDs in legacy JSON, and untyped prose with a UUID.
- Two disposable sessions confirmed that an in-flight cross-Location foreign key stopped confirmation. After the writer committed, a fresh preview reported the dependency and kept its row.
- A conversation checkpoint held the Location write lock. A late job hit that lock during confirmation and the reserved-address check after commit. Restore then succeeded.
