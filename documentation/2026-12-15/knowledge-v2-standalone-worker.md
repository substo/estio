# Knowledge v2 standalone worker startup

The 00a07523 worker failed before cutover. The Curator imported the shared Location AI router, which loaded the Next.js-only Studio database wrapper.
The router now uses the same Prisma-backed Studio adapter as other standalone Studio code.
The web wrapper keeps its `server-only` marker. The routing gates and SQL calls are unchanged.

- `python3 -B scripts/studio-standalone-startup.test.py` runs the production npm worker command with isolated configuration and a fake loopback database URL.
  The original router reproduced the `server-only` error. The fixed worker logged `studio_not_configured`, handled SIGTERM, exited 0, and left no process group.
  The Companion 84 entrypoint reached its usage check before device setup or provider discovery.
- The import scan found zero `server-only` dependencies in the local module graphs for the hosted worker, Companion 84, and seven related Studio scripts.
- All 38 focused tests passed. The router tests cover current and revoked grants, restricted subjects, Location-scoped reads, personal routes, and paid limits.
- TypeScript included both changed TypeScript files and reported zero diagnostics in them. The repository-wide check reported diagnostics in other files.
- No migration files changed since 00a07523. The prior rollout verified all 29 applied migrations and their checksums, with zero pending or unfinished migrations.
  The serving result and rollback evidence are in [Knowledge v2 progress](../knowledge-v2-progress.md).

The startup fixture covers standalone imports and shutdown. It uses no real database or providers. Configured worker readiness remains a release gate.
The previous Phase 7 preview, build `Nm83Cd18LygJ2JhYfmP_9`, is preserved at `/private/tmp/estio-kv2-worker.MJcPLr/previous-phase7-next`.
