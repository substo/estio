# DearBuild 4.3d · Choose a routing purpose in Saved comments

Open a saved Library comment. Choose **Check delivery**, then **Preview routing**. The offline adapter can show one question when independent evidence confirms one to eight purposes. Choose a purpose to request advice. A single option still requires a choice. You can leave the question unanswered.

The view shows the selected purpose with a match, busy discussion or blocked discussion result. It renders all purpose text as plain text. The delivery section keeps the filing revision and its receipt evidence. An earlier attempt takes priority and keeps its original classification. Unknown history asks the owner to check delivery first. Changed or busy reads ask the owner to review the filing and refresh delivery. A missing comment clears the selection. Access denial closes the private view.

Refresh, filing, other comparisons and leaving the view discard the available choices. A late reply cannot restore them. The filing editor keeps its private draft and unresolved filing request through the existing recovery flow.

## Adapter

Only the browser fixture supplies the optional adapter to Saved comments. The delivery view validates every advisory response with the 4.3c browser contract. [Saved comments](../../app/(main)/dearbuild/saved-comments.tsx) · [Delivery view](../../app/(main)/dearbuild/review-note-delivery.tsx) · [Browser contract](../../lib/build/routing-clarification-api.ts)

The offline caller binds the private owner entry before it supplies an adapter. Open one short-lived instance for the comparison and its one answer. Pass the original owner entry to the 4.3c reader on both calls. Map access denial to the existing DearBuild request error. Pass the checked preview request and only `{ choice }` as the answer. Keep discussion metadata, private drafts and evidence in their existing flows. [Private owner entry](routing-owner-clarification.md#private-evidence)

The Workspace still calls Saved comments without the adapter. The preview uses its existing request and response. The adapter can request advice only. A choice starts no work, creates no message, retries no send, writes no record and gives no approval.

## Offline verification

Use the private archive and Prisma procedure with the current schema under the local work gate. Block external fetches and use the offline Chrome flags. [Private Prisma procedure](../2026-12-19-dearbuild/combined-checks.md) · [Offline Chrome flags](locate-saved-view.md#offline-verification)

```zsh
python3 scripts/local-heavy-work.py status
# Run the private candidate script under the gate.
python3 scripts/local-heavy-work.py run typecheck nice -n 18 zsh -f <script>
# In the private candidate:
node --require ./offline.cjs --import tsx --test --test-concurrency=1 \
  'app/(main)/dearbuild/'{routing-clarification,review-note-filing,saved-comments,review-note-features-view,locate-saved-comment}.browser.test.ts \
  lib/build/{routing-owner-preview-api,routing-owner-status-api}.test.ts
```

Include those suites, the adapter fixture, the Locate fixture and Workspace in strict targeted TypeScript with no emit or incremental output. Use `git diff --check` for the integrated change.

The fixtures use synthetic comments, filing evidence and 4.3c replies. The browser cases exercise the existing owner view at 390 × 844 and 1440 × 844. Live authorization, touch hardware, assistive technology and other browser engines are outside the check.

Staged code tree `2f09be92876c3965a9162536de161ac0043661b1` passed all 11 clarification tests with zero skips. Strict targeted TypeScript 5.9.3 passed. The run used Chrome 159.0.8154.108, Node 26.6.0 and private Prisma 6.19.2. Prisma reported its existing `SetNull` warning.

## Combined verification

Six existing browser cases timed out before reaching the new choice screen. Four left the first Workspace read pending. Two expected Saved comments after a failed read. Both the unmodified base `581c89d2` and the task branch reproduced these failures.

The [normal Workspace](../2026-12-19-dearbuild/review-history-view.md) waits for the server to distinguish it from the lookup-only trial. The corrected tests supply that response. The phone test verifies that Saved comments stays hidden during a failed load and pending retry. After a successful retry, opening the dialog triggers its first comment read. A separate case checks that a feature missing from the initial Product list requires a fresh read before inspection. The application access checks stay unchanged.

Combined tree `151f42d9` passed **105 tests with zero skips** and focused strict TypeScript. The run covered the seven suites above, owner lookup, the filing journey and the server clarification tests. Include both `locate-saved-comment.test.fixture.tsx` and `routing-clarification.test.fixture.tsx` for the browser type declarations. Delayed 401 and 403 replies cleared the private view. The browser adapter and the server comparison still ran separately.
