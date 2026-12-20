# DearBuild 4.3b — Choose a discussion by the requested result

Local base `d6023107`. The [server reader](../../lib/build/routing-outcome-choice.ts) has one [offline test caller](../../lib/build/routing-outcome-choice.db.test.ts). No live issuer supplies these facts. The [existing preview](routing-owner-preview.md), HTTP schema and default-off settings stay unchanged.

## Handoff for Saved comments

Start from one original Estio Library comment. Use the exact filing revision from **Check delivery**. Keep the [existing session, selection and refresh rules](routing-owner-preview-view.md). The new result is private advice for a future view. The current POST cannot return it.

For **Import video**, two planning discussions have the same title, page and feature. The owner can distinguish them by their purposes.

| Independent confirmation | What to show |
| --- | --- |
| Keep human notes | Reuse the existing video and keep the notes people added. |
| Prevent duplicate imports | Warn me before importing a video URL that is already in the Library. |
| Both fit | More than one discussion matches. Which discussion do you mean? Show both descriptions in a stable order. |
| Matching discussion busy | Show its purpose and ask the owner to check again later. |
| Question or blocked work on the sole match | Explain the hold. Do not select the other discussion. |
| Possible earlier send | Check delivery first, even after correction or removal. Use the [historical destination](routing-restart.md) for reconciliation. |

Display `explanation` and the approved strings in `purposes`. A choice asks for clarification only. Never use a description or list position as a destination. The result contains no selector, link, original text or external ID. A later selection would require a new authorized comparison and a separately reviewed contract. It cannot send a message, create a discussion, retry or start work.

Clear advice on a wait, edit, change of selection or access failure. Refresh filing and delivery on `changed` or `busy`. Clear the selection on `null`. Treat denial as loss of access. Never retain earlier suggestions after a failed check.

## Evidence and limits

- The [shared owner read](../../lib/build/routing-owner-preview.ts) verifies the original author, pinned session, complete feature comparison, latest filing and attempt history together. It accepts only a current request. The original comment and goal enter the existing comparison check only. No free text supplies a goal or command.
- Each private reader must authenticate its own source and reject conflicting or revoked evidence. The test supplies explicit, expiring confirmations for the project, edition, author, saved event and time, filing revision and exact feature revision. Only verified absence of a send across the event history can clear the delivery hold. An empty local ledger proves nothing.
- Require independent coverage of the entire [work window](association-routing.md), including unrelated discussions. Compare the planning bindings, update times and linked card IDs, states and revisions. The pilot supports up to two discussions with distinct approved purposes. Missing purposes, duplicate labels, additional discussions or incomplete work withhold the choice.
- Check each purpose and online eligibility against the assigned environment, project, worker, admission, policy revision, discussion, thread, assignment and latest run. Use [4.2b](routing-inspection.md) for metadata only. Release database locks before each probe. Recheck the authorized filing, history, work and private evidence after each wait. Pass the verified comparisons to [previewRouting](../../lib/build/routing-preview.ts). Permission for new planning stays withheld.
- The synthetic issuers model independent sources. Equality and expiry checks cannot authenticate those sources or detect coordinated fabrication. Separate observations cannot guarantee a simultaneous view of two changing destinations. Reversed changes between reads, a later update or incomplete restored history can escape detection. Recheck before any future action. The current CLI cannot provide this evidence.

## Local verification

Follow the [candidate-only guards](routing-inspection.md#local-verification) and [private archive procedure](../2026-12-19-dearbuild/combined-checks.md). Check `python3 scripts/local-heavy-work.py status` first. Use `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>`. Archive the staged tree. Copy both Prisma packages privately. Verify the default generator and all resolved paths before validation and generation. Block fetch and allow only local file transport for Git.

```zsh
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-outcome-choice.db,routing-inspection.db,routing-association.db,routing-work-evidence.db,routing-preview,routing-owner-preview-api,routing-owner-status-api,routing-owner-status.db,review-note-history.db,feature-comments.db}.test.ts
```

The fixture uses synthetic sign-in, assignments and metadata. It seeds a disposable PostgreSQL cluster on a private Unix socket. It compares nine tables around the preview reads. Only the fixture sets up records and introduces changes during waits. No live access, real messages, shared data, full build or deployment enter these checks.

Code tree `d5c2ad561bc45d59eaeadbf39b39549a6fa75452` passed **91 tests with zero skips**, focused strict TypeScript 5.9.3 and Git whitespace checks. Only this record changed afterward. The compiler covered the routing inspection, outcome choice, preview, owner readers, association, work evidence, Talk destination, test database and Product memory route. Node 26.6.0 used PostgreSQL 17.10 and private Prisma 6.19.2. Prisma retained the existing unrelated `SetNull` warning.

The first run found a missing fixture binding and an unchecked test result type. The rerun covered both fixes. Swapping the confirmed discussion purposes moved the match to the busy discussion even though its title and ID stayed the same. A revised proposal at the same work stage, a changed destination, expired eligibility or a replaced session stopped the suggestion. An attempt during inspection still took priority after removal. The reads left the recorded data unchanged.

## Combined verification

Local candidate `b05d2acb` passed 191 tests with zero skips on 20 December. This count includes cases from the earlier run. Focused strict TypeScript and Git whitespace checks passed. Both private Prisma clients retained the existing `SetNull` warning.

The comparison asked one question when both purposes fit. A busy match stayed selected for later review. An unanswered question blocked the match. A new attempt during inspection took priority after removal. The earlier destination kept its receipt after a correction. The default HTTP preview could not return a positive suggestion.

The Chrome tests exercised the existing filing and delivery views. Only the server test called the new comparison. No live discussion or message was read or sent. Use the same private setup with these suites.

```zsh
export GIT_ALLOW_PROTOCOL=file
suites=(
  'app/(main)/dearbuild/'{review-note-filing,filing-owner-journey}.browser.test.ts
  lib/build/routing*.test.ts
  lib/build/{talk-destination,review-note-history.db,feature-comments.db,review-note-association-api.db,review-history-api.db,product-memory-api.db,owner-lookup.db}.test.ts
)
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=150000 --test-concurrency=1 --test-reporter=tap "${suites[@]}"
```
