# Knowledge subject Bin performance

15 December 2026. The unpublished work-history migration now checks structured values, map keys, and typed citation tokens. PostgreSQL reuses the query plan for the JSON walk. The blocker check probes each inbound foreign key with archived parent keys. It still discovers foreign keys through the catalog and checks across Locations.

Confirmation takes the Location and object write locks before it validates the final archive. It explicitly locks inbound foreign-key targets and archived rows that lack the Location writer lock. It passes the checked archive to the impact calculation and uses the same rows for the transfer. Restore checks all recorded erasure addresses in one pass through the archive.

## Disposable PostgreSQL 17 results

The fixture used PostgreSQL 17.10 and pgvector 0.8.0. It seeded 920 jobs and 340 reviews with about 5 MiB and 2 MiB of logical JSON, including unrelated long text and nested data. It also seeded 2,300 source units, 430 evidence rows and citation snapshots, 430 media links, 1,236 media objects, 300 Statements, and 360 command receipts.

The target contained the subject root, three child topics, nine Statements, 12 citations and frames, and 13 paired synthesis jobs and reviews. The fixture timed three READ COMMITTED runs per version. It checked the returned impact, archive, unrelated rows, restored snapshots, and media. Confirmation and restore timings include deferred constraint checks. The transaction rolled back each run.

| Operation | Baseline `183145ae` median | Updated migration median |
| --- | ---: | ---: |
| Preview | 781 ms | 454 ms |
| Confirm Move to Bin | 905 ms | 525 ms |
| Restore | 18 ms | 20 ms |
| All three operations in one transaction | 1,704 ms | 1,030 ms |

Times exclude fixture setup. Restore stayed below 33 ms in these runs. This fixture did not reproduce the live timeout. The timing result applies to disposable data and does not establish Harbour Library performance.

Run `bash scripts/test-studio-ai-routing.sh` with PostgreSQL 17 and pgvector available. It runs `studio/tests/knowledge-subject-bin-performance.sql`, which checks the three operations against a 10-second total.

The final routing suite passed 140 Node tests and all SQL assertions. Its fixture measured 450 ms for preview, 475 ms for confirmation, and 16 ms for restore. The focused Knowledge screen, Bin purge, and saved transcript citation suite passed 73 tests. The shell syntax check and `git diff --check ae735daa` passed.
