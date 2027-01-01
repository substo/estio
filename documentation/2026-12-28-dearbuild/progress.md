# DearBuild acceptance · 28 December 2026

The task started at the fetched release `6cc6bed1e`. The [1 January update](../2027-01-01-dearbuild/work-release.md) covers production through release request 3.
[Handoff](simplification-handoff.md) · [Earlier checks](../2026-12-26-dearbuild/completion-review.md) · Original criteria at `bff199e22:documentation/dearbuild-implementation-plan.md`.

Each number appears once. Verified means a local check within the agreed scope. It does not imply publication.
Of 29 original items, 23 have verification in the agreed scope and six retain open checks.
Partial rows identify the remaining check. The owner selected two isolated projects on one Mac.

| Item | Status | Local evidence and next check |
| --- | --- | --- |
| 3.1 | Verified | The first-party picker supports touch, focus return, keyboard and stable placement. The existing picker comparison stands. |
| 3.2 | Verified | The simpler owner path uses the existing signed-in session and a 90-second intent. Revocation, impersonation, origin and release changes deny Save in tests. One approved save passed through the production proxy. Private Review remained closed. |
| 3.3 | Partial | Browser checks cover control, page and region selection, Back and Escape. Check a physical phone with its software keyboard. |
| 3.4 | Verified | A dropped response and retry left one immutable note. A fresh visit found it. Resize and rename preserved the match. Duplicate controls required reattachment. |
| 3.5 | Partial | A fresh local phone visit reopened the note under Import video. Correction tests preserved the original. Request 3 still rejected unconfirmed inventory records. Verify filing and reopening on the next approved release. |
| 1.3 | Verified | Product and Work scope tests separate private outcomes from shared features and tolerate renames. |
| 1.6 | Partial | Repeated inventory kept existing data. The source graph traced import to Studio records. Compare a fresh reviewed inventory against the next accepted revision. No Atlas writes. |
| 2.1 | Verified | The authority and project tests rejected foreign events, replaced accounts and revoked membership. The pilot stays isolated. |
| 2.2 | Verified | Renames preserve IDs. Inventory rejects unexplained moves. Ambiguous links require review. |
| 2.3 | Verified | Current decisions require explicit replacements. Conflicting clocks and evidence from different environments cannot establish a replacement by position. |
| 2.4 | Verified | Phone and desktop Product show Current, Next, Ideas and cited questions. Mixed subjects and uncertain project scope suppress questions. |
| 2.5 | Verified | Search found the current provider in both import orders. Tests covered a genuine miss, a combined service name, failed reads and revoked access. |
| 2.6 | Partial | Synthetic Product, Ask AI and plan requests agreed on the correction. The reader returned no confirmed rule for these topics. Verify consumption by a fresh authorized T3 run separately. |
| 2.7 | Verified | The Library and briefing tests cover duplicates, human notes, prior choices, edition conflicts and foreign records. |
| 1.2 | Verified | Local owner navigation covers Home, Product, Chats and Work. Existing links remain available. |
| 4.1 | Partial | Task detail groups owner follow-ups with stage, result and next step. Imported tasks keep their existing authority. Require a receiver acknowledgement before claiming external delivery. |
| 4.2 | Verified | Local tests exercised corrections, uncertain delivery, independent review, push permission, publication, settlement and pinned work. No live organization actions. |
| 4.3 | Verified | The phone recorded a routing correction separately from delivery. Competing destinations required one question. The offline archive recovered the original reference. |
| 1.1 | Verified | Worker tests refused wrong origins, dirty checkouts and stale revisions. Only an authorized inventory can reconcile. |
| 1.4 | Verified | Old and future relay heartbeats remove access. Settings separates Studio Companion, the project reader and the task relay. |
| 1.5 | Verified | The disposable recovery rehearsal used fake service controls and checked backup, restart, pending work and rollback. No Mac service changed. |
| 4.4 | Verified | Manifest and ancestry tests cover inclusion, outside changes, repeated observations, failed reads and rollback. |
| 4.5 | Partial | Local impact tests separate consumer paths and verified behavior. Confirm signed runtime evidence for the actual release separately. |
| 4.6 | Verified | Research tests enforce an approved gap, scoped citations, daily limits and withdrawal. No live model or research job ran. |
| 5.1 | Verified | Disposable repositories covered empty and existing projects, directory bindings, overlapping names and paused setup. |
| 5.2 | Verified | Owner, reviewer and connector tests covered exact scope, rotation, stale activation and access loss during use. |
| 5.3 | Verified | Local HTTP and MCP clients negotiated permissions. The second harness used simulated responses. Read-only access could not register work. |
| 5.4 | Verified | The console checked scoped selection, links, export, retention, disconnect and stale windows. |
| 5.5 | Verified | Restore preserved receipt ownership and revocations. Recover in a paused project, reconcile receipts and review devices before activation. See [project recovery](../2026-12-21-dearbuild/project-service.md). |

