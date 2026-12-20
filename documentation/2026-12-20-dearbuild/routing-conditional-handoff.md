# Library routing — offline conditional handoff

The [rehearsal](../../lib/build/routing-conditional-handoff.db.test.ts) starts from reviewed candidate `eed4d56f`. Keep live delivery disabled. Only this test contains the consumer and transport.

## What the test checks

- The fixture seeds one saved Estio Library observation per scenario and one existing Import video discussion. The owner uses the real [filing POST](association-owner-api.md). The [association reader](association-routing.md) still gives an incomplete [preview](../2026-12-19-dearbuild/routing-preview.md).
- Separate synthetic records attest to prior delivery history, complete work coverage, the precise outcome, scope, policy, a one-use relay grant, worker admission and an idle destination. The owner request grants no unattended authority. Missing or recovered [inbox](routing-inbox.md) evidence cannot establish an unsent event.
- Two consumers make decisions before competing for the first attempt. Only the winner retains a single-use permission in memory. The fake accepts one reference without note text and drops the reply. A fresh consumer after database reconnect cannot resume the send. An exact write replay only reads evidence. Losing the permission before dispatch also leaves an uncertain attempt.
- The fake changes conditions after submission and before acceptance. Corrections, removal, owner or relay revocation, changed policy, worker loss, reassignment, a busy destination and incomplete history prevent acceptance. Without verified rejection, each attempt stays unresolved.
- The fake retains the exact operation, message digest, worker admission, destination, run and receipt. Swapped or conflicting evidence cannot close the attempt. After correction to Search sources, the [owner status POST](routing-owner-status.md) shows revision 2 as current. Late confirmation stays on revision 1 as `superseded`. The original observation, Talk and queue control stay unchanged. No job, guidance or execution starts.

## Reproduce

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>`. Follow [combined checks](../2026-12-19-dearbuild/combined-checks.md) through the legacy client export. Include the [pre-association client](association-owner-api.md#local-verification). Archive the committed candidate or staged tree. Use a private home and temporary directory. Copy Prisma packages privately from the canonical dependencies. Keep dummy URLs, path and generator guards, private Unix sockets and exit cleanup. Never generate through a link.

Run inside that archive with `set -eu -o pipefail`.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/routing-*.ts","lib/build/review-note*.ts","lib/build/subject-discussions*.ts","lib/build/test-postgres.ts","app/api/build/product-memory/route.ts","app/api/build/review-note-association/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-*.test,review-note-association-api.test,review-note-association-api.db.test,review-note-association.db.test,subject-discussions.db.test}.ts | tee result.log
grep -q '^# skipped 0$' result.log
grep -q '^# fail 0$' result.log
```

Code tree `5f258e98b57fb5cc91b45f1dd328d820fb419ad2` passed **109 tests with zero skips**, strict focused TypeScript and Git whitespace checks. Only this record changed afterward. Node 26.6.0 used disposable PostgreSQL 17.10 and private Prisma 6.19.2 clients. All three schemas retained the existing unrelated `SetNull` warning.

## Live gaps

The restart simulation discards consumer state and retains the fake destination in the same process. Disposable table locks and a synchronous append stand in for conditional acceptance. They cannot guarantee atomic delivery across systems. Require independent proof issuers, durable reconciliation across real restarts and restores, and [conditional destination support](../2026-12-19-dearbuild/talk-destination.md) before integration. Transport acceptance proves no agent acknowledgement or approval to edit.

The fixture simulates Clerk and request context. It excludes live proxy and login checks, shared data, T3, workers, providers, full builds and deployment.
