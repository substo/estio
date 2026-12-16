# Library synthesis acceptance

## What counts as a useful result

The [reader plan](knowledge-v2-video-synthesis-plan.md) connects five actions. Extract the source once. Synthesize across its parts. Present the main idea and supporting evidence. Reuse an idea in Studio. Remember the material only when the user chooses the destination.

### Independent scenarios

Use disposable material and fake providers for contract checks. For an authorized live semantic check, score the actual saved output separately. A scripted model response cannot establish model quality.

| Source | What must survive | What would fail |
| --- | --- | --- |
| A gardener explains a watering rule, interrupts for a sponsor, then demonstrates a different schedule after rain | Link the earlier principle and later adjustment. Preserve the rain exception and link both source passages. | Treat the sponsor as an obligatory tool, or report separate tips without the exception. |
| Two speakers read one passage in different ways. A later question narrows only the second interpretation. | Attribute both readings and attach the qualification to the correct speaker. | A single agreed conclusion, a ranked list of speakers or instructions to follow. |
| An interview gives three independent reasons for a decision | Connect the reasons to the decision. Retain uncertainty about the outcome. | A mandatory three-step procedure or an invented outcome. |
| A repeated example appears in speech and on a slide | Explain it once. Keep both useful references available. | Repeating the example as another principle or attaching the wrong quote. |
| An incomplete reading contains no supported points | State the actual coverage. Show how to resume if the stopped part can be recovered. | A completed synthesis, invented ideas or an automatic paid retry. |

### Creation and shared Knowledge

1. Choose one proposed angle. Change the tool and audience. Open the source creation workspace without sending a message. Preserve an existing draft and My notes.
2. Check the actual command sent after the user's confirmation. The staged brief accepts 4,000 characters in `lib/studio/creation-policy.ts`. The Assistant message accepts 2,000 in `lib/studio/agent-policy.ts`. Check the limit on the actual path. Preserve the source identity, goal, selected concept, relevant conditions and the creative change. A visible edit request is safer than silent truncation.
3. Inspect the next model input and the saved draft after refresh. Exclude unrelated ideas, sponsor copy, private notes and rejected changes. Cite actual source observations. A proposed story, tool substitution or test is not a source claim.
4. Save an idea for later. Return to the source. Confirm the saved idea can be found again. Check that the Knowledge destination count has not changed.
5. Check the destination confirmation separately. The existing video picker authorizes comparison of the saved transcript and slides. A single-concept action must state its actual scope. Never silently widen a selection into an import of the entire source. Check Ask first, repeated confirmation and a revoked link.

### State and access

Check the final extraction receipt twice, an interrupted reduction, an older companion, invalid references, a stale input revision and a user who loses access. Check that a second visit reuses the saved result and incurs no model call. Verify that opening an old source does not start synthesis. Recheck source removal and recovery when the storage path changes.

### Mobile and accessibility

At 320, 360 and desktop widths inspect the first screen, expanded examples, the last point and the creative action. Check touch, focus, Escape and return focus. The Assistant button must leave the last paragraph and actions readable. Check that a citation preview does not move the reader. Include missing summaries and a long heading.

## Reader integration review

The isolated reader in `03b523f8` passes the existing outline ID on **Organize saved points**. The first release candidate needs to pass `synthesizeVideo: true` on new authorized Library video reads as well. Check the actual command, plain-language subscription notice, final receipt and automatic continuation. An ordinary page visit must never enqueue this work.

The original Apply action passed only the concept description to the copy dialog. It omitted the text of steps and conditions and disabled the in-app action. Brainstorm used the overview for every direction. With a long message the brief builder removed source context, and long quotations could leave only timestamps. The server verified selected references but did not carry them forward to the model as usable passages. Verify the repaired path on the reviewed request and the first actual Assistant input. Include a later qualification, long quotations and a source edit before Send.

The existing destination picker compares the complete video. Keep the scope clear and use explicit consent. Shortlisting an idea on one device must not implicitly link it or authorize a later comparison.

## Saved source size check

On 16 December a read-only query applied the evidence span check to all 62 findings across the 16 saved parts. All 47 speech references and 15 on-screen references resolved. The candidate input shape measured 36,359 bytes in PostgreSQL, including field names and separators. This exceeds the ordinary 24,000-byte Mac snapshot limit.

With the initial 20,000-byte grouping limit, the first 36 points measured 19,592 bytes. The next 26 measured 16,767 bytes. This predicts two intermediate passes and one combined result. It is an input calculation. No model ran and no output was accepted. Check that the combined result connects an early principle to the later feedback and revision example. Check the source links from both parts. Revisit this estimate if the contract changes.

