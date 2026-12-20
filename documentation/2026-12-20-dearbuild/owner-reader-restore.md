# DearBuild 2.7e3a · Library owner readers after restore

Run this offline check from the committed task root on the Mac. Use Node 26, PostgreSQL 17 and the canonical checkout's installed dependencies. Keep both pinned commits available locally.

```sh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run typecheck nice -n 10 python3 scripts/test-dearbuild-owner-readers.py
```

The [runner](../../scripts/test-dearbuild-owner-readers.py) archives committed sources and follows the [isolated client recipe](../2026-12-19-dearbuild/combined-checks.md). It copies Prisma privately under `/tmp`. The [test](../../tests/dearbuild-owner/reader-restore.test.ts) uses synthetic sign-in and a private PostgreSQL socket. It disconnects clients and restores the entire fixture into a new database in one transaction.

Require exit zero, zero skipped tests and a clean focused strict TypeScript check. Verify the following results before and after restore.

- **Import video** opens by **Add source** with the same ID. The Estio process resolves only in its edition. Workspace responses omit identity history, aliases and prior keys.
- Direct history retains all nine events. Estio cites decision 4 and feedback 1. Substo cites decision 2 and its own feedback 1. Overview, explicit preview and advisory preview agree on the rule, reason and both scoped references. The pending edit stays out. Reads leave the ledger unchanged.
- **Unsupported** applies to `6c601eb026f7f6a8135c8b528bab2b7ccb71accd`. Its generated client reads raw JSON, including private confirmations. It lacks the memory delegate. Its strict parser accepts the page and rejects both managed subjects.
- The positive comparison checks the named reader sources and schema against the [audit](owner-trial-audit.md) candidate `70db2cf203898d841aa44207b1599b82fe2568f6`. Require the reader source match message for this comparison. If files differ, the runner reports the comparison as unverified and still tests the current readers. This compares source files only. It does not run the earlier application binary.

This check cannot establish live access, serving grants, UI behavior or rollback safety. Keep shared writes off. Verify the intended serving and rollback binaries separately.
