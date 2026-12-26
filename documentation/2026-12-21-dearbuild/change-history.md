# Check a change in Work

## Automatic descriptions for platform releases

Open **Work → Recent changes** with **All editions** selected. A **Code changes** title identifies areas edited between two successive publications. Expand it to see the earlier revision and the full list of recognized areas. A task or reviewed description still takes priority. A file change cannot identify an owner decision, establish a feature’s behavior or assign the release to an edition.

The canonical [exporter](../../scripts/dearbuild-release-graph.cjs) classifies up to 512 first-parent commits while Git is available. For merges it uses the difference from the first parent. It exports only fixed area codes per revision. It excludes test files and never exports paths, authors, messages or file contents. A source change can later be reversed in the same range.

The [reader](../../lib/build/release-evidence.ts) checks the build, source fingerprint and parent graph. Work needs every step from the publication back to its immediate predecessor. A repeated revision, rollback, missing predecessor, unknown code or incomplete range keeps the generic platform label. A build without these optional codes keeps its existing publication evidence. The feature adds no model call or database write.

The [Git test](../../lib/build/release-evidence.test.ts) builds a real local merge. The [browser journey](../../app/%28main%29/dearbuild/owner-release-areas.browser.test.ts) checks both screen sizes, edition filters and a refreshed snapshot with an unknown code.


Open **Work** and go to **Recent changes**. Use **Jump to recent changes** when the task list is long. Pending approvals stay visible. A compact list can offer **Browse history**. Use **Older changes** and **Newer changes** to move between pages. Refresh starts at the newest page.

Expand a row for the reason, implementation and checks. **Open task** retrieves the authorized conversation even when it has left the recent chat list. Opening a task starts no work. **Settings → How DearBuild works** explains the differences between a plan, a Product rule and an external report. This guide needs no successful status request.

## A failed check followed by a correction

A task can have several commits in one release. Each row keeps the original edit checks. Expand the row for the separate task verification when a matching result exists. A failed verification stays visible in the closed row. A successful correction cannot replace it. The status reports what the verifier returned. It cannot certify behavior on the live site.