## Owner use and rollback

After an approved release, open **Leave feedback** in DearBuild or the unfiltered Estio Library.
Check the Location. Pick **Add source**, an area or **Whole page**. Write the comment and optionally a goal.
Check the filing choice and select **Save feedback**. A confirmed, verified link can preselect a feature.
An owner description needs explicit selection. Incomplete or stale links leave the comment unassigned.
Use **Saved comments** or **Product → Estio → Import video → Filed comments**, then **Locate in Library**.
The preview uses the active Location and current controls. It never clicks the control.
The original remains in the first tab. If enabled, select **Check placement**, choose the corrected control and select **Confirm placement**.
Use **Locate corrected control in Library** for the latest checked revision. The original link still opens the original selection.

The [evidence contract](../dearbuild-implementation-plan.md) permits reviewer-reported observations.
The [private listener](../2026-12-23-dearbuild/review-session.md) stays closed. An observation does not verify behavior or approve work.
The project reader supplied no confirmed simplification rule for either edition. Historical reports supplied no authority.

The new operation defaults off. The release needs the exact Caddy POST matcher and
`DEARBUILD_OWNER_FEEDBACK_ENABLED=1` with existing owner lookup, history and production environment checks.
Filing uses the existing filing permission. No new key, table or service is required.
Disable the new flag to stop capture. Preserve history, filing revisions and receipts.
A server restart invalidates pending intents. Retry with unchanged text to recover a committed receipt.
Check Saved comments before rewriting a draft after an uncertain result.

Broader onboarding and a second physical device remain deferred. No private listener, installation, production change,
live comment, grant, settlement, paid model run or external delivery was authorized or performed.

## Local evidence

**Final result at `9fa40e0fa`** — the isolated archive passed 324 checks in 33 files.
Zero failed, cancelled or skipped. The legacy Prisma migration and restore check passed.
The repeat included the updated middleware inventory, both Caddy upstream ports and the complete local phone journey.

The copied handoff matches the shared original by SHA-256. The task started at the fetched, accepted release.
The application candidate is `21474d4da`. Revision `9fa40e0fa` adds middleware tests only. No schema migration was added.
The source graph at that revision traced both the lazy Library page → picker → form path and
the owner route → Library feedback → note storage path. Both checks produced the same graph digest
`6fe418e37d4f3f6ff6bb276627e9a269bd73e7c0a58bba931569f099b2f7f2cb`.
The browser test checked the dynamic request between those paths.

- The first phone check reached Saved comments and found no **Leave feedback** link.
  The final test uses the real Library list, Add source button, picker, feedback form, owner POST, Saved comments and Product views.
  Chrome emulated touch at 390 px and a shortened viewport. A new desktop session used 1280 px.
  The test simulated Clerk, headers, the serving slot and the Location. It used disposable PostgreSQL.
  It stubbed unrelated record actions. No real customer, device, model, public proxy or live session took part.
