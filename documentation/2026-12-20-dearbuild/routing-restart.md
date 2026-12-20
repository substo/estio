# DearBuild 4.2a — Restart after a possible Library delivery

Local task `t3/routing-restart-rehearsal` starts at `713d6f4de3db39809f19b0e960c652d4173883b4`. Keep delivery disabled.

## What survives a stop

The [rehearsal](../../lib/build/routing-conditional-handoff.db.test.ts) files a new request under **Import video** for each case. It uses the original filing POST and the [existing inbox](routing-inbox.md). Two [Node processes](../../lib/build/test-fixtures/routing-process.test.fixture.ts) each check the evidence and prepare a different attempt. Both finish their reservation transactions before the winner can dispatch. Only the winner has a one-use continuation. The fixture kills that process with `SIGKILL`.

The PostgreSQL cluster stays up on its private Unix socket. The [fake destination](../../lib/build/test-fixtures/routing-restart.test.fixture.ts) keeps exclusive, flushed files outside the database. A dispatch contains a reference and its binding. The destination records the accepted run and its receipt separately. Neither the comment, goal, filing prose nor discussion title travels with the reference.

Each restart uses a fresh Node process, Prisma client and simulated Clerk session. The inspector receives a private socket directory and event ID. It has no previous actor, attempt object, receipt or continuation. The test compares destination files before and after recovery.

| Stop point | Dispatches | Acceptances | Owner status after recovery |
| --- | ---: | ---: | --- |
| Attempt committed, before dispatch | 0 | 0 | Possible send, revision 1 |
| Dispatched, before acceptance | 1 | 0 | Possible send, revision 1 |
| Accepted, before reply | 1 | 1 | Confirmed for earlier revision 1 only |

In the last case the owner changes the filing to **Search sources** before reconciliation. The [owner status POST](routing-owner-status.md) shows revision 2 as current. It labels the delivery for revision 1 `superseded`, both before and after confirmation. The correction starts no second send.

## Recovery boundary

Only the offline tests call [reconcileLibraryRouting](../../lib/build/routing-inbox.ts). It pins the original author's Estio owner request and inspects the latest attempt under the existing locks. It releases those locks before the evidence lookup. The reader receives only project, event and attempt IDs.

Require one complete authenticated history. Compare the dispatch with the accepted operation, original destination, worker admission and message digest. Check the run and receipt IDs against the acknowledgement. Match the historical thread digest, Talk, worker, classification, policy and prior history against PostgreSQL. Never select a destination from the corrected filing or current Talk.

The second transaction uses the same pinned authority. It rechecks the exact attempt and appends only a confirmed receipt. A competing identical confirmation returns the existing result. No recovery path can create a marker, attempt, rejection, approval or job. Treat an exception, lost reply or missing record as unavailable. Inspect again under fresh authority. Silence cannot prove rejection.

## Authority still required and 4.2b

The [conditional transport](../../lib/build/test-fixtures/routing-consumer.test.fixture.ts) exists only in tests. Synthetic records stand in for independent history, policy, work coverage, purpose, relay permission, enrollment and destination ownership. The trusted reader must authenticate the issuers and prove complete, immutable history. Matching data alone cannot detect coordinated fabrication or a restore that lost later activity. File writes and disposable table locks cannot guarantee atomic delivery across systems. This rehearsal covers consumer death only.

For 4.2b, require a [metadata-only inspection](../2026-12-19-dearbuild/talk-destination.md). Verify project, environment, assignment, thread, worker admission, checkout, permissions, selected model and effective profile independently. Check active runs and pending questions without reading messages or sending a prompt. Keep unsupported harnesses disconnected. Transport acceptance supplies no agent acknowledgement, work approval, spend permission or release authority.

## Local verification

Run `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>`. Follow the [conditional handoff checks](routing-conditional-handoff.md#reproduce) with a staged Git archive, private home and temporary directory. Apply the [generator guards](guidance-consent-storage.md#local-checks) before every validation and generation. Use the candidate, legacy and pre-association clients only. Include `lib/build/test-fixtures/routing-*.ts` in the focused strict compiler inputs. Keep network fetch blocked in the parent and children.

### Results

Staged code tree `ae6ff47d5725fad05f88da416bd6e8f72a1df896` passed **112 tests with zero skips**, strict focused TypeScript 5.9.3 and Git whitespace checks. Only this record changed afterward. Node 26.6.0 used disposable PostgreSQL 17.10 and private Prisma 6.19.2 clients. All three schemas retained the existing unrelated `SetNull` warning.

- The first run stopped before reservation. A concurrent inbox inspection can block a nonblocking association read. The fixture now waits for both inspections before either read. The original lock checks remain intact.
- All three cases recorded one attempt each. Repeated inspections left the two unresolved attempts on hold. Two fresh inspectors recovered one late confirmation. The destination files stayed unchanged.
- Missing, conflicting and substituted records produced no receipt. The checks included a changed thread, worker, admission, operation, run, message digest and receipt. A failed reader, session replacement and membership revocation prevented confirmation. A revoked owner could not start a lookup.
- The original notes, Talk and queue control stayed unchanged. No job or Product memory event appeared. These checks exclude live login, real destinations, shared data, providers, worker services, full builds and deployment.

## Combined verification

Local candidate `aec7d703` includes the restart operation from `ad9ab3ad` and the [private owner entry](guidance-entry.md). All 154 tests passed with zero skips. The combined run added the guidance HTTP, Talk destination, agent briefing, assignment and Review history API tests to the selection above. Focused strict TypeScript and Git whitespace checks passed. All three Prisma clients validated and generated privately with the existing `SetNull` warning.

The restart cases used real process termination and disposable PostgreSQL. The destination and sign-in stayed synthetic. There was no live worker, message delivery or production database access.