The current browser requests [version 3](release-follow-up.md#follow-a-release-from-home--22-december-2026). It retains the features of `x-dearbuild-release-read: v2`. This includes the earlier read-only recovery for a lost deployment reply. It also lets Work display a verification result. A missing value, v1 or a mixed value omits the verification result. Existing request bodies still work.

The reader checks the next ordinal in the same conversation. It requires an answered verification with matching project, owner generation, account version, edition, initial base and commit. A successful verification that lacks the required child evidence is unconfirmed. A pending check, another plan, an older attempt or a different commit cannot supply a pass.

## Publication evidence

A local commit, a branch push and a request to release have separate timestamps. The time comes from the successful action in that conversation. Only a matching release or verified ancestry supports publication of a task. A later rollback can remove the task from the current release. It does not erase the earlier publication. A second publication has a separate row even if it shares a timestamp. It cannot inherit the original test results. A matching revision does not prove that the behavior still works.

The release keeper reported these historical production results in the owner thread. The descriptions in [owner-release-notes.ts](../../lib/build/owner-release-notes.ts) require a matching revision and build in the local release trail. They cannot create release evidence. Another build of a known revision gets a generic description unless separate evidence identifies it.

| Revision | Build | Change and original acceptance |
| --- | --- | --- |
| `c1f6aa6bd1d5ec033f450518ece523f3e7927e0e` | `uioJutnei93KFt8juWSSp` | Supervised tasks. The chat migration and service checks passed. |
| `1ea22d8c60710d1272b3afe37faef121f6f76453` | `CvWCQ3aT8l5eXHUuijIrM` | One plan and model approval. The private chat list and access checks passed. |
| `bc40a98efbd7e7c09313cee4443ef678bfa0670c` | `fF7ZE8Dw1JAXRVP-9n-Zd` | Link-based edition selection. The signed-in dashboard and private chat list passed. |
| `0eb3d98894f1eb9b2f003e03669774fb1b4b2779` | `5t44mfCZeNpgAW_yyyG24` | Separate Mac profiles and a Substo link to Estio Platform. Companion 115 and the relay both reported recent contact. |
| `4f6b123f7f0b357e4caafdd955b6c5c7b59cbd12` | `KPmqnkc9wuoTpVNw4FiMB` | DearBuild task preferences, follow-up questions and approvals. The signed-in dashboard fit 390 CSS pixels. The Mac relay reported six reasoning options. |
| `a83487859f7c973b1f79e759bb852e5731466635` | `po7Xg-LsIFDzqa2NkuVWR` | Restored Work history on the canonical build. Both post-switch health checks passed. |
| `0be6f4144290d2d7c711d60d47d3591f50d1b80f` | `Zro41UVjWv5xiHNJJq8hM` | The owner granted Mac access separately. Settings reported Full access for new tasks. |
| `65b51f7120fbed3795fe98c097e3e896cffbf19a` | `vbw14fJa2_IvLC0omkt26` | Home opened the original Ask AI review from Needs you on both signed-in layouts. |
| `2730d79e15c89e7eb16000ff83c1d8c81f565df4` | `9qUOJC4zP_FRsKys32Xg1` | [Astra input](../2026-12-23-dearbuild/astra-release.md). The web and Mac agreed on all six models and reasoning levels. |
| `79178d22d26f583e2eb766d7680c8fa5fcc61165` | `1QNkdojuVnCqwAg8o2OZO` | [Model changes and second review](../2026-12-23-dearbuild/plan-release.md). Both health samples passed. |
| `7318669e3c2d2b3aa5ac6aef3b1aa19a0643f935` | `U8_X2WXUDmKoIzTm3t5Oa` | [Architecture and thread settlement](../2026-12-23-dearbuild/architecture-release.md). The migration applied once. |
| `2da871a370e945a4ac2d5c6d630f5321cd61ed31` | `yDIM6zj7eoMGAwJ11sX8r` | [Selected feature paths and restart recovery](../2026-12-23-dearbuild/architecture-release.md). The matching relay passed three idle checks. |
| `474cb9ad6e299b77740b18e98c84e028f4240e36` | `wuHy3c215nH39btZ2BYEj` | Work explains earlier releases. |
| `c74fc44e751d0df1627a540a2444013880bf2534` | `XOKV8KUWlRzmgIm7dZoOQ` | Keep typing in App architecture search. |
| `98a65624b8dd66886f81794cc6aaf9889b471200` | `b8mFas6bvYkDZNawoi7WW` | Reopen a T3 thread from its task. |
| `8403676ea8db9e504c4f7e6af5c431d4e872823e` | `OXVZLzjMtJpQWt6bly8BV` | Find closed tasks that need T3 follow-up. |
| `cb677e73f11d7bbc453a17338f9d0be5f3edfaeb` | `3sL2GRcQsuV8q93CXGe1U` | Find API routes and tables from a feature. |
| `a789cf09d97eca9fb5065ae92e9b40db57ea0bca` | `kG5CkUOVUa5bAGMhwYc0P` | [Trace database calls and check T3 follow-up](../2026-12-23-dearbuild/architecture-release.md#database-links-and-t3-follow-up--24-december). |

The [23 December acceptance record](../2026-12-23-dearbuild/architecture-release.md) covers the five builds through `cb677e73f`. The [catalog journey](../../app/%28main%29/dearbuild/owner-release-catalog.browser.test.ts) uses those revision and build pairs with local times, fingerprints and ancestry. The paired entries describe the original releases only. The older shared Studio release stays visible in both editions.

See [Ask AI tasks](../2026-12-20-dearbuild/ask-ai-tasks.md) and [Mac connections](../2026-12-20-dearbuild/mac-connections.md). The fourth release affected both editions. The others changed DearBuild on Estio. None of these checks ran an AI task. The two older [dashboard acceptance records](../2026-12-20-dearbuild/owner-dashboard-chat.md) remain available independently of this catalog.

### Missing title in Work · 24 December

Before the correction, the Estio filter omitted the release at `a789cf09d`. The unfiltered view showed its revision alone. The fixture reproduced the missing title with the actual revision and build ID. After the correction, the Estio filter showed the six titles in order. The test excluded those rows from Substo. Rebuilding the same revision kept the new occurrence separate. The focused run passed 41 checks with no skips. It used simulated authentication, local PostgreSQL and offline Chrome at 390 and 1440 pixels.

The reviewed edit for `bd532ed2e` describes this correction. A future release must contain that commit before it appears. The local preview omits the task ledger and cannot confirm publication.

### Five missing descriptions · 23 December

The first local replay showed only the two older acceptance records under Estio. All five later builds lacked a matching description. After adding the reviewed descriptions, the same history showed all five in publication order. At 390 and 1440 pixels the owner could open each row with the keyboard. Switching to Substo removed the Estio rows. Another build of the last revision retained a separate entry without its original checks. No chat or relay work started.

The focused suite passed 83 tests without skips using offline Chrome, simulated authentication and disposable PostgreSQL. [Release evidence tests](../../lib/build/release-evidence.test.ts) check the 17 documented pairs, mismatched revisions, mismatched builds and the separate branch closure edit. Only verified ancestry can associate that edit with a future release. These checks do not authorize deployment or change an existing task.

Run from the candidate checkout.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-release-catalog,owner-reviewed-release,owner-release-inclusion,owner-release-window,owner-change-history,owner-task-finish-branch,owner-task-finish-local,owner-task-publication,owner-task-queued-publication,owner-chat-pages,owner-chat}.browser.test.ts lib/build/{release-evidence,release-ancestry,chat-task-checks,owner-chat.db}.test.ts
```

## Prebuilt release evidence on 22 December

The signed-in **Work → Recent changes** list and **Browse history** showed only the two older acceptance records on `4f6b123f7`. The current release was missing. The owner saw the incomplete history warning.

The guarded production inspection matched the canonical green prebuild by revision, build ID and fingerprint. The retained build contained 64 hexadecimal bytes in `.next/estio-source.sha256`. The inline deploy writes one additional LF. The old application, Review listener and operator each required the LF. A direct read of production files was unavailable through the guarded SSH key. We verified the retained artifact against the guard response instead.

Change `2cf927715` accepts the exact recorded digest in either format. Spaces, CR, a second LF and a different digest still fail. The publication marker still requires the complete revision and LF. The fix changes no keys, roles, deployment locks or runtime settings.

The release reader and operator tests reproduced the failure before the correction. Both passed afterwards. A separate local replay copied the canonical prebuild's build ID, fingerprint and ancestry into an isolated slot. With a simulated manifest and process identity the reader found 3,554 commits, including the previous release. The focused run passed 77 tests with zero skips, including release history, owner chat, Review and admission. The operator passed seven tests. Strict TypeScript passed for six changed files and imports with an isolated Prisma client.

The [signed browser journey](../../tests/dearbuild-review-runtime/signed.browser.test.ts) passed 13 tests with zero skips. Chrome opened Work after closing Library admission. Both web slots returned the repeated publication from the synthetic manifest through the actual owner chat handler. Neither created a chat turn. Blue used a final LF. Green used bare bytes. The run used local TLS, simulated sign-in, production-mode Next and disposable PostgreSQL.

Run `python3 -B scripts/deploy-review-route.test.py` for the operator. Run `python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B tests/dearbuild-review-runtime/run.py --reported-browser` for both slots. The browser runner uses the staged Git tree.

The release keeper published `a83487859` on blue at 14:03:29 UTC on 22 December. No new migration ran. The backup, health, version, anonymous access checks and both samples passed. The relay stayed idle.

Signed-in **Work → Recent changes** showed the new platform release first under **All editions**. The six pages held 24, 24, 24, 24, 24 and 8 rows. Newer and refresh returned to the latest entry. Estio showed seven rows, including `4f6b123f7`. Substo showed two and excluded that Estio release. The browser fit a 390 CSS pixel viewport without sideways scrolling. The incomplete warning remains appropriate for the bounded history.

The live build displayed a generic title for its own revision. The next local catalog entry supplies a description only for the verified revision and build ID above. It cannot change the published application until a later release.

## Describe a reviewed edit before publication

The local candidate can describe a change in **Work → Recent changes** on its first verified release. Open the row to read why it changed, how it works and what the edit checks covered. A merge shows the original commit and the release revision separately. Only a linked chat can offer **Open task**. A reviewed edit alone creates no link to Product.

Run `python3 -B scripts/test-dearbuild-built.py` from the committed candidate. The [local preview](../../tests/dearbuild-built/work-preview.ts) shows the first page of new edit titles against the local `release/studio-go-live` tip. It uses Git parents and two simulated releases. It cannot see live tasks, earlier rollbacks or the serving revision. A stale local branch can change the preview. A generic title means that Work may show only the commit ID unless a task supplies a description.

For work outside Ask AI, add one entry to `reviewedEdits` in [owner-release-notes.ts](../../lib/build/owner-release-notes.ts) after the change has a commit. Use its full revision and the applicable edition. Describe the owner outcome and the checks already performed on that edit. Omit private prompts, raw commit messages, rollout claims and unverified results. The [replacement plan](task-questions.md#recover-an-unusable-plan--22-december-2026) is the first example. Merge the description with the change before building.

The server checks the committed release chain. It requires evidence that a release contains the edit and the previous release excluded it. A missing predecessor graph leaves the generic title intact. A matching Ask AI edit takes precedence. An exact build description can still supply separate acceptance evidence. A repeat publication cannot inherit edit checks. A rollback preserves the earlier description. Current inclusion describes Git ancestry only. A deployment alone cannot prove that the relay changed or that a user outcome passed.

The [owner journey](../../app/%28main%29/dearbuild/owner-reviewed-release.browser.test.ts) verified the private handler with disposable PostgreSQL and Chrome at 390 and 1440 CSS pixels. It checked the merged edit, Estio and Substo filters, keyboard access, rollback, repeat publication, and no new work. The [release reader tests](../../lib/build/release-evidence.test.ts) reproduced a missing summary and a reversed timestamp within one millisecond. Both passed after the change. The final focused run passed 73 tests with zero skips and strict TypeScript for five files and imports. The run simulated authentication and publication. It used no production data.

### Task and build checks in the same release

A release can contain an Ask AI task and other changes. The previous reader removed the entire build description when it found a matching task in that release. A shared build could disappear from the summary for the other edition. The local candidate keeps the build checks when both revision and build ID match. It still suppresses a duplicate generic title. Product history includes only the linked task. Only the task row can open the private chat.

The [reviewed descriptions](../../lib/build/owner-release-notes.ts) now include 14 more edits. They cover planning and model settings, subagent checks, failed verification, research findings, Library filing, push recovery and rollback. Each entry describes source checks. It cannot grant permissions or establish which Mac relay is running. The server requires evidence of the edit in the release and its absence in the preceding release.

The maximum page index increased from 26 to 27. The handler still returns at most 24 entries per page. The [coverage test](../../lib/build/release-evidence.test.ts) exercises 512 task rows, 128 releases, two earlier records and 18 reviewed edits. It validates the last page and rejects the next index. The earlier bound rejected the last 12 entries of this 660-entry example.

An offline rehearsal used the 3,611 commits reachable from `a44c2510b` and a synthetic release following `65b51f712`. Work identified 17 of the 18 descriptions as new. The preceding release already contained `541b77910`. No release was published.

The private test copy included the separate Home shortcut from `a2b2652f4`. All 65 tests in 12 files passed with zero skips. Strict TypeScript passed for 125 inputs and their imports. The [browser test](../../app/%28main%29/dearbuild/owner-reviewed-release.browser.test.ts) verified the descriptions of two edits in one release at 390 and 1440 CSS pixels. It checked the reasons, implementation and source checks by keyboard. Switching to Substo hid both Estio edits. The test used offline Chrome, real handlers, disposable PostgreSQL and simulated authorization and release records.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py lib/build/{release-evidence,release-ancestry,owner-chat.db,chat-task-checks}.test.ts 'app/(main)/dearbuild/'{owner-change-history,owner-release-inclusion,owner-release-window,owner-reviewed-release,owner-task-publication,owner-task-queued-publication,owner-chat-pages,owner-chat}.browser.test.ts
```

## Boundaries and verification

The compact summary considers the latest 96 answered implementation, push and release actions and at most 24 entries. The private owner chat action `changes` filters by edition before reading up to 512 successful actions. It checks project, owner, membership generation and current session. A page contains up to 24 changes. The first page reserves space for pending work. A digest binds subsequent offsets to the same owner, scope and results. A changed history invalidates the offset. The owner can refresh without sending a command.

The local trail stops at 128 releases or after its 300 ms traversal allowance. Missing ancestry and truncated evidence can limit the results. The screen identifies incomplete history. The API omits raw prompts and T3 thread identifiers. Generic platform entries remain in All editions.

The [browser test](../../app/%28main%29/dearbuild/owner-change-history.browser.test.ts) tested 390 px and 1440 px, keyboard navigation, five pages, an older Substo task behind 106 Estio tasks, an expired membership, a changed page and access loss. It used temporary release files, real handlers, simulated sign-in and disposable PostgreSQL. The [release tests](../../lib/build/release-evidence.test.ts) cover repeated publications and mismatched builds. See [release follow-up](release-follow-up.md) for the simulated relay, lost reply and rollback checks.

The following focused checks passed at `b51c408da` with 80 tests and zero skips. They used no live service.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry}.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

