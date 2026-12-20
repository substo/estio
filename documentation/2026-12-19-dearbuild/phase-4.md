# DearBuild Phase 4 — Route work and verify releases

[Implementation plan](../dearbuild-implementation-plan.md) · [Review flow](phase-3.md) · [Release procedure](../release-workflow.md)

## 4.4 — Check release evidence before relying on delivery labels

**Finding at `8f233abc`.** The [original helper](../../lib/build/release.ts) accepted a release timestamp later than a merge as proof of deployment. The [progress view](../../app/(main)/dearbuild/progress.tsx) used that result for the task label. [Needs you](../../app/(main)/dearbuild/workspace.tsx) also used it to filter workflow controls. The new owner briefing and Product overview keep release status unknown.

A disposable local Git repository contained a base commit, a feature child and an independent hotfix child of the same base. Each example used a merge time of 13:00 UTC and a publication time of 13:30 UTC. The check used the actual helper and compared it with Git ancestry. These were synthetic examples.

| Selected release | Contains the feature commit | Existing label |
| --- | --- | --- |
| Feature commit itself | Yes | Merged and deployed |
| Independent hotfix | No | Merged and deployed |
| Earlier base published again | No | Merged and deployed |

### Implementation order

1. **4.4a.** Remove time as proof of inclusion or exclusion. Distinguish an earlier successful deploy action from the current serving state. Keep unknown results neutral. Verify that uncertainty alone cannot offer a new deployment, hide an explicit blocker or trigger work. Preserve manual approvals and all existing action checks.
2. **4.4b.** Read a minimal projection of the committed release on the server. The [release guard](../../scripts/deploy-server-guard.py) publishes revision, build ID, source fingerprint, slot, time and previous identity. It writes history before publishing current state. A history file alone cannot prove publication. Exclude lease tokens and raw manifests from client responses, model input, logs and fixtures.
3. **4.4c.** Compare current publication with the actual web process and artifact. The [deployment script](../../deploy-local-build.sh) publishes after the soak and writes the local marker afterward. The [update check](../../app/api/app-update/route.ts) already compares the marker and process revision. Test missing markers, an old draining slot, a stale browser, a failed switch and a changed manifest during the read. Hold Review on uncertainty. Never change deployment scripts or Caddy to satisfy a read.
4. **4.4d.** Verify ancestry in an authorized complete checkout of the registered repository. Bind the result to the exact merge and release identities. Handle a missing commit, shallow history, unknown repository, timeout or changed release as unknown. Do not fetch, switch or merge as a side effect of a read. Cover repeated publication, hotfix, rollback, external changes and a revert that preserves ancestry.
5. **4.5.** Link release observations to affected Product features and their old and new consumers. Code inclusion alone cannot prove behavior. Record the test or runtime observation separately. Preserve owner decisions when the release changes. Request review of contradictions.

### Repeat after the fix

The local candidate includes [4.4a](release-status.md) from `1b7b1065` as `947d1c88`. A repeat used a fresh Git repository, the same later publication time and the actual status helper. Git verified ancestry independently.

| Recorded revision | Git contains the feature | Task label after the fix |
| --- | --- | --- |
| Feature commit | Yes | Commit matches the recorded release |
| Independent hotfix | No | Release inclusion unknown |
| Earlier base published again | No | Release inclusion unknown |
| Later descendant | Yes | Release inclusion unknown |

The descendant requires 4.4d. Even a match cannot prove that the reviewer saw the feature. Task history preserves earlier successful actions. An unknown result does not add a deployment reminder. Explicit blockers and owner controls remain available.

The offline confirmation check also found that Escape returned focus to the document body. The same issue occurred on the unchanged starting revision. Track focus restoration separately from release status.

## 4.4b and 4.4c — Local release evidence

The [server reader](release-evidence.md) from `4311ee42` entered the test candidate as `60e6c7e2`. It has no application caller. A local match requires the current publication, web process, slot, build ID, source fingerprint and publication marker to agree. The reader preserves the full publication time. It returns unknown during a drain, a switch or a change to the files during the read.

