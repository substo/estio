# DearBuild 2.2c2a — Resolve one Product link

Local branch `t3/build-product-link-resolution` starts at `5f058240a1d3b31a8e9a4655b17b10ae7d4957cb`. This step covers the [P2.1 fragment conflict](project-isolation-audit.md) in a disconnected reader. The current browser still uses its old lookup order. No HTTP handler calls this service.

## Server contract

Call [resolveProductLink](../../lib/build/product-links.server.ts) with one of these inputs.

```ts
await resolveProductLink({ app: "estio", hash: "#area:old-library" })
await resolveProductLink({ app: "substo", alias: "Add videos" })
```

The [identity reader](../../lib/build/product-identity-store.ts) checks the interactive Estio administrator and selects the pilot project. It rechecks the account under a shared row lock. One repeatable-read transaction covers that check, the job lookup, confirmed identity and any current display check. The edition limits subject resolution. Jobs belong to the project. No job ID, edition filter or browser map grants access.

Use the [client contract](../../lib/build/product-links.ts) for hash creation and parsing. Supply the entire `location.hash` to the server. It decodes once. The leading `!` is outside the Build ID alphabet. The following examples use the same record ID.

| Fragment | Selection |
| --- | --- |
| `#external-t3:example` | Check the actual project job ID first, regardless of age or state. Then check Product. |
| `#!job/external-t3:example` | Select only that job. |
| `#!subject/external-t3:example` | Select only that confirmed subject in the requested edition. |
| `#job:example` | Keep the entire raw ID. An actual job with this ID takes priority over a standalone display entry. |

Use `productHash({ kind: "subject", id })` or `productHash({ kind: "job", id })` for new links. Permanent IDs retain the 120-character Build limit. Generated display keys allow up to 512 characters to accommodate prefixes and file suffixes. Alias requests accept up to 160 characters. The reader rejects missing or mixed selectors, malformed fragments, project overrides and caller evidence.

| Result | Meaning |
| --- | --- |
| `{ kind: "job", id }` | The scoped job exists. No job details or permission to operate on it follow. |
| `{ kind: "subject", id }` | The [identity resolver](product-identity.md) matched a permanent ID, approved key or approved alias. |
| `{ kind: "display", id }` | Open only this exact ordinary or generated entry in the current map. Unknown edition labels on generated entries convey no edition evidence. |
| `{ kind: "review" }` | Stop automatic navigation. Examples include competing aliases, an unapproved display name, split process keys and a prior key with a current entry. |
| `{ kind: "unknown" }` | No eligible destination. Do not retry under a different kind or infer a new subject. |

The server builds the [current Product map](product-map-identity.md) only for raw display namespaces. It uses scoped nodes, scoped edges with both endpoints and the latest 200 scoped jobs. It checks the full list for duplicate keys and split processes. A path or story can supply a display entry but cannot prove a subject match. The direct job check selects only the ID and has no window limit. The result excludes candidates, graph evidence, aliases, history, account IDs, approvals, transcripts and job contents.

## Browser and request handler follow-up for 2.2c2b

1. Add a private same-origin handler. Authenticate before reading the bounded body. Reject project selectors in headers, query and JSON with the existing request checks. Pass the original strict query to the service. Return only the destination with private no-store headers. Return generic validation, denial and unavailable responses. Never forward exception details. On a serialization failure, recheck access in a fresh request before showing data.
2. Select a concrete edition for subject lookups. Preserve raw job links when the edition filter is unset. Never use a default edition to settle competing subject matches. Ignore any response after a session, hash, edition, search or map change. Clear private data and cancel pending reveals on denial.
3. Check `productDisplayKey(map, rawKey)` on the complete unfiltered browser map. Require `present` for a display result. Require `absent` for a prior key that redirects to a different subject ID. Stop for review on a conflict or disagreement. Both readers use ascending job ID to settle creation-time ties at the cutoff. A refresh can still change the latest 200. The browser check can only veto navigation. Verify a subject by its exact node ID and approved area in the current view. Never fall back to a job or infer ownership from a name.
4. For a job, use `byJob.get(id)` first. Require one matching entry that actually lists the job. Do not use `byId.get(id)` as a fallback. For older jobs, add a separate authenticated read of one scoped record. Reuse the workspace checks for task scope, approval nodes and conversation links. Return an allowlisted read-only summary and show it separately. Keep the 200-job snapshot unchanged. Handle dropped work explicitly. Never send the raw checkpoint, approval, transcript, lease or scope.
5. Test reload, delayed responses, keyboard access, narrow layouts and safe older-job display before enabling navigation. Keep writes disabled through the [pilot and reader checks](product-identity-store.md). Talk will need its own subject, edition, revision and authority checks.

## Local verification

Used the [isolated setup](combined-checks.md) with the canonical dependency link. Generated Prisma Client 6.19.2 in scratch only. PostgreSQL 17.10 ran on private disposable Unix sockets. The [database tests](../../lib/build/product-links.db.test.ts) simulated Clerk and Next request context. They used the real pilot gate, database account check, external registration function and confirmation service. The [contract tests](../../lib/build/product-links.test.ts) exercised typed links, encoding, malformed inputs and map collisions.

```bash
export DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin
node --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{access,features,pages,product-identity,product-identity-contract,product-identity-store.db,product-links,product-links.db,product-map-identity,workspace-view,retired-pages.db}.test.ts
```

All 67 tests passed with zero skips. An external job and a confirmed feature shared the same ID. The raw fragment still selected the job after 201 newer jobs. Typed links reached each destination independently. Tests covered both editions, an approved rename, conflicting aliases, generated areas, split processes, page links and invalid history. An in-flight lookup failed after administrator revocation. Private table copies admitted hostile foreign rows without changing the original pilot constraints.

Focused strict TypeScript passed for `lib/build/product-links*.ts`, `lib/build/product-identity*.ts`, `lib/build/product-map-identity.test.ts` and their imports. Emit and incremental output were off. Git whitespace checks passed. No signed-in browser, shared database, live worker, external service, full build, push or deployment was involved.