The seven dashboard cases passed again after adding the Settings guide. Chrome opened and closed the guide by keyboard at both widths with a failed Settings response. The guide caused no requests. A focused strict TypeScript check passed on 179 changed files and imports with a private Prisma client. It excluded the application instrumentation entry point.

## Recovery regression

The first recovery test reproduced a missing failed check. The original edit and its correction both appeared in the merged release. The reader returned only the edit report. The fix attaches the exact following verification when the browser requests it. It keeps older responses unchanged.

The rerun at `f88c82a6d` passed 81 checks with zero skips. This count overlaps the earlier run. The strict check covered 180 changed TypeScript files and their imports, excluding instrumentation.ts. The earlier full build used a different revision. The Prisma client still reports the existing SetNull warning.

```bash
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-dashboard,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-recovery,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry}.test.ts lib/build/release-evidence.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

## Product history

Choose the feature or process in Product. Select the edition for a shared record. Open **Linked chats and changes**. The first page contains up to 50 conversations linked by an explicit selection. This includes [tasks clarified before edits](task-questions.md#choose-a-product-for-an-unclear-plan). The list keeps the original request as the title. Use **Older chats** to find earlier conversations. The list includes questions and tasks. A name match or an advisory answer cannot attach a conversation.

**View linked changes** shows successful edits and their available checks. Open a row to see what changed, why, how and which checks ran. **Open task** shows the original thread. **Back to changes** returns to the expanded row on the same page. **Open in Product** selects the current record in the conversation’s edition. This can change the context for an unsent question. The text stays in the tab.

The private chat handler verifies the active owner and the confirmed Product record on each filtered read. Both reads require one edition. They include earlier revisions of the same stable ID after a rename. They exclude unlinked releases, other features, other editions and work from a previous membership. The 512-action limit applies after this filter. Absence from the list cannot establish that the feature never changed.

The browser checks the returned ID, revision and edition. Each linked chat and change carries its original Product revision. An earlier revision remains readable. Start new work against the current feature. If the record changes during paging, refresh Product and open its current record. The original task, approvals and releases remain unchanged. Clients without the v2 read header keep their previous unfiltered response shape.

The [PostgreSQL and Chrome test](../../app/%28main%29/dearbuild/owner-product-work.browser.test.ts) uses 52 attributed Estio changes, one earlier question, another edition, two unrelated records and a previous membership. It checks three change pages, two chat pages and a rename. A simulated release supplies publication evidence. The test compares every stored chat turn before and after the reads. It sends no prompt to a model.

### Open tasks on Product · 22 December 2026

Choose **Product** and open the feature or process. Choose an edition for a shared record. Under **Next**, **Open Ask AI tasks** shows work from your current membership. **Build jobs** has its own list and evidence. Use **Refresh overview** to check both sources again. The reads can finish at different times.

The first three tasks show their next action or current state. Expand that list for up to 50 tasks per page. Use **Older tasks** to find earlier work. Select a row to open the original conversation. **Open in Product** returns to the current record. The draft stays in this tab. The selected product and edition apply to the next question.

Only an explicit Product selection links a conversation. A rename keeps the permanent ID. Each older task shows its starting revision. Read its details in Chats. Start new work on the current revision. A handoff can stay open while publication evidence is missing. **Linked chats and changes** also includes completed tasks and read-only questions.

The private chat handler accepts `browse` with `kind: "product-tasks"` for release reads v3. It requires the current Product ID, revision, edition and owner access. It filters by membership, edition and Product before selecting open work and applying the page limit. Confirmed publications, declined plans, cancellations and stopped runs leave this list. The request creates no work. The server verifies the owner again when opening the conversation.

The Chrome and PostgreSQL journey exercises 390 px and 1440 px layouts. It opens a second-page task by keyboard, checks focus, returns to Product and switches editions. It verifies the original draft and unchanged chat rows. Separate fixture changes exercise an earlier revision, an unconfirmed publication, terminal states and revoked access. Refresh detects revocation. An idle view can retain its last result until another read.

The first regression run exposed two **Plan from this answer** controls. React received the same key for the plan and pause controls. The pause control now has a separate key on Home and in Chats. The test checks the number of planning controls and browser warnings.

At `217f70d82`, all 80 focused tests passed with zero skips. The scoped TypeScript check covered 260 changed files and imports with a private Prisma client. It excluded the instrumentation entry. Tests used local Chrome, disposable PostgreSQL, simulated sign-in, a T3 fixture and local release records. No production prompt or data change occurred.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-product-work,owner-chat-pages,owner-dashboard,owner-chat,owner-chat-tasks,owner-chat-journey,owner-chat-plan,owner-lookup,owner-lookup-journey,owner-task-relay,owner-task-publication,owner-task-queued-publication,owner-task-lost-reply,product-overview}.browser.test.ts lib/build/owner-chat.db.test.ts
```