- A populated Library tried to load an external thumbnail. The fixture blocked the request.
  Selection and preview now suppress thumbnails and automatic enrichment. The test checks for an import attempt,
  a click on the real Add source control, queued work, chats, routing, guidance, and memory events.
  It drops the first committed reply and checks the same note after retry, tab closure and a new visit.
  A placement correction appends one revision while retaining the original control.
- The [pilot boundary](../2026-12-20-dearbuild/capture-boundary.md) keeps the selection and text local until Save.
  The preliminary request reads the eligible links for the entire page. It carries no chosen target or comment.
  The public operation makes no independent document or pixel attestation. Plain-text checks reject common sensitive pastes.
  Do not include personal data or secrets. Pattern checks cannot identify all private prose.
- Strict TypeScript passed for all 42 changed TypeScript files and their imports with the repository gate.
  The full repository compiler exceeded the default Node heap. A larger run stopped under sustained memory pressure.
  No full application build ran. The working tree uses the registered release dependency link.
- Earlier overlapping runs included 234 passing foundation and isolated-project checks, 22 settings and access checks,
  and seven disposable worker recovery checks. The archive runner later passed the legacy-client restore test.
  The larger UI run passed 86 checks and stalled once at Chrome startup. The affected second-review test passed separately.
  A later timer regression started an extra read during publication. After the fix all 27 owner chat checks passed.
  The first committed archive passed 322 of 323 checks. Its route inventory omitted the new endpoint.
  The revised test covers the exact route, non-Estio hosts, invalid suffixes, account revocation and disabled access.
  These numbers describe separate runs and must not be added together.

The local suite uses [the archive runner](../../scripts/test-dearbuild-combined.py) under the shared typecheck gate.
The [phone test](../../app/(main)/dearbuild/library-feedback.browser.test.ts) and
[authority test](../../lib/build/library-feedback.db.test.ts) exercise the new operation.
[Product](../../app/(main)/dearbuild/feature-outcomes.browser.test.ts),
[Work](../../app/(main)/dearbuild/owner-chat.browser.test.ts) and
[relay access](../../app/(main)/dearbuild/owner-task-access.browser.test.ts) cover the visible changes.
Run the project checks in `scripts/build/projects/*.test.ts` with the local PostgreSQL 17 tools.

## Repeat the candidate checks

Run in zsh from the registered task checkout. Use the repository disk and heavy-work procedures.
The archive reads committed HEAD and generates the current and historical clients in a temporary directory.

```zsh
python3 scripts/local-heavy-work.py status
df -h .
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py \
  lib/build/{worker-admission,library-feedback,review-authority,review-reported-selection,review-note-features,routing-clarification,routing-conditional-handoff,product-memory-store,project-access}.db.test.ts \
  lib/build/{thread-recall,routing-preview,atlas-inventory}.test.ts \
  lib/auth/{host-routing-policy,dearbuild-product-routing}.test.ts \
  scripts/caddyfile-contract.test.mjs \
  scripts/build/chat-settlement.test.ts \
  'app/(main)/studio/_components/'{library-browse.test.tsx,library-auto-enrich.test.ts} \
  'app/(main)/dearbuild/'{status,work-task}.test.ts \
  'app/(main)/dearbuild/'{library-feedback,correct-saved-pin,filed-feature-context,feature-outcomes,outcome-delivery,tracked-threads,owner-chat,owner-task-access,owner-task-second-review,owner-chat-tasks,owner-task-filing,routing-receipt-offline,routing-feedback}.browser.test.ts
```

Keep this checkout for release review. Leave the private gate closed. The standing release keeper owns publication.
After separate authorization, verify one owner comment through the real proxy and the accepted release.
Check the precise feature, original receipt, absence of unintended work and access after reopening.
If the response is uncertain, read Saved comments before another submission.
