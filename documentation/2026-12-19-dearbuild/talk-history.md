# DearBuild 2.6b2 — Keep the original Talk messages

19 December 2026 · Local branch `t3/dearbuild-talk-transcript-correction` · Base `30878966db1e11395d06cde00a8e07695c3fe4f2`

**Keep live delivery disabled.** This addresses the [transcript failure](phase-2.md#transcript-risk-before-live-delivery). The [agent briefing](agent-briefing.md) remains offline.

## Reproduction

Before editing, I used the existing fake command, the real Talk adapter and server, and private PostgreSQL. I used an 8,000-character playbook, the fixed format, 3,746 memory characters and an 8,000-character question. I compared captured stdin with the complete prompt. I replayed each prompt as a user message and read the stored row.

| Extra synthetic context | Sent | Returned by adapter | Owner characters retained |
| ---: | ---: | ---: | ---: |
| 0 | 21,101 | 20,000 | 6,899 |
| 2,000 | 23,101 | 20,000 | 4,899 |
| 8,000 | 29,101 | 20,000 | 0 |

All three syncs replaced the submitted ID. The last displayed the playbook as the owner's words. The new [round-trip test](../../lib/build/talk-history.db.test.ts) keeps all 8,000 characters and the same ID after the longest send and a separate history poll.

## Storage and relay

- [Talk](../../lib/build/talk.ts) retains each submitted row in `BuildTalk.messages`, including its text, ID, timestamp and sent flag. The existing input validation and 50-message limit still apply. No migration is needed.
- [talkTurn](../../lib/build/t3.ts) hashes the exact UTF-8 input to start or send. The [relay](../../scripts/build-worker.ts) reports the ordered IDs and a dispatch digest with the run ID when available. It prefers a fresh run ID from the command. Without that field, it accepts a single observed new run on a new thread or after a known idle run. This observation can race another sender.
- The server checks the order of the acknowledged IDs. For follow-ups it also checks the digest against the stored messages joined for that send. It records the first ID as the batch ID. A new playbook cannot change an earlier dispatch. History-only polling needs no original question, model or prompt.
- Before clipping, the adapter replaces a long or delimiter-bearing planning user echo with its digest and empty text. The [history reader](../../lib/build/talk-history.ts) checks the run, full digest and batch order. It inserts the stored originals at the matched position. It never splits the prompt. A repeated question needs its own run. A single send can contain several identical questions with separate IDs.
- Missing, duplicate, reordered or mismatched dispatch echoes retain the last transcript and set `plan.historyShortened`. The current page uses its existing shortened-history notice. A complete later read can resolve a delayed echo. If a tail window omits earlier batches, their originals stay ahead of the visible window. If the latest batch is absent, request earlier history. A dispatch without a usable run ID cannot be repaired by guessing from text. Preserve the discussion for review. Do not resend automatically.
- The adapter retains the 20,000-character, 1,000-message and 3 MiB limits. The stored projection drops older remote rows first. It reserves acknowledgement space for pending submissions. If originals alone fill the budget, a new submission requires a new discussion. The separate CLI process output limit still applies.

## Authority and compatibility

Only raw thread messages enter the existing control checks. Display rows, a digest, a split batch and a delimiter suffix cannot supply Start. A shortened report or failed dispatch match cannot approve work, replace a plan or add memory. Observed user messages still enter the replay baseline. A complete, fresh Start requires the preceding saved plan and its matching contents. Execution mirrors keep literal bounded history and their existing read-only rules. The [model](talk-eligibility.md), [subject](talk-identity.md) and [project](conversation-scope.md) checks still apply.

Older receipts lack the optional dispatch field. Preserve available submitted rows and mark uncertain history. Withhold an unbound opening prompt. Existing independent assistant replies and fresh native controls can still work. Earlier syncs may already have destroyed original IDs and text. This change cannot restore those rows or prove a previously stored display copy was accurate. Review old records before use.

Upgrade the server and relay together before resuming delivery. Older strict command readers reject the additional fields. Older writers can replace originals on sync. Preserve the stored rows for rollback to a compatible reader.

The digest checks equality. It provides no authentication. A missing command receipt, process interruption before acknowledgement, simultaneous sends, a false run report or an upstream unmarked partial native message remain outside this proof. No model behavior was tested. Keep the [isolation gates](project-isolation-audit.md#before-live-execution). Phase 2.6b3 must verify destination, thread ownership, worker, current policy and the exact poll, attempt and receipt. Preserve evidence of uncertain delivery before recovery.

## Local checks

Used the [scratch recipe](combined-checks.md) with the canonical dependency link, a temporary home and file-only Git transport. Both Prisma 6.19.2 clients were generated privately. Node 26.6.0 ran serially at reduced priority. PostgreSQL 17.10 ran on disposable Unix sockets. The fixture used only synthetic data and fake executables.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap lib/build/{talk-history,talk-history.db,talk-eligibility.db,talk-identity.db,conversation-scope.db,conversation-claim.db,operator-recheck.db,worker-identity.db,worker-leases.db,worker-admission.db,workspace-scope.db,daily-scope.db,worker-action-scope.db,product-identity-store.db,agent-briefing.db,briefing-work.db,access,build,conversations,talk-policy,t3,product-identity,product-identity-contract}.test.ts
echo '{"extends":"./tsconfig.json","include":["lib/build/talk*.ts","lib/build/t3*.ts","lib/build/conversation*.ts","lib/build/agent-briefing.db.test.ts","lib/build/briefing-work.db.test.ts","lib/build/worker-identity.db.test.ts","scripts/build-worker.ts","app/api/build/**/*.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

**217 tests passed, zero skipped.** Strict targeted TypeScript and Git whitespace checks passed. The staged TypeScript files matched the scratch copy.

The tests cover first and later sends, literal delimiters, Unicode, CRLF, repeated questions, a concurrent submission, missing evidence, delayed history, replay after pause, control injection, legacy history, limits and mirrors. No real product command, live request, worker process, shared database, full build, push, release integration or deployment ran.
