# DearBuild 4.5d5a · Offer a comparison in Product

The normal [Workspace GET](../../app/api/build/route.ts) can add one top-level field, `publicationComparison: true`. Show the action only for this exact value. Remove the action and any prior result when a refresh omits the field. The [Product memory POST](publication-owner-read.md) checks each comparison independently. A GET cannot authorize that request or confirm that either observation exists.

## When the field appears

The [server check](../../lib/build/publication-owner.ts) uses the existing memory switch and the same explicit pair and verification key as the POST. It adds no setting. Keep memory off for the first [lookup trial](owner-lookup.md). The switch also enables normal memory operations.

Only a parameter-free Workspace GET can qualify. The server checks the Estio apex host, forwarded host and HTTPS scheme. A same-origin GET can omit Origin. Next can supply its matching HTTPS listener port because [Caddy sets port 443 for selected POSTs](saved-comments-proxy.md). The POST restrictions stay in place.

The [owner check](../../lib/build/owner-lookup.ts) binds the active Clerk session across the normal administrator lookup. It checks the original Estio account and active pilot OWNER membership before and after the Workspace reads. A changed account version, membership version, session, request or selection suppresses the field. An optional check failure also suppresses it. The normal administrator gate still controls Workspace access.

No valid setup means no extra owner query. The check never reads publication history or writes data. The normal conversation archive still runs under its existing rules. Document, file, conversation, lookup and denied responses keep their contracts. The field can become stale after the final check. An idle client receives no revocation notice.

## Local verification

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) under the local typecheck gate. Start a temporary Git index from `aae950cd52a432491236a391761ec479c4b2d748`. Include only the route, server check and [handler test](../../lib/build/publication-availability.db.test.ts) changes. Verify the [private Prisma paths and generator](guidance-consent-storage.md#local-checks) before validation and generation. These checks need only the current client. Use an empty home, dummy database URLs, blocked fetch and disposable PostgreSQL.

```zsh
node --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap \
  lib/build/{publication-availability.db,publication-owner.db,owner-lookup.db,access,operator-recheck.db,product-memory-api.db}.test.ts
```

Run strict TypeScript without emit or incremental output. Include both routes and the `lib/build/` patterns `publication-availability*.ts`, `publication-owner*.ts`, `publication-summary*.ts`, `owner-lookup*.ts`, `product-memory-api*.ts`, `access.test.ts` and `operator-recheck.db.test.ts`.

The fixture compares each normal Workspace response with the original snapshot. It allows only the extra boolean. It counts owner queries and transactions, removes history permission and checks a real comparison separately. Database locks delay account lookup and Workspace reads while the fixture changes the session, membership, account or selection. The fixture compares stored Product records, edges, jobs, control, conversations, memory, admission and sealed observations before and after the checks.

Code tree `8d8838ffa3d93fc4bfa910dd2daed6bfa6d0dc5b` passed **53 tests with zero skips**, strict targeted TypeScript and Git whitespace checks. This report followed. Node 26.6.0 and PostgreSQL 17.10 ran locally with simulated sign-in. Prisma 6.19.2 retained the existing unrelated `SetNull` warning. The checks used no live service, shared database, provider, browser, full build or deployment.