The [deployment script](../../deploy-local-build.sh) publishes after the soak. It writes the marker afterward. The reader holds during that gap. The [guard](../../scripts/deploy-server-guard.py) checks Caddy configuration at publication. This cannot prove which process answered a later request. The [update endpoint](../../app/api/app-update/route.ts) compares the browser's build ID. The same build can appear in more than one publication.

### Repeat publication and Library notes

A temporary extension of the [release tests](../../lib/build/release-evidence.test.ts) used the Review fixture, a synthetic session and disposable PostgreSQL. It passed the checked current identity to the [note projection](../../lib/build/review-note-storage.ts).

1. Project the same Library note twice. Both results matched. Insert one original note.
2. Add a rollback drain marker. The reader returned unknown. The fixture produced no projection.
3. Remove the drain marker and publish the same revision, build, source and slot again. Advance the publication time by one microsecond. The same session submitted the same bytes. Only the capture binding changed in the projected row.
4. Insert with the same project and event ID. The unique constraint refused the duplicate. The original note stayed unchanged. Jobs, discussions and decision events stayed empty.

This test checked the values needed to distinguish a retry. The fixture inserted directly. It did not issue a receipt through the application or verify a live browser. The separate guard fixture exercised an actual bootstrap, publication, rollback and republication against temporary files.

### Remaining checks for Review