## First integration

Merge `2cf98a78` combines [the server](knowledge-v2-video-synthesis-server-verification.md) and [the reader](knowledge-v2-video-synthesis-reader.md). Commit `5955be37` connects the new video extraction command to synthesis. The button explains the subscription use for extraction, organization and creative suggestions. The browser test checked the request, consent and identical replay after an uncertain response. Earlier completed reads retain their separate action.

The 56 combined tests passed including both offline browser suites. Scoped strict TypeScript passed for 24 changed entries and their imports. This check predates the full creative context handoff.

The routine inventory left the shared volume below its 22,884,901,888-byte build reserve. The Form checkout had three local commits. Under the owner's one-time exception the coordinator checked the completed session, exact revision, clean tree, idle processes and seven compiler packs twice. Only the server production cache was cleared. Free space rose from 21,418,483,712 to 24,803,962,880 bytes. The preview ID, build output and commits remained intact.

The first full routing run passed the extraction and synthesis fixtures. The subsequent Assistant integration tests failed at startup. The imported outline reader loaded the application Prisma client with no default database URL. The fixture now binds that import to its existing disposable client. The rerun leaves production database settings unset.

## Remember one concept

Keep the existing whole-video destination separate. The concept action must show the precise idea and destination before confirmation. Use saved, source-backed material with the original references. Exclude the user's brief, private notes and creative suggestions. A repeated action cannot add the idea twice. Revoked or stale evidence must stop the action. Verify the destination workflow on disposable data only.

## Integrated database rerun

On `bfd2d763` the full `scripts/test-studio-ai-routing.sh` run passed against disposable PostgreSQL 17.10 and pgvector. All SQL assertions and 148 Node tests passed with no skips or cancellations. The live flags were disabled and default database environment variables were unset. All 18 Assistant cases passed. The new synthesis assertions reported 31 extraction batches and 15 saved digest stages. The scoped strict TypeScript check passed for 25 changed entries and their imports.

This result covers the merged server and reader, including consent on new reads. It predates the subsequent creation and single-concept changes. The model outputs in this check were synthetic.

## Creation handoff

The coordinator merged [4.17](knowledge-v2-video-creation-handoff.md) in `c11f332f`. The two branches shared a test database binding. The merge kept one binding and its explanation. The combined routing runner applies the creation migration immediately after synthesis. It runs the Assistant cases on that upgraded disposable database. The legacy fixture switch only applies to that database.

The 56 focused checks passed with two Chromium fixtures. Scoped strict TypeScript passed for 29 changed entries and their imports. The prompt assertions check the user's exact creative direction, the selected method and the qualifying rain condition. They reject the unrelated sponsor and private note. The proposed script still needs an explicit action.

The initial handoff fixture injected the ready result at the outline reader. The integrated fixture instead saves synthetic model output in a completed job. It uses the official input stamp and reads the result through the application service. The reader and creation code share the server's synthesis types. This keeps future changes to the saved format visible to both consumers.

### Integrated creation result

All 149 Node tests and SQL assertions passed on disposable PostgreSQL 17.10 with pgvector. None were skipped or cancelled. The integrated case read a completed synthetic result from PostgreSQL, captured the actual Codex adapter input with a fake transport and checked the script proposal and explicit approval. It rejected a changed idea and a forged citation. It preserved distinct viewpoints and excluded the fixture's sponsor message and private note. The separate long-read case used 31 extraction batches and 15 saved digest stages. Both standalone entry points passed with isolated settings. The 29-entry strict TypeScript check passed again after switching to the database read.

At 15:12 UTC the hosted manifest, API, HTML and canonical build agreed on blue `54124a50`, build `KmKMCgxWN1IGT3lqj7HYF`. Health passed. The web, Studio and scrape workers were online. Substo reported one paired Companion 102 and Estio had none. Both showed zero paid holds and zero recent settlements. There were no active jobs or leased embeddings. Three queued repository records had no current watch token. The check did not change them.

After the database suite exited, the shared volume still needed 675 MB for the build reserve. The owner approved this specific exception. The coordinator verified the clean canonical checkout, unchanged preview, running processes, open files, ownership and four regular single-link compiler packs. Clearing only those server production packs increased free space from 22,209,753,088 to 25,327,398,912 bytes. The preview ID remained unchanged.

## Remember integration