## Exclusions and returns · 22 December 2026

Open **Work → Recent changes**. For one feature, open **Product → Linked chats and changes → View linked changes**. Use **Refresh changes** after a release. A task can move to the top again if a release excludes or restores its commit.

Expand **Commit excluded** or **Commit restored** to see the two release revisions and the first known publication. The edit keeps its original description and check results. **Open task** opens the original conversation. **Refresh task** checks the release again. A failed or uncertain release request still needs attention even if a different release published the commit. The read cannot send a deployment request.

### Evidence and limits

The owner read needs both `x-dearbuild-release-read: v3` and `x-dearbuild-release-inclusion: v1` for the extra details. It uses the existing local release trail and the validated Git parent graphs. It checks the selected handoff independently of the visible history page. The response omits internal graph positions, file names, build identifiers and tokens.

The local candidate also requests `x-dearbuild-reviewed-edit: v1`. With all three headers, Work shows the latest exclusion or restoration for an edit described in the [reviewed source catalog](../../lib/build/owner-release-notes.ts). Open the row to compare both revisions with the first known release. The timestamp in the closed row follows the change in inclusion. The original checks stay with the edit. A later build that keeps the edit cannot claim another restoration.

Earlier dashboards still receive the original external rows. A reviewed row has no conversation, Product attribution or task verification. The server still prefers a matching Ask AI task. The two relay recovery descriptions require their own publication evidence. A web release alone cannot establish what runs on the Mac.