- **4.4c1.** Confirm the web account can read the existing private files. Hold on permission errors. Verify the responding route and origin independently of the local link. Test routing changes and old connections. Preserve the guard, lease and access policy.
- **4.4c2.** Bind the original authorized Library document and tab to the exact publication. Check that binding at capture and again when the server saves a note. Test an old tab, a restored page and a newer publication with the same build. Keep the draft on uncertainty.
- **4.4c3.** Test an interrupted save across a switch. Recheck access and publication after waits. Resolve the gap between the last check and commit before opening shared writes. Require a fresh authorized match before returning an original receipt.
- **4.4d.** Check commit containment separately. Preserve the [rollback distinctions](#repeat-after-the-fix) regardless of the observation time.

### Combined checks at 60e6c7e2

All 47 focused Node tests passed with zero skips. Strict targeted TypeScript, 11 guard tests and Git whitespace checks passed. The [combined fixture](combined-checks.md) passed empty, populated, repeated and restored migration checks. Repeating the 2,496-node, 9,458-link and 161-page map changed no records.

The checks used private Prisma clients and removed their temporary copies. The clean unpublished task checkout stays available for integration. It had no application build output. No live system, shared database, full build, worker activation, push or deployment was involved.

## 4.1–4.3 — Route one observation once

- Use an accepted feedback receipt and the verified project, edition, subject and intended outcome. A shared page alone cannot identify a discussion. Keep comments and ideas separate from permission to implement.
- Preview a destination with a short reason. Show competing matches for owner selection. Reuse an eligible discussion or queue a reply while it is busy. Check [destination support](talk-destination.md) before any history access or delivery.
- Bind a dispatch attempt to the event, destination, policy and current worker. Reconcile uncertain sends before any retry. Test duplicate reports, late receipts and loss of the Mac. Pilot only after the owner can inspect, correct and stop routing.

## 4.4a1 — Restore keyboard focus

The [confirmation fix](confirmation-focus.md) from `2d4845f7` entered the candidate as `bbd401af`. The combined workspace tests verified Escape and Cancel at desktop and phone widths. Focus returned to the original button without a command. Removed or disabled controls did not regain focus. A newer dialog kept its focus.

## 4.4d — Distinguish commit ancestry from equivalent changes

The local candidate includes the [ancestry reader](release-ancestry.md) from `0338869f` as `ff9815eb`. The helper has no application caller. Its 15-second deadline and evidence checks can return unknown. No result authorizes a deployment or proves a feature works.

An extra local check used the registered integration checkout and synthetic publication records. It checked the integrated Needs you commit `f941a618`. Git independently confirmed all three answers.

| Synthetic publication revision | Result | Reason |
| --- | --- | --- |
| `ff9815eb` | Contained | The integration commit is an ancestor. |
| `ce2edf50` | Excluded | This revision predates the integration. |
| `d6a39a52` | Excluded | The original change has a different commit ID. |

The original and integrated changes had identical stable Git patch IDs. This example demonstrates why the caller must identify the actual integration commit. Exclusion alone cannot prove that the behavior is absent.

The initial temporary archive omitted application and component files required by two runtime tests. The corrected archive passed 52 tests with zero skips and strict targeted TypeScript. Git whitespace checks passed. All four clean task checkouts remain unpublished and available for integration. None had application build output. Temporary copies were removed. The checks involved no live access, activation, full application build, push or deployment.

## 4.1 — Route a saved Library note

Use the [Library picker](selection-transport.md) as the first source. The stored event ID identifies the original observation. The save receipt confirms storage. A separate routing record must explain what happened next. Keep delivery, owner guidance and permission to edit separate.

### Pilot examples

| Observation or change | Expected result |
| --- | --- |
| “Keep my notes when I import the same video again.” The owner confirms **Import video**. One active discussion covers that exact outcome. | Show the matching discussion and why it fits. Under an approved routing policy, send one reference and the permitted context. |
| A second open discussion covers duplicate imports for a different purpose. | Ask which outcome the owner means. Preserve the unsent note. Never select by latest activity alone. |
| The note suggests a future import option without requesting implementation. | Keep an idea on the feature. Start no discussion or coding task. |
| A clear request has no open discussion. | Offer a new planning discussion under the confirmed feature. Create it automatically only when the owner policy permits planning. |
| The owner changes the feature before dispatch. | Cancel the pending destination. Recompute from the latest confirmed association. Keep both versions for review. |
| The owner corrects a note after a possible delivery. | Show the prior destination and receipt state. Reconcile that attempt before any new send. Never move a private transcript to another feature. |

### Implementation order

1. **4.1a** — Build a read-only routing preview using synthetic observations and open discussions. Require matching project and edition, confirmed subject, compatible outcome and a verified destination. Return a reason for each hold. Treat user prose as data. Use the same result for a repeated input.
2. **4.1b** — Record each event once in the project inbox. Track the owner classification revision, destination, policy revision and delivery attempt separately. Recover missing inbox entries after an interrupted save. Require concurrent consumers to agree on one active attempt.
3. **4.1c** — Exercise the proposed delivery with a simulated harness. Test a busy thread, revoked access, an offline worker, a lost acknowledgement and two simultaneous polls. A restarted consumer must distinguish a known rejection from a possible send.
4. **4.1d** — Show the destination or the one unresolved question beside the original note. Let the owner correct it. Show delivery separately from implementation approval and verified release status.

Keep automatic delivery disabled until the [destination and message checks](talk-destination.md) can verify the actual harness without exposing an unrelated conversation. A closed or renamed thread cannot transfer permission to another one.

### 4.1a — Routing preview results

Local revision `5e9aae8b` integrates `0a43f3e8`. The [preview](routing-preview.md) passed 18 synthetic cases. The [combined checks](phase-3.md#combined-owner-and-agent-checks) repeated those cases alongside the note and briefing tests.

- One verified matching discussion can receive a suggestion. Busy work keeps the same destination pending. A blocked discussion needs attention.
- Two plausible purposes require clarification. A confirmed idea stays an idea. A known delivery cannot create a duplicate.
- A correction after a possible delivery requires reconciliation. Missing coverage cannot justify a new discussion.

The preview has no application caller or delivery permission. The [work reader](routing-work-evidence.md) now checks scoped discussions and open work. The [filing reader](../2026-12-20-dearbuild/association-routing.md) follows the latest confirmed choice. Neither reader independently verifies the desired outcome, thread ownership or delivery history.

## 4.2 — Restart and verify the destination

The [restart rehearsal](../2026-12-20-dearbuild/routing-restart.md) used two competing Node processes and a simulated destination. For each stop, PostgreSQL retained one attempt. Recovery cannot send a prompt. It releases the database locks before inspecting the destination history and checks the owner and attempt again before recording a receipt.

- A stop before dispatch left the request unresolved. An empty destination history did not establish rejection.
- A stop after dispatch without acceptance also left the request unresolved.
- A stop after acceptance left one recoverable receipt. Two new inspectors recorded it once. The later filing correction remained current.

The [inspection test](../2026-12-20-dearbuild/routing-inspection.md) used synthetic [destination metadata](talk-destination.md). It checked the owner and current filing before and after the probe. A correction during the probe invalidated the result. A pending question required an answer. An idle result gave no permission to send.

The current CLI cannot provide this evidence without reading messages. Keep it disconnected. The owner preview must explain a hold when inspection is unavailable. A thread name, page match or filing correction cannot establish ownership.

## 4.3a1 — Explain the current filing before any send

The [private routing preview](../2026-12-20-dearbuild/routing-owner-preview.md) can explain a missing filing, a removed feature choice, an idea or a request with incomplete evidence. It checks the original owner and exact filing revision. A prior attempt takes precedence even after a correction. Read its delivery evidence separately from the advice.

**Example.** An owner first files a comment under Import video and then moves it to Search sources. An uncertain reply for Import video still needs reconciliation. Search sources stays current. Neither filing authorizes another message. An empty local inbox cannot prove that a message never arrived.

The owner interface must drop the preview after a filing change. The service has no live issuer for complete discussion coverage or destination identity. Keep positive suggestions in fixtures until both are available.

## 4.5 — Which features could a release affect?

A change to a Library helper can affect a feature even when DearBuild has no task for that change. The [source comparison](release-impact-preview.md) traces the old and new dependencies separately. The [publication map](../2026-12-20-dearbuild/publication-map.md) supplies the Product links observed on each side.

In the rehearsal, the first observation linked Library to **Add source**. A later observation of the same release found no link. After a correction, the next release linked Library to **Search Library**. Comparing the original observations still showed both links. Starting with the later observation left the earlier feature unknown.

Keep the release time and observation time separate. A missing observation cannot establish an earlier link. A rollback requires a fresh observation, even if the source is identical. The comparison leaves delivery and behavior unverified. It cannot change an owner decision or start work.

## 4.3c — Choosing between discussions with the same title

The [owner clarification check](../2026-12-20-dearbuild/routing-owner-clarification.md) compares confirmed purposes. For example, two discussions can both concern **Import video**. One asks to keep notes on a repeated import. The other asks to show a warning first. Ask the owner which result they want.

A choice applies only to the current comparison. If a discussion changes, compare again. If the matching discussion is busy, wait. If a previous message might have arrived, check delivery first. No answer sends a message or creates a task.

The local service uses temporary memory and simulated purpose confirmations. Up to eight discussions can participate. The owner interface still needs an independent source for confirmed purposes and verified discussion status.

## 4.5c — Recover the earlier map after a restart

In the [private history rehearsal](../2026-12-20-dearbuild/publication-map-storage.md), **Add source** and **Import video** had the same permanent ID. The earlier observation kept its own feature revision and link. A second observation of the same publication recorded a gap. A rollback could not revive the stale link.

Keep the observation ID for each intended capture. Recover a lost reply with the same ID. A new measurement needs a new ID. The usual filtered restore omits the private schema. A missing observation must leave the comparison unknown. Never rebuild a missing link from today's Product list.

Before connecting a caller, verify the private backup, historical verification keys, access rules and independent list of captured IDs. The server must check current authority again. A verified source comparison cannot establish that the feature reached a user or behaved as intended.

## 4.3e — Check a choice before any send

The [combined browser journey](../2026-12-20-dearbuild/routing-choice-journey.md) connected Saved comments to the authorized comparison in a disposable owner session. An owner chose the duplicate warning from two discussions with the same title. The other discussion was busy. The checked result kept the owner's choice and unsent filing draft.

A filing correction during selection made the earlier answer stale. Removing project access cleared the private view. An earlier attempt without a receipt prompted a delivery check instead of another suggestion. The advisory reads left permissions and records unchanged.

Candidate `7d6896e4` passed 130 tests with zero skips and focused strict TypeScript. The run covered the four browser suites for discussion choice, clarification, filing and Saved comments. The nine server suites covered preview, status, purpose selection, inspection, association and conditional handoff. The tests used simulated authority and destinations. Production still lacks independent discussion verification and confirmation of each purpose.

## 4.5d — What an owner can learn from a source change

The [Product dialog](../2026-12-20-dearbuild/publication-summary-view.md) keeps both names for the same feature together. Equal names on separate features stay separate. A missing link on one side leaves that side unknown. An owner can inspect the observation times, revisions and reasons for each possible connection. The dialog makes no claim about live behavior.

The [private summary](../2026-12-20-dearbuild/publication-summary.md) and dialog passed separate checks in the 53-test run at `6b6859b6`. The app supplies no reader. Production hides the action.

**Access changes.** The server withholds observations for both missing history and failed authorization. The future caller must independently verify the original account and session when a result returns. Report a loss of access explicitly. Never infer permission from a missing comparison. The view clears prior results on refresh, edition change, close or an explicit denial. An idle dialog has no independent way to detect a permission change.

## 4.5e1 — What happens if an owner adds the same video URL twice?

The [local observation](../2026-12-20-dearbuild/library-import-observation.md) exercised the Studio importer and PostgreSQL record writes. The combined check at `2f75daf1` repeated the original result. Both editions kept one source per Location and preserved the exact human notes.

A new request for the same URL advanced the record from version 2 to version 3. Repeating the same request kept version 3. The retry called the simulated summary service again. That call cannot tell us whether the live queue would create another job.

The [sample decisions](../2026-12-20-dearbuild/owner-question-first-journey.md) intentionally differ. The result agrees with the Estio example. The Substo example asks for separate sources and has no rule about notes. Neither example specifies retry behavior. Keep the sample conflict separate from Studio requirements. A real decision needs a verified scope, a current citation and explicit criteria before comparison.

All 65 tests passed with zero skips. Focused strict TypeScript and Git whitespace checks passed. The run covered the observation, Studio import and route tests, search, subject and agent briefings and historical summaries. Only the observation exercised the Studio database path described above. Authentication, remote metadata and summary scheduling remained simulated. Production behavior remains unknown.

## 4.5d3 — Compare saved history after a rollback

The [rollback journey](../2026-12-20-dearbuild/publication-summary-journey.md) reloaded stored observations after removing access to the current map. In Estio, one row retained **Add source** and **Import video**. In Substo, the row retained **Browse library**. An earlier Estio reply could not replace Substo. When the rollback evidence was incomplete, Product showed the gaps. The test did not reconstruct a link from current data.

The combined run at `acc45a95` passed 104 tests with zero skips and focused strict TypeScript. It included 102 existing checks and two temporary checks. The suites covered Workspace denial, the Product comparison, rollback, private observation storage and summary contracts. Authentication and publication evidence remained synthetic.

For the two additional checks, a scratch copy of the Product fixture exposed the existing [Workspace read](../../app/(main)/dearbuild/access-boundary.tsx) inside the same access boundary as the comparison. The app code stayed unchanged. Repeat with a 401 at 390 px and a 403 at 1440 px.

1. Hold a Substo result and display the later Estio result.
2. Trigger the independent Workspace read and return the denial.
3. Check that the dialog closes and **Reload DearBuild** receives focus.
4. Release the Substo success. Check that the private labels and comparison action stay absent.

Both checks passed. The [normal Workspace](../../app/(main)/dearbuild/workspace.tsx) schedules a read every 15 seconds. The browser can delay that read. A successful general read does not prove continued access to a separately restricted comparison. The lookup-only trial does not run this poll or expose the comparison. Check owner membership and the original session independently on each comparison request.

## 4.5e2 — Compare each outcome separately

The [comparison reader](../2026-12-20-dearbuild/behavior-comparison.md) found one conflict. The Substo sample decision calls for a separate source on each import. The local test returned the original source. Both Estio checks agreed with the approved sample. The test preserved the notes in both editions. Substo had no stated preference about notes.

The reader distinguishes three cases.

- A confirmed preference and a different measured result give the owner a reason to review that difference.
- A reviewed decision can leave a preference unspecified. Neither sample defines what a retry should do. The owner can still see that the retry left the stored record unchanged.
- Missing or inconsistent evidence leaves the affected result unavailable. It gives no reason for review by itself. Independent results remain visible.

Candidate `ba62bae0` passed 82 checks with zero skips, focused strict TypeScript and Git whitespace checks. The combined run covered the Studio importer and route, local observation, browser data contract, owner lookup, briefings, search and historical summaries. The import and observation file revisions matched the documented example. The fixtures supplied reviewed criteria and local evidence. No live result, decision change or execution followed.

## 4.5d4 — Read a specific pair of observations

The [private comparison action](../2026-12-20-dearbuild/publication-owner-read.md) takes only the action name and edition. The server selects both observations. The owner cannot ask the browser to change the pair. A comparison can show that a source change could affect a feature. It supplies no evidence that the feature ran in production.

At `e6c4cbd0`, 137 checks passed with zero skips. Focused strict TypeScript passed. The combined run used the [isolated procedure](combined-checks.md), simulated sign-in, offline Chrome and disposable PostgreSQL. It included the following checks.

- The [handler tests](../../lib/build/publication-owner.db.test.ts) retrieved the original pair after rollback. The lookup-only trial refused the action. Account, membership or session changes during a read prevented disclosure. Missing or damaged observations supplied no comparison.
- The [Product test](../2026-12-20-dearbuild/publication-summary-journey.md) used the existing test reader. The two temporary denial checks from 4.5d3 passed again. Neither late reply restored the private names.
- The run repeated the owner lookup, comparison contracts, local importer and retained map tests. The browser and handler checks ran separately. The normal Workspace still needed a connection to this action at this revision.

The server needs one dedicated verification key for both observations. A comparison across different keys remains unavailable. Keep the normal memory switch off for the read-only trial. Enabling it also permits ordinary administrator writes.

### Workspace connection and acceptance

1. Advertise the comparison on a normal Workspace read only when the server has valid configuration and verifies the current owner. Omit the field for everyone else. The field only controls visibility.
2. On **Read comparison**, authorize the owner again through the private action. A missing comparison must clear the earlier result. A denial must close private views even if the request finishes late.
3. Remove the action and displayed results when a Workspace refresh fails or loses availability. Reject earlier replies after access returns. A browser can delay refresh. A server check cannot remove information already displayed in a disconnected tab.
4. Repeat the rollback journey through the normal Workspace and both real handlers. Verify that the read-only trial never requests a comparison. Check that selecting an edition makes no change to decisions or work.

## 4.5e3 — Show the preference and the observation together

The [Product dialog](../2026-12-20-dearbuild/behavior-comparison-view.md) compares a repeated import, the original human notes and a retry. The caller must bind the reader to the confirmed Studio feature. A second feature with the same name cannot use that reader. A supported conflict lets the owner inspect the evidence. This review changes no guidance and starts no work.

At `aae950cd`, 66 checks passed with zero skips. Focused strict TypeScript passed. The run covered both Product dialogs, the rollback journey, the owner lookup journey, both server readers and their data contracts. It repeated the two temporary Workspace denial checks from 4.5d3. Some checks overlapped with the earlier run.

The [local importer](../2026-12-20-dearbuild/library-import-observation.md) and [Product screen](../../app/(main)/dearbuild/behavior-comparison.browser.test.ts) ran separately. The screen received synthetic responses. The next check must supply the measured result to the screen through the comparison reader. Identify the sample decision and original feedback by revision. Verify that a missing measurement or a replaced decision removes any unsupported conflict. The production Workspace has no behavior reader.

## 4.5e4 — Check the actual importer result in Product

The [measured journey](../2026-12-20-dearbuild/behavior-comparison-journey.md) connected the local Studio importer, stored sample decisions and Product in offline Chrome. Both editions reused one source and kept the human notes. The original Substo sample requested separate sources. Product listed only that difference. Without the source count, the owner could still see the preference and the notes result. The missing count prevented a review.

### A feature revision cannot identify the current rule

The feature stayed at revision 3 while the test owner replaced Substo decision 2 with decision 4. A new read rejected the obsolete decision and feedback pair. With the new pair, reuse matched the sample. The original decision and feedback remained in history. The comparison made no changes to work or decisions.

At `96a8377d`, a previously loaded dialog still opened details for decision 2 after the replacement. The test recorded this as a diagnostic. The old view offered no writes. The owner had to choose **Refresh comparison** to get the new result.

The combined run at `96a8377d` passed 65 checks with zero skips and focused strict TypeScript. It reproduced the stale review diagnostic. The checks included both comparison dialogs, the measured import, rollback, private comparison authorization and the restored owner lookup. The file citations matched the importer at `031553fa9b5b` and the shared measurement at `f334b8f23d57`. Chrome ran offline. Authentication, remote metadata and summary scheduling remained simulated.

### Acceptance for 4.5e5

- Leave the Substo comparison open. Replace its approved rule without changing the feature. Choose **Review difference** without a manual refresh. Withhold the old details while checking.
- If the same conflict still applies, show it with its citations. If any citation or outcome changed, present the new result first. A different conflict requires another explicit choice.
- Clear old details on a failed check, access loss, a change of edition or a hidden tab. Keep the question and unrelated edits intact. Reject delayed replies from the earlier view.
- Identify the result as the last check. This interaction cannot guarantee continuous updates in an idle browser. Keep the comparison read-only. No background polling or live evidence collection is necessary for this test.

## 4.5d5 — Offer the comparison in the normal Workspace

The [Workspace read](../2026-12-20-dearbuild/publication-availability.md) and [Product screen](../2026-12-20-dearbuild/publication-workspace.md) now use the same availability flag. Only the exact boolean `true` shows **Compare source changes**. The first read-only trial omits it. The server checks the original administrator, active session and pilot membership. It reads no historical observations during this check.

1. Open **Compare source changes**. Choose an edition. Neither step requests the comparison.
2. Choose **Read comparison**. The private request checks access again. The server selects the two observations. Product validates the reply for that edition.
3. Check what happens when the Workspace refreshes. If availability ends or the refresh fails, the comparison closes. A delayed result cannot reopen it. The filter and unsent process draft remain.
4. An explicit 401 or 403 from the comparison closes the entire private Workspace. This also applies after the owner has closed the dialog.

A successful refresh with uninterrupted availability keeps the open result. It does not retrieve the observations again. Use **Refresh comparison** to get the latest server selection. The browser can delay the normal 15-second Workspace check. Loss of membership alone sends no immediate notice to an idle tab.

### Combined verification

At `737bb479`, all 90 tests passed with zero skips. Focused strict TypeScript and Git whitespace checks passed. The [isolated checks](combined-checks.md) included availability, both private handlers, access and account changes, rollback, restored owner lookup, comparison contracts and both browser views.

The server tests used disposable PostgreSQL and simulated sign-in. The Workspace browser tests intercepted HTTP. The separate rollback browser test used its fixture reader. Step 4.5d6 below covers the normal Workspace and both handlers together. No production settings, keys or permissions changed.

## 4.5e5 — Verify the comparison again on each review

The [review check](../2026-12-20-dearbuild/behavior-review-refresh.md) fixed the issue recorded in 4.5e4. With the Product revision still at 3, the owner replaced Substo decision 2. Selecting **Review difference** removed the obsolete citation and withheld the old details. A later read with reviewed criteria for decision 4 showed agreement. No manual refresh was needed to reject decision 2.

The result describes the last completed check. If another conflict remains after a citation or outcome changes, the owner must select it again. A hidden tab closes the details. This feature uses a test reader. The production Workspace has no reader for import behavior.

The combined run at `61844f94` passed 117 checks with zero skips and focused strict TypeScript. It included both Product comparisons, authorization, the Workspace, restored lookup and the measured Studio import. The earlier stale diagnostic is now a required assertion.

A temporary phone test also changed editions during a review at the same Product revision. The delayed Substo result could not replace Estio or open review. The permanent test simulated the browser visibility event and passed. Two additional headless Chrome attempts to freeze and resume the page produced no hidden event, including with focus emulation disabled. They could not verify an actual tab transition. Check this in a visible browser before relying on tab lifecycle behavior.

## 4.5d6 — Compare restored observations from the normal Workspace

The [six new browser cases](../2026-12-20-dearbuild/publication-workspace-journey.md) joined the normal Workspace, its GET handler and the Product memory POST. The test restored the private history schema in the same disposable PostgreSQL cluster. It used simulated Clerk sessions and proxy headers. The test kept the current Product records in place.

Only an explicit request retrieved a comparison. Estio showed **Add source** and **Import video** for the same feature. Substo retained **Browse library**. The rollback comparison showed two uncertain links. The lookup-only trial exposed no comparison action. The checks found no changes to Product, work, guidance or saved observations.

Membership loss alone does not clear an idle result. The next Workspace response removes comparison access. A delayed 403 clears the private Workspace even if the owner closed the dialog first. The focused run passed 45 tests with zero skips, including the six browser cases. This result does not verify live identity or proxy behavior.
