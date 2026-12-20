# DearBuild 4.3a — Preview routing for one saved Estio Library comment

Base `db2b362a`. The [Product memory POST](../../app/api/build/product-memory/route.ts) keeps its existing default-off switch. The [Saved comments preview](routing-owner-preview-view.md) uses this read-only action.

## UI handoff for Sol

1. Offer an explicit check beside the selected original comment. Use the existing [Product memory session](../../app/(main)/dearbuild/product-memory.tsx) and [access boundary](../../app/(main)/dearbuild/access-boundary.tsx). Wait for any filing request to finish.
2. Use the [delivery check](routing-owner-status.md) for this event. Take `status.current?.revision ?? 0` only from a successfully loaded, non-null status. Zero means no journal entry. Removal has its own positive revision. Refresh stale status first.
3. Use [routingPreviewRequest and routingPreviewFor](../../lib/build/routing-owner-preview-api.ts) with the same event and classification revision. Send JSON only to `POST /api/build/product-memory`. Keep selectors out of URLs and headers.

```ts
const classificationRevision = status.current?.revision ?? 0;
const input = routingPreviewRequest.parse({
  action: "preview-review-note-routing", eventId: status.eventId, classificationRevision,
});
const value = await session.request(input);
const result = routingPreviewFor(input.eventId, classificationRevision).parse(value);
```

4. Accept only the latest pending check for this selection and session. On HTTP 200, clear the selection for JSON `null`. Missing events, another author and another edition look identical. Treat malformed responses as unavailable.
5. Label the result as advice. Display `describeRoutingPreview(result)` and the separate [describeRoutingDelivery(result)](../../lib/build/routing-owner-status-api.ts). Use the delivery evidence from this response. A receipt can change without a new filing revision. Refresh conflicting evidence together. Never create a discussion link, open a transcript or offer a send from this response.
6. Discard results on close, refresh, filing, selection or session change. Keep them out of caches, storage, logs, analytics and prompts. Apply late 401/403 denials through the shared access boundary. Close Product memory on 404. Treat 400 as invalid input. On 409 refresh filing and delivery before another explicit check. Clear old advice on any failure.

| Advice | Interpretation |
| --- | --- |
| `unfiled`, `removed` | Choose a feature. Never reuse an earlier filing. |
| `review-filing` | The full comparison or selected link needs review. |
| `idea`, `disposition` | The owner saved an idea or must choose between an idea and a request. Delivery remains unknown. |
| `delivery` | Check a possible send, rejection, confirmation or inconsistent evidence first. The attempt can belong to a superseded filing. |
| `incomplete`, `stale`, `conflicting` | Wait for complete evidence or review changed or inconsistent work. No result establishes an empty search. |

## Evidence and limits

The [reader](../../lib/build/routing-owner-preview.ts) shares one repeatable-read transaction with [owner status](../../lib/build/routing-owner-status.ts). It pins the original administrator, session, Estio scope, active OWNER membership and original author. It checks the exact journal head and delivery history before considering a discussion. The existing private comparison uses the original comment and goal to verify the saved digest. Only the save time and scoped metadata pass to the advisory reader. No Talk title or messages enter the work queries.

The [selected link](association-routing.md) and [work reader](../2026-12-19-dearbuild/routing-work-evidence.md) cannot establish complete coverage, intended outcome, destination identity, readiness or planning permission. An empty inbox cannot rule out delivery. The [4.2b inspection](routing-inspection.md) stays disconnected. No candidate can be inspected with the current harness. Only the [offline fixture](../../lib/build/routing-work-evidence.db.test.ts) supplies independent synthetic evidence for matching, busy, competing and new discussions. The HTTP schema rejects those claims.

A concurrent append can first appear on the next read. The shared Build lock cannot cover a change before acquisition. Recheck after a wait. No preview authorizes delivery, retry, work, spending or release.

## Local verification

Follow [combined checks](../2026-12-19-dearbuild/combined-checks.md) and the [candidate-only guards](routing-inspection.md#local-verification). Check `python3 scripts/local-heavy-work.py status` before running the script through `python3 scripts/local-heavy-work.py run typecheck zsh -f`. Archive the staged tree. Copy both Prisma packages privately from canonical dependencies. Verify the sole default generator and all resolved input and output paths before validation and generation. Use a private home, dummy port-1 URLs, blocked fetch and disposable PostgreSQL Unix sockets.

```zsh
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-owner-status.db,routing-owner-preview-api,routing-owner-status-api,routing-preview,routing-association.db,routing-work-evidence.db,review-note-features.db,review-note-history.db,review-note-association-api.db,review-history-api.db,product-memory-api.db,feature-comments.db}.test.ts
```

Code tree `1d62a97d710cd5fafbfa4a546f81b98adf498364` passed **118 tests with zero skips**, strict focused TypeScript and Git whitespace checks. Only this record changed afterward. The compiler extended the repository configuration with strict mode and no emit or incremental output. It covered the test entry points, the handler, delivery and filed-comment views and their imports. Node 26.6.0 used a private Prisma 6.19.2 client. Validation retained the existing unrelated `SetNull` warning.

- The [handler test](../../lib/build/routing-owner-status.db.test.ts) used synthetic authentication and both real POST handlers. Repeated reads preserved 13 tables. Hiding Talk messages and titles still allowed a check. A session change or membership revocation during a blocked work read prevented disclosure.
- Missing, foreign-author and Substo events returned null. A changed unselected feature invalidated the comparison. Old revisions conflicted. Removal and refiling preserved an earlier attempt and its late confirmation.
- The [browser contract test](../../lib/build/routing-owner-preview-api.test.ts) rejected extra fields, mismatched revisions, incompatible attempt states and unsupported positive claims. The browser bundle had no external imports or server readers.
- These checks exclude live login, browser UI, T3, providers, worker services, shared data, full builds and deployment.

## Integration check

Candidate `64a207fe` combines the owner preview from `c2db4cec` with both guidance proxy rules and the private inspection helper. All 137 selected tests passed with zero skips on tree `faeda00c5bd3ce22e3f5fef9c0fa124cda84476f`. The selection above also included the routing inspection and guidance HTTP database tests. The broader strict TypeScript check passed. The two private Prisma clients retained the existing `SetNull` warning. This run used simulated authentication and disposable PostgreSQL. It did not contact a harness.