Merge `e514eeea` combines [Remember](knowledge-v2-video-remember-verification.md) with the creation handoff. Both changes used the same concept card. The merged reader passes the current findings and source to the creation brief. It also passes the saved synthesis job and concept index to the Remember preview when the user can share. A Brainstorm suggestion cannot open the Remember preview. The separate whole-video command still requires confirmation. The disposable routing database applies the synthesis, creation and Remember migrations in order.

All 57 focused tests passed, including three offline browser fixtures. The 43-entry scoped strict TypeScript check passed. The first combined routing run stopped before the new SQL assertions. A Knowledge-only fixture worker claimed a synthetic diagnostic and failed with `unknown_job_kind`. A light diagnostic can run before Ask AI starts. The fixture now queues that diagnostic inside the active Ask lease and retains the second worker's claim, completion and exclusion checks. No production scheduling code changed.

The next run passed the 3,300-record recovery case with 14 receipts and no paid charges. Synthesis and Remember passed their database assertions. The older end-to-end video test expected the original ready response. The actual result included the new selection identifier. The test now checks that this identifier matches the final completed synthesis job, including after a simulated provider retry.

### Concurrent Send release gate

On `fec92ea8` the real device-path retry test passed with the exact Remember job ID. Remember and synthesis passed the SQL assertions, and all 44 scoped strict TypeScript entries and both standalone starts passed. The routing run then stopped at the concurrent first Send case in `lib/studio/agent.db.test.ts`. PostgreSQL raised `40P01` while the first caller queued round 1. This run completed 136 of the first 137 tests successfully. The suite stopped before the remaining cases. The earlier creation check passed once, so a single green rerun would be insufficient.

Keep the concurrent calls. Require one saved turn, one model job, matching responses, no false failure and unchanged checks for stale or altered input. Repeat the race on the final disposable schema. Complete all release checks on the fixed candidate. Production remains on the earlier release. No Library link, model invocation or change to the owner's draft was part of these tests.

The other build released its own cache. The Knowledge coordinator did not clear another Form cache during this check. Recheck storage before building.

### Concurrent Send fix

[Commit 90aaa7f8](knowledge-v2-video-send-concurrency.md) reproduces the original lock cycle with controlled concurrent requests. The admission checks retain the current Location and manager role. The failure command checks for the exact first-round job before changing a turn's status. The combined reader checks passed all 57 tests, including phone, keyboard and desktop fixtures for both reuse and Remember. The 44-entry strict TypeScript check and both standalone starts passed.

## Combined release gate

The database rerun on the code in `90aaa7f8` passed all 150 Node tests and all SQL assertions on disposable PostgreSQL 17.10 and pgvector. No cases were skipped or cancelled. Duplicate non-video sends through the Location order returned one review. A late error left that turn running. The selected Library video reached the claimed Assistant prompt through a simulated transport. The test excluded the sponsor and private note, checked the exact quote, and rejected changed inputs. All browser fixtures used synthetic data. This run measures the workflow. A real subscription run must still establish the quality of the summary and creative directions.

The canonical and upstream commit at rehearsal was `54124a50`. The hosted blue manifest, HTML, version endpoint and local build agreed on `KmKMCgxWN1IGT3lqj7HYF`. The web, Studio and scrape workers were online. Substo had one paired Companion 102, and Estio had none. Neither edition showed a paid hold or a recent settlement. There were no active jobs or leased embeddings. The three older queued repository jobs had no current watch token.

The production rehearsal ran migrations `20261219287000`, `20261219288000` and `20261219289000` in order in one bounded transaction. The function, trigger, column and privilege checks passed. The transaction explicitly rolled back after 1,462 ms. A new connection matched the original schema, grants, migration ledger, 102 Knowledge tables and all 366 exact saved citations. No extraction, Studio message or shared Knowledge change ran.

### Mac contention and release order

The clean prebuild of `10f0afa2` started at 16:07:27 UTC with 24,267,517,952 free bytes. It overlapped a separate checkout's TypeScript work. The monitor recorded a minimum of 17,783,205,888 free bytes. At the owner's request the coordinator gave priority to the other release and stopped this prebuild. The launcher exited at 16:21:26 UTC. The follow-up process check found that npm and Next.js remained in the original group. After verifying the group, executable and working directory, the coordinator stopped the remaining Next.js process. The group was empty at 16:22:54 UTC. The other checkout was untouched. This partial build cannot be pushed or deployed.