The server checks consecutive releases back from the current release. It reports the latest change in inclusion. Restoration requires an earlier known publication before the gap. A missing graph cannot establish absence. Incomplete history can hide a change. Repeated releases that round to the same millisecond keep their manifest order. The server cannot infer the reason for a release or prove that a feature works. For example, a Git revert can retain an earlier commit in the current history.

The [phone and desktop test](../../app/%28main%29/dearbuild/owner-release-inclusion.browser.test.ts) follows two task edits through four publications. A rollback keeps one edit. The next publication restores both. The test reopens the original task, checks the unsent draft and switches editions. It compares all stored turns and verifies an empty relay queue. The [relay tests](../../app/%28main%29/dearbuild/owner-task-relay.test.fixture.ts) check the same exclusion after successful, independent, failed and uncertain release requests.

### Verification

The [reviewed edit journey](../../app/%28main%29/dearbuild/owner-reviewed-release.browser.test.ts) verified the original checks after exclusion and restoration at 390 and 1440 CSS pixels. The previous response format stayed available. Neither edition acquired a new task. The [release reader test](../../lib/build/release-evidence.test.ts) reproduced missing exclusion details before the fix. It also checked missing graphs, reversed times, repeat builds and the two separate relay changes. The test dates for these changes follow the earlier release records.

