# App architecture · Source evidence on 24 December

## Check a database model

Choose **All editions** in DearBuild. Open **Product → App architecture**. Search for `Prisma/ScheduledMessage`. Open **Used by**. Follow the link to `lib/conversations/scheduled-messages.ts`. Check the first Prisma call at the displayed line.

Search for `Prisma/BuildGuidancePermit`. **Schema only** means the model exists in the checkout but the scanner found no direct use. A database function or another program can still use it. A declaration alone cannot add a feature link, enter an edition path or supply a planning instruction.

Agents can run these commands from the same checkout.

```sh
node scripts/build/source-graph.cjs Prisma/ScheduledMessage
node scripts/build/source-graph.cjs Prisma/BuildGuidancePermit
node scripts/build/source-graph.cjs studio-source-import --to studio/studio_records
```

## Evidence

The [released build](../2026-12-23-dearbuild/architecture-release.md#finish-after-push-and-work-summaries) included three offline programs in the chart. They supplied 27 links. The isolated test reproduced a spurious table link and extra callers. The scanner now excludes both owner rehearsal programs and files ending in `.acceptance.ts` or `.acceptance.tsx`.

The old scanner missed calls such as `(db as any).scheduledMessage.findMany()`. The new scanner follows parentheses, type assertions, non-null assertions and `satisfies` back to the same database identifier. It still requires a recognized receiver and a matching Prisma model.

| Measurement | Released build | Local correction |
| --- | ---: | ---: |
| Catalog features | 40 | 40 |
| Source and data nodes | 2,986 | 3,003 |
| Direct links | 12,500 | 12,572 |
| Prisma models listed | 140 | 160 |

The comparison matched every surviving source, destination and link type. The correction added 99 direct application links and moved six references to earlier lines. It removed 27 test links. The Import video path still used lines 45, 6 and 20. Both scans reported incomplete coverage.

Four models have no direct caller in this scan. The [guidance review function](../../prisma/migrations/20261220040000_dearbuild_guidance_review/migration.sql) uses two of them. The [viewing relay](../../scripts/start-viewing-live-relay.ts) uses PlaybookEntry outside the scanned folders. None of these observations proves that a production process used a table.

## Reproduce the checks

Use a clean checkout with the project dependencies. Run the [scanner tests](../../scripts/build/source-graph.test.ts) and [owner chart journey](../../app/%28main%29/dearbuild/owner-dashboard.browser.test.ts) together.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  scripts/build/{source-graph,chat-task-bridge}.test.ts lib/build/{owner-panels-api,owner-panels.db}.test.ts \
  'app/(main)/dearbuild/'{owner-dashboard,owner-panels,owner-lookup}.browser.test.ts
```

All 79 focused checks passed with zero skips. Strict focused TypeScript passed. Chrome checked the schema-only model, scheduled messages and the Import video path at 390 and 1,440 CSS pixels. Authentication and relay responses were simulated. PostgreSQL used disposable records. The checks did not access a signed-in production session.