The other rollout completed on green at `1dd96eba`, build `36RZcojWmCT5Yb9CCXH1M`. Merge `f1be614f` preserved that release and the [shared Mac gate](local-heavy-work-gate.md) from `eb4962f4`. There were no upstream Prisma changes since the three-migration rehearsal. The parent repeated all eight gate tests. A lightweight probe waited for an actual deployment. A later check identified both a build and a typecheck in an older checkout. The guarded Knowledge check waited for them to exit.

The changed-entry TypeScript check passed after the merge. The browser fixture timed out opening Renew allowance after closing Add source. The first run passed 56 of 57 checks. The revised test waits for the Form dialog to return focus to Add source before it moves to the next control.

### Merged keyboard and resource checks

All 57 checks passed after the fixture waited for keyboard focus. The strict check passed for 44 entries and their imports. The shared gate waited for an older build and typecheck. Another legacy build started four seconds after the browser fixture began. The guarded TypeScript command waited for the later build. This confirms why every checkout needs the guarded entry points.

With no active heavy commands, the ordinary space check reported 17,541,537,792 free bytes. The paired Mac reported Companion 102, Setup 14 and E5. Neither edition had a paid hold or a recent settlement. There were no active jobs or leased embeddings. The three older repository checks still had no current token.

The owner authorized the release checkout's idle server compiler cache when needed, including future builds. The coordinator held the local gate and verified the clean canonical checkout, exact green build, ownership, file identity, process inventory and open handles twice. It cleared four disposable packs totaling 3,116,857,485 bytes. Free space rose from 17,535,496,192 to 20,657,225,728 bytes. The build ID remained unchanged. The 22,884,901,888-byte preflight still needed 2,227,676,160 bytes.

The post-cleanup live check matched the green manifest, HTML, version endpoint and preserved build. All four services reported online. The next Form typecheck and build used the shared local gate in sequence. Both completed before a new 17:10 UTC inventory reported 19,567,501,312 free bytes, a shortfall of 3,317,400,576 bytes. The Form checkout still contained unpublished changes. No Form files were removed.

### Integrated prebuild