The local run passed all 41 tests in ten files without skips. Strict TypeScript passed for nine changed files and imports. All five Prisma clients passed validation and generation with the existing SetNull warning. The test used offline Chrome, disposable PostgreSQL and simulated authentication and publication. It did not contact T3 or publish a release.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-chat,owner-chat-tasks,owner-reviewed-release,owner-release-inclusion,owner-release-window,owner-task-publication,owner-task-queued-publication}.browser.test.ts lib/build/{owner-chat.db,release-evidence}.test.ts
```

At `0610931ae`, 98 checks across 23 files passed with no skips. Strict TypeScript passed for 263 changed files and imports with a private Prisma client. The check excluded the instrumentation entry. Tests used local Chrome and PostgreSQL. Sign-in, T3 and release records were simulated.

An initial combined run timed out during the new browser journey. The journey passed alone and on both subsequent combined runs. The cause remains unknown. A separate failing assertion reproduced reversed ordering at equal display times. The final regression checks the order against the publication chain.

```zsh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 15 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{owner-change-history,owner-release-inclusion,owner-chat,owner-dashboard,owner-product-work,owner-chat-pages,owner-chat-tasks,owner-task-relay,owner-task-failed-handoff,owner-task-publication,owner-task-queued-publication,owner-task-lost-reply,owner-task-autonomous,owner-chat-journey}.browser.test.ts lib/build/{owner-chat.db,owner-panels-api,owner-panels.db,release-ancestry,release-evidence}.test.ts scripts/build/{chat-inquiry,chat-delegation,chat-task-bridge,t3-mcp}.test.ts
```

## Earlier commits in Ask AI · 22 December 2026

Open **Guidance used** in a question or plan. **Earlier commits** shows what Ask AI knew when the Mac collected the request. Each distinct commit counts once. The count covers successful implementation steps in other linked tasks for this product and edition. The owner, membership version and account version must match. A match can be an explicit selection or an advisory suggestion. The suggestion does not link the current task.

- **In release** means the release evidence includes this commit in the current revision or its ancestors.
- **Previously published and now outside** requires proof of earlier publication and a current graph that excludes the commit.
- **Unknown** includes work with no publication evidence. Missing history cannot prove that a change was never released.

The server checks earlier revisions of the same feature. It excludes later revisions and this conversation. The new prompt receives only counts for the other tasks. It receives no commit hashes, task names, identifiers or report text from those tasks. A subsequent change can undo a fix without removing its commit from the graph. Use a separate behavior check to confirm the outcome.

The server checks the commit set and inclusion again before it continues a plan. An unrelated release that preserves both leaves approval intact. A rollback during planning holds automatic edits. Compare the earlier and latest counts in the chat. Update the plan before proceeding. A later restore cannot restart a task held at completion. Existing clients can still read older plans. A client must request related work and send `x-dearbuild-linked-commits: v1` to receive the new fields.

The [offline journey](../../app/%28main%29/dearbuild/owner-linked-commits.browser.test.ts) uses a private release graph, disposable PostgreSQL, Chrome at phone width and simulated sign-in and T3. It tests missing evidence, duplicate commits, access and edition isolation, failed edits, an unrelated release, rollback and restoration.

## Explain the history boundary in Work

The owner can see which check limited **Recent changes**. The release count applies across editions, before task rows and edition filters. A page count or a list of exactly 128 rows cannot establish the cause. The earlier live dashboard only exposed a yes or no answer. It cannot prove which boundary it reached.

- A verified predecessor beyond the 128th release triggers the window notice. A complete chain ending at 128 releases needs no notice.
- A timeout and an unverifiable link have separate messages. A missing current release withholds publication evidence from the local trail.
- Missing commit evidence limits task links. A release record alone cannot prove the inclusion of another commit.
- The compact summary reads up to 96 task steps. The full view reads up to 512 successful steps. At either bound, the message states how far the reader checked. It makes no claim that another matching task exists.

The owner chat client sends `x-dearbuild-release-gaps: v1` with release read version 3. Older clients receive the existing partial flag. New clients use the old explanation if only the flag is available. The response carries only fixed reason codes. It includes no file paths, server errors, keys or manifest tokens. Refreshing a failed page clears its old explanation.

The [reader test](../../lib/build/release-evidence.test.ts) distinguishes a complete chain of 128 from a longer chain. The [browser journey](../../app/%28main%29/dearbuild/owner-release-window.browser.test.ts) uses 129 local release records, the real handler, synthetic sign-in, disposable PostgreSQL and Chrome at 390 and 1440 pixels. It checks both recorded December 22 releases, paging, the Estio filter and zero task creation. The [existing history journey](../../app/%28main%29/dearbuild/owner-change-history.browser.test.ts) checks missing evidence, the Substo filter, permission loss and compatibility with earlier requests.

The history changes at `d587d8fc5` passed 37 focused checks across 11 files with zero skips. A separate catalog entry for that edit requires verified arrival in a release. The reader suite passed 14 checks after the entry was added. Focused strict TypeScript passed for 11 inputs and imports at `ff8026f87`. Prisma retained the existing SetNull warning. The new explanation requires a later deployment and signed-in verification.
