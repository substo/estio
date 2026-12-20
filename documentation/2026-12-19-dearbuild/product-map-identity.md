# DearBuild 2.2c1 — Confirmed records in Product

Local task branch `t3/dearbuild-product-map-projection` started this change at `4d35974180f932b1843827c04d199b9f23c2d170`. The [Product map](../../lib/build/features.ts) consumes the [restricted workspace view](product-identity-view.md). The existing Product list and filters use the same fields as before.

## Reading the map

- A feature or process with `primaryArea` retains its stored ID, current name, primary area and explicit edition. A shared record appears in both edition filters. A previous scanner or review default cannot narrow an approved shared record.
- A confirmed record starts in **Ideas** if the snapshot contains no applicable work. The workspace returns at most 200 recent jobs. The existing job states determine **Doing now** and **Done**. None of these labels proves deployment.
- A single explicit subject in `nodeIds` gets the job. Repeated references count once. Missing nodes or multiple distinct subjects leave one standalone job entry. The job fragment still resolves through `byJob` and `byId`. For example, a Library job that names Add source still opens the same record after a rename to Import video.
- Story grouping ignores confirmed records. A unique ordinary match still gets the story, including when a confirmed process shares its name. Competing ordinary matches leave a separate story area. Existing job text and file paths may contain older wording. Product receives no approval history, aliases or prior keys.
- Scheduled routes and queue files remain inferred entries. A matching pair keeps its original display key when the route directly imports the queue and their known editions agree or overlap. Otherwise colliding entries use separate file ID suffixes. The ambiguous bare key selects neither. Assigned processes always use their permanent IDs, even when they refer to the same file.
- Current page links on confirmed records require a directed `contains` edge from an active page with overlapping scope. Work touching a page appears separately. A moved page can link to previous work and containment through `history`. The move creates no new containment. The page feature list counts features only. A page entry can link to its contained processes. A direct `uses` relation can also link a feature or page to a process.
- Direct `reads`, `writes` and `uses` links can supply files from compatible resources. A scanner default alone cannot establish resource scope. Source paths and job files remain evidence for technology and inferred process links. They confer no confirmed process identity.

## Local verification

Used the [isolated setup](combined-checks.md) with the canonical dependency link. Generated Prisma Client 6.19.2 from the task schema in scratch only. PostgreSQL 17.10 ran on private disposable Unix sockets. The [database fixture](../../lib/build/product-identity-store.db.test.ts) supplied synthetic sessions and called the operator handler in process.

```bash
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{features,pages,experience,product-identity,product-identity-contract,product-map-identity,workspace-view,product-identity-store.db,retired-pages.db}.test.ts
```

All 61 tests passed with zero skips. The [seven new cases](../../lib/build/product-map-identity.test.ts) include same-name CRM and Studio records, both editions, shared scope, renames, process collisions, missing evidence and historical navigation. The database test checks job links and private field exclusion on the serialized response.

Focused strict TypeScript passed with emit and incremental output disabled. Entry points covered `lib/build/{features*,product-map*,product-identity*,workspace-view*,pages.test,retired-pages.db.test}.ts` and `app/(main)/dearbuild/workspace.tsx`. Git whitespace checks passed.

A separate offline comparison used the tracked app, components and lib source list, the scanner and route-derived nodes with no jobs. The input included 2,441 files and 9,187 import links. Both projections returned the same 53 entries, including 41 inferred processes. The comparison sorted file paths and process links within each entry.

## Limits and next step

The browser has no edge verification metadata. These links support navigation only. A filter cannot authorize a lookup. Resolve reviewed prior keys on the server for a concrete edition in a later task. Carry the resolved ID into conversation planning and recheck scope before a write. Talk still uses its existing context. Keep shared writes disabled through the access audit and [reader rollout](product-identity-store.md).

No UI changes, signed-in browser checks, full build, shared database access, real worker execution, external requests, push or deployment occurred.
