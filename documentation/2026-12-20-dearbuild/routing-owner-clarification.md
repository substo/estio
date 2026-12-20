# DearBuild 4.3c — Clarify one saved Library request

The [server reader](../../lib/build/routing-outcome-choice.ts) has one [offline caller](../../lib/build/routing-clarification.db.test.ts). It reuses the [4.3b checks](routing-outcome-choice.md). The existing HTTP preview still cannot offer a choice. No setting, route, table or owner view changed.

## What the owner confirms

1. The original owner confirms a short purpose for a specific planning discussion in a trusted context that identifies that discussion independently. The offline caller simulates this step. The private issuer must reject drafts, conflicting confirmations and revoked records.
2. The same owner chooses the intended result for **one** saved request from a fresh comparison. Even one available purpose requires an explicit choice. An owner can leave the question unanswered.

These decisions give advice only. They cannot send or retry a message, create work, disclose feedback to agents, or approve memory. The original comment and goal stay inside the existing filing checks. Metadata probes receive only the environment, harness project and thread identifiers.

## Private evidence

Create one `createRoutingClarification(readers)` instance per active owner view. Supply the original owner entry and exact preview request to `compare(request, entry)`. Use fresh server authentication on each call. Never accept reader evidence from a browser.

- Require independently verified absence of delivery across the event history, complete coverage of the open work, eligible assignments and [metadata-only inspection](routing-inspection.md). An empty local ledger cannot establish delivery history.
- Require an expiring `confirmedPurpose(talkId)` proof for each discussion. Its value has `state: "owner-confirmed"`, `confirmedBy` equal to the original author, a positive integer `revision` and `text`. Increment the revision for each replacement, including a return to the same words.
- Bind the proof to the project, edition, author, event, save time, filing revision, feature and feature revision. Include the exact discussion, thread, assignment, admission, worker, environment, harness project, latest run and policy revision. Include the work binding with update time and linked job IDs, revisions and states. Include the current discussion row version.
- Keep the entire comparison in server memory. Check the owner, session, membership version, filing, delivery, work and private proofs again before accepting an answer and after each inspection. Release database locks before probes. A replacement under identical discussion keys invalidates the comparison.

The pilot accepts up to eight discussions. Each purpose uses one nonblank line of at most 160 UTF-16 units. Duplicate normalized descriptions withhold the options. Text never identifies a discussion. The reader does not interpret titles, commands, goals or prose.

## 4.3d handoff for Sol

Use the [browser contract](../../lib/build/routing-clarification-api.ts) with an offline adapter. Keep the existing [Saved comments rules](routing-owner-preview-view.md). Keep the private draft separate. Validate each view with `routingClarification`. Use `describeClarification` for the explanation.

| Result | Owner view |
| --- | --- |
| `outcome` | Ask “Which result do you want?” Render each `purpose` as plain text. Keep its opaque `choice` with that option when sorting. |
| `suggest`, `wait`, `blocked` | Show the selected purpose. Explain the match, busy discussion or unanswered question and work hold. Never substitute another option. |
| `history-unknown`, `delivery` | Show the uncertainty. Check delivery first. A correction cannot cancel an earlier attempt. |
| `purpose-unknown`, `stale-choice`, `stale` | Discard all options. Check the confirmed purposes and compare again. |
| Other holds | Show the local explanation. Do not retain earlier advice. |

Pass only `{ choice }` as the third argument to `choose(request, entry, answer)`. Each comparison generates new random keys. Any answer consumes the set, including an invalid answer. A refresh invalidates the previous set. Ignore late responses. Clear choices on edits, waits, selection changes and failures. Refresh filing and delivery on `changed` or `busy`. Clear the selection on `null`. Treat denial as access loss.

The server holds no durable choice. Discard the instance on exit or session change. Row versions support short comparisons only. Sequential observations cannot guarantee a simultaneous view or detect every change reversed between reads. No live issuer, purpose editor, CLI integration or transport exists here. The test proves the checks against synthetic evidence. It cannot authenticate a future issuer.

## Local verification

Use the [private candidate procedure](routing-inspection.md#local-verification) and [isolated database setup](../2026-12-19-dearbuild/combined-checks.md). Check `python3 scripts/local-heavy-work.py status` first. Run the scratch script under `python3 scripts/local-heavy-work.py run typecheck zsh -f`. Archive the staged tree, copy Prisma privately, and check resolved paths and the default generator before validation and generation. Block fetch and permit only local Git file transport.

```zsh
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-clarification.db,routing-outcome-choice.db,routing-inspection.db,routing-association.db,routing-work-evidence.db,routing-preview,routing-owner-preview-api,routing-owner-status-api,routing-owner-status.db,review-note-history.db,feature-comments.db,subject-discussions.db}.test.ts
```

Code tree `c1b74b92330e42ee415a8090c2c05284d67a81ed` passed **113 tests with zero skips**, strict targeted TypeScript 5.9.3 and Git whitespace checks. Only this record changed afterward. Node 26.6.0 used disposable PostgreSQL 17.10 on private Unix sockets and private Prisma 6.19.2. Prisma retained the existing unrelated `SetNull` warning.

The test compared nine tables around advisory reads. Same-title discussions kept separate purposes. Command-like and markup-like text stayed display data. A third option and a new filing under **Search sources** required fresh choices. Revocation, replacement, correction, a changed alternative and a delayed response invalidated old results. An uncertain send took priority even on a replay. Only fixture setup and deliberate fixture changes wrote records. No live calls, shared data, full build or deployment entered verification.

## Combined verification

Local candidate `581c89d2` passed 137 tests with zero skips. The run included the twelve suites above, the filing interface, the filing handler journey and the [single-comment test](one-library-story.md). Focused strict TypeScript and Git whitespace checks passed. The browser cases covered the existing owner flows. The new clarification service ran separately with synthetic evidence.