The owner extended standing approval to the specific Form server compiler cache in the [release workflow](../release-workflow.md#release-and-form-compiler-caches-on-the-companion-mac). The coordinator waited for the Form build to finish. With 20,631,089,152 bytes free after ordinary cleanup, the remaining shortfall was 2,253,812,736 bytes. The local gate protected the cleanup. The coordinator verified the checkout, build ID, ignored directory, open handles, ownership, file identity and idleness. The twelve compiler packs occupied 3,376,933,615 bytes. Free space rose from 20,624,404,480 to 24,002,973,696 bytes. The Form preview and Git revision stayed intact.

The canonical and remote release tips both read `1dd96eba`. Companion 102 reported E5, Setup 14 and both CLI admissions. Neither edition had active work, a paid hold or a recent settlement. The three old repository entries still had no current tokens.

The clean candidate `0e1ee0ca` completed `npm run build` at 17:24:18 UTC. Build `b6IumGP29HF4QXJ8gagYP` generated 101 static pages. Free space measured 24,005,799,936 bytes before, 16,674,996,224 at the lowest sample and 17,037,848,576 at exit. The build repeated the existing protobufjs warning and skipped its built-in type validation. The separate scoped strict check passed. A whole-project TypeScript check remains outside this run. The next Form typecheck acquired the shared gate after this build finished. No deployment, live synthesis, source link, script edit or paid call ran during the prebuild.

### Release handoff

The coordinator verified a fast-forward from `1dd96eba` to `7d98c9bb2af786d11c337ef573834298c838c13a` on the remote release branch and in the canonical checkout. Only verification documents changed after the prebuild. The earlier green release remained live. The three merged implementation checkouts were marked for retirement. The coordinator checkout remains active.

The post-push space preflight found 20.26 GB free. The local gate protected the cleanup of four idle compiler packs in the completed task build. The task build ID remained intact. Free space rose to 23,391,764,480 bytes. Recheck both the shared gate and available space before releasing.

### Production rollout

The owner authorized `7d98c9bb`, the idle Companion 103 update and one Codex synthesis on the existing unlinked read. The previous Form build finished before preflight. Verified idle Form compiler packs freed 3,132,993,536 bytes. The coordinator used `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` from the clean canonical checkout at the fetched release tip.

The deployment started at 17:38 UTC. The clean backup check required no working-directory backup. The Mac gate serialized guarded work. An older Form checkout started a build and later a typecheck outside the gate. The production build completed all 101 pages. Free bytes measured 23,386,529,792 before, 14,165,381,120 at the lowest sample and 20,490,293,248 at exit. The post-release inventory measured 18,340,380,672 bytes during a later Form build. A fresh capacity check remains necessary before another build.

The three forward migrations applied. The production ledger matched all 290 migration files with no unfinished migrations. All 366 saved citations matched their quotes. Caddy switched to blue. The script exited successfully at 17:58 UTC after the soak and worker checks. The manifest, public HTML, version endpoint and canonical build agreed on `rYDM9ed1UiFKbdPr4Oxws`. Health passed. PM2 reported the blue web app, Studio worker, scraper and viewing relay online. The previous green slot was scheduled to drain. No rollback ran.

The automatic schedule sweep left one current repository job and a watch check. Both cleared before the Mac restart. The other three queued entries have no current watch token. The browser preview reached sign-in. Studio's authenticated outline function confirmed 16 completed parts, 62 usable points, no synthesis, zero active destinations and zero attached sources. Its membership check takes a shared row lock. A database session restricted to read-only transactions cannot take that lock. The coordinator therefore used the normal Studio read function in an ordinary transaction, with the paired owner and Location verified.

### Companion 103 and first live synthesis

The launch agent restarted at 18:04:16 UTC after a fresh check found zero active jobs, current queued work or leased embeddings. The previous companion reported zero running jobs at shutdown. Companion 103 registered the synthesis capability. Memory pressure deferred its probes. The Mac then reported Setup 14, E5, processing enabled and both subscription startup checks admitted. Estio had no paired device.

The owner authorized one synthesis on the existing read. The coordinator used the same Studio command validator, subscription consent and database entry point as the Library action. The verified owner, paired device, current 16-part input, 62 usable findings and zero active destinations all matched. The settings audit and single dispatch committed together. The saved order changed from version 73 to 74. The synthesis route allowed only the paired Codex subscription.

| Live check | Observed result |
| --- | --- |
| First digest | One attempt succeeded at 18:08:20 UTC. The input held 36 points. Three notes referenced eight distinct saved findings. All eight references matched the input. |
| Second digest | No successor job was created. Studio saved one digest, one pending group and a null next job ID. The next group contained the remaining 26 points. |
| Final synthesis | The reader returned failed at 1 of 3 stages. No final overview, concepts or Brainstorm suggestions were available to evaluate. |
| Settings | The audit still matched version 74. Restore returned version 75. Two independent reads confirmed the original payload, with zero current jobs. |
| Scope and spend | The one recorded job ran on the paired device using Codex. The paid attempt count was zero. No paid reservation or settlement was recorded for the run. The video stayed unlinked with no new extraction, shared Knowledge write, message or script edit. |

A later read found an eligible route. This does not establish route eligibility at the instant of completion. The next check is a disposable replay of the actual completion transaction, including the device report, with only one allowed subscription. Preserve the existing first digest. Do not retry the live video under the spent authorization.

## Owner retry and tablet review

On 16 December the owner selected **Organize again**. A read-only check at 18:23 UTC confirmed a current, ready result. Studio reused the completed first stage. No additional read or retry was started for this check.

| Stage | Saved result | Completed UTC |
|---|---|---|
| First group | 36 points, three intermediate notes | 18:08:20 |
| Second group | 26 points, four intermediate notes. The retry queued this group at 18:14:11. | 18:20:37 |
| Combined result | One overview, two methods with seven steps in total, three proposed content ideas | 18:21:27 |

The 16 extraction parts and 62 points remain available. The two groups contained 62 distinct point references. The final output cited 16 distinct points. All references matched inputs. This checks reference identity only. It does not establish that each statement follows from its citation.

The paired Mac completed three Codex subscription jobs, each in one attempt. No paid API attempts or current Knowledge links appeared. The original provider order had already been restored. The [local timing fix](knowledge-v2-video-synthesis-handoff.md) was absent from this run. The fixture reproduces one possible cause of the earlier stop.

The two screenshots show the waiting state at 20:19 and 20:20 Cyprus time. The result finished at 20:21:27. The deployed reader places the overview, **Connected concepts** and **Brainstorm** above **All saved points**. The completed tablet rendering and the signed-in creation and Review actions remain unverified.

### Layout findings

The summary, timestamps and compact citations support quick checks. Two separate progress counts make the next step hard to predict. The strongest button shares the entire video. The expanded list mixes setup, examples and the method across wide lines. It works as a reference index.

Show one progress message with the expected result. Lead with the transferable lesson, keep tool setup in details and make reuse the primary action. Keep whole-video sharing separate. These are review recommendations.
